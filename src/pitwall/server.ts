/**
 * The Pit Wall server: one process that runs the collector, folds packets into
 * a LiveModel, streams it to browsers over Server-Sent Events, and serves the
 * web app (the built files, or Vite's dev middleware with --dev).
 */
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Collector } from '../collector/index.ts';
import { LiveModel } from './live-model.ts';
import type { CollectorStatus, HelloMessage, TraceMessage } from './protocol.ts';

export const WEB_ROOT = fileURLToPath(new URL('./web/', import.meta.url));
export const DIST_ROOT = fileURLToPath(new URL('../../dist/pitwall/', import.meta.url));

export interface PitWallServerOptions {
  collector: Collector;
  httpPort?: number;
  httpHost?: string;
  /** Serve the app through Vite's dev middleware (hot reload) instead of dist/. */
  dev?: boolean;
  /** Snapshots per second. Default 15. */
  rate?: number;
  /** Serve the web app. Off for API-only use (tests). Default true. */
  serveApp?: boolean;
}

interface Client {
  res: ServerResponse;
  traceRev: number;
  traceLap: number;
  traceCount: number;
  referenceRev: number;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
};

export class PitWallServer {
  readonly model = new LiveModel();
  readonly collector: Collector;
  readonly options: Required<Omit<PitWallServerOptions, 'collector'>>;
  #server: http.Server;
  #clients = new Set<Client>();
  #timer: NodeJS.Timeout | null = null;
  #rateCount = 0;
  #rateAt = Date.now();
  #packetsPerSecond = 0;
  #vite: { middlewares: (req: IncomingMessage, res: ServerResponse, next: () => void) => void; close(): Promise<void> } | null = null;

  constructor(options: PitWallServerOptions) {
    this.collector = options.collector;
    this.options = {
      httpPort: options.httpPort ?? 8023,
      httpHost: options.httpHost ?? '127.0.0.1',
      dev: options.dev ?? false,
      rate: options.rate ?? 15,
      serveApp: options.serveApp ?? true,
    };
    this.collector.listener.on('packet', (p) => this.model.ingest(p));
    this.#server = http.createServer((req, res) => this.#handle(req, res));
  }

  get url(): string {
    const addr = this.#server.address();
    const port = typeof addr === 'object' && addr ? addr.port : this.options.httpPort;
    const host = this.options.httpHost === '0.0.0.0' ? 'localhost' : this.options.httpHost;
    return `http://${host}:${port}`;
  }

  async start(): Promise<void> {
    if (!this.options.serveApp) {
      // API only.
    } else if (this.options.dev) {
      const { createServer } = await import('vite');
      this.#vite = await createServer({
        configFile: join(WEB_ROOT, 'vite.config.ts'),
        root: WEB_ROOT,
        server: { middlewareMode: true, hmr: { server: this.#server } },
        appType: 'spa',
      });
    } else if (!existsSync(join(DIST_ROOT, 'index.html'))) {
      throw new Error('The Pit Wall app is not built. Run `npm run build` first, or start with --dev.');
    }
    await new Promise<void>((res, rej) => {
      this.#server.once('error', rej);
      this.#server.listen(this.options.httpPort, this.options.httpHost, () => { this.#server.off('error', rej); res(); });
    });
    this.#timer = setInterval(() => this.#tick(), 1000 / this.options.rate);
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    for (const c of this.#clients) c.res.end();
    this.#clients.clear();
    await this.#vite?.close();
    await new Promise<void>((res) => this.#server.close(() => res()));
  }

  status(now = Date.now()): CollectorStatus {
    const stats = this.collector.stats;
    if (now - this.#rateAt >= 1000) {
      this.#packetsPerSecond = Math.round(((stats.packets - this.#rateCount) * 1000) / (now - this.#rateAt));
      this.#rateCount = stats.packets;
      this.#rateAt = now;
    }
    const since = stats.lastPacketAt === null ? Infinity : now - stats.lastPacketAt;
    const uid = this.model.sessionUID;
    return {
      state: since < 2000 ? 'live' : 'waiting',
      udpPort: this.collector.listener.boundPort,
      packetsPerSecond: since < 2000 ? this.#packetsPerSecond : 0,
      recording: uid && this.collector.recorder ? this.collector.recorder.folderFor(uid) ?? null : null,
      ignored: stats.invalid,
      ignoredReason: stats.lastInvalidReason,
    };
  }

  // ---------------------------------------------------------------- streaming

  #send(res: ServerResponse, event: string, data: unknown): void {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  #tick(): void {
    if (this.#clients.size === 0) {
      this.status();
      return;
    }
    const snapshot = this.model.snapshot(this.status());
    const trace = this.model.trace();
    const traceRev = this.model.traceRev;
    const referenceRev = this.model.referenceRev;
    for (const c of this.#clients) {
      this.#send(c.res, 'snapshot', snapshot);
      let msg: TraceMessage | null = null;
      if (c.traceRev !== traceRev) msg = trace;
      else if (trace.points.length > c.traceCount) msg = { lap: trace.lap, reset: false, points: trace.points.slice(c.traceCount) };
      if (msg) this.#send(c.res, 'trace', msg);
      c.traceRev = traceRev;
      c.traceLap = trace.lap;
      c.traceCount = trace.points.length;
      if (c.referenceRev !== referenceRev) {
        this.#send(c.res, 'reference', this.model.reference());
        c.referenceRev = referenceRev;
      }
    }
  }

  #live(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 1000\n\n');
    const trace = this.model.trace();
    const hello: HelloMessage = { snapshot: this.model.snapshot(this.status()), trace, reference: this.model.reference() };
    this.#send(res, 'hello', hello);
    const client: Client = {
      res, traceRev: this.model.traceRev, traceLap: trace.lap, traceCount: trace.points.length, referenceRev: this.model.referenceRev,
    };
    this.#clients.add(client);
    const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 15000);
    req.on('close', () => {
      clearInterval(keepAlive);
      this.#clients.delete(client);
    });
  }

  // ---------------------------------------------------------------- http

  #handle(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/api/live') return this.#live(req, res);
    if (url.pathname === '/api/status') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: this.status(), stats: this.collector.stats, sessions: this.collector.recorder?.sessions ?? [] }));
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(404).end();
      return;
    }
    if (this.#vite) {
      this.#vite.middlewares(req, res, () => res.writeHead(404).end());
      return;
    }
    if (!this.options.serveApp) {
      res.writeHead(404).end();
      return;
    }
    this.#static(url.pathname, res);
  }

  #static(pathname: string, res: ServerResponse): void {
    const root = resolve(DIST_ROOT);
    let file = normalize(join(root, decodeURIComponent(pathname)));
    if (!file.startsWith(root + sep) && file !== root) {
      res.writeHead(403).end();
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    const type = MIME[extname(file)] ?? 'application/octet-stream';
    const cache = file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { 'content-type': type, 'cache-control': cache });
    createReadStream(file).pipe(res);
  }
}
