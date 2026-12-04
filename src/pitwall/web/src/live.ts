/**
 * Connects to the Pit Wall server's event stream and keeps the latest state.
 * React reads it through useLive().
 */
import { useSyncExternalStore } from 'react';
import type { HelloMessage, LiveSnapshot, ReferenceMessage, TraceMessage, TracePoint } from '../../protocol.ts';

export type Connection = 'connecting' | 'open' | 'lost';

export interface LiveState {
  connection: Connection;
  snapshot: LiveSnapshot | null;
  traceLap: number;
  /** Replaced (not mutated) on every change, so React sees it. */
  trace: TracePoint[];
  reference: ReferenceMessage | null;
}

class LiveStore {
  #state: LiveState = { connection: 'connecting', snapshot: null, traceLap: 0, trace: [], reference: null };
  #listeners = new Set<() => void>();
  #source: EventSource | null = null;

  get = () => this.#state;

  subscribe = (fn: () => void) => {
    this.#listeners.add(fn);
    if (!this.#source) this.#connect();
    return () => this.#listeners.delete(fn);
  };

  #set(patch: Partial<LiveState>) {
    this.#state = { ...this.#state, ...patch };
    for (const fn of this.#listeners) fn();
  }

  #connect() {
    const source = new EventSource('/api/live');
    this.#source = source;
    source.addEventListener('open', () => this.#set({ connection: 'open' }));
    source.addEventListener('error', () => this.#set({ connection: source.readyState === EventSource.CLOSED ? 'lost' : 'connecting' }));
    source.addEventListener('hello', (e) => {
      const m: HelloMessage = JSON.parse((e as MessageEvent).data);
      this.#set({ connection: 'open', snapshot: m.snapshot, traceLap: m.trace.lap, trace: m.trace.points, reference: m.reference });
    });
    source.addEventListener('snapshot', (e) => {
      this.#set({ snapshot: JSON.parse((e as MessageEvent).data) });
    });
    source.addEventListener('trace', (e) => {
      const m: TraceMessage = JSON.parse((e as MessageEvent).data);
      const trace = m.reset || m.lap !== this.#state.traceLap ? m.points : this.#state.trace.concat(m.points);
      this.#set({ traceLap: m.lap, trace });
    });
    source.addEventListener('reference', (e) => {
      this.#set({ reference: JSON.parse((e as MessageEvent).data) });
    });
  }
}

const store = new LiveStore();

export function useLive(): LiveState {
  return useSyncExternalStore(store.subscribe, store.get);
}
