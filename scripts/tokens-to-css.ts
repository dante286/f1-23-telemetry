/**
 * Generates src/pitwall/web/src/ds/tokens.css from tokens.json, the design
 * system's tokens (F1 23 Telemetry Design System). Run: npm run tokens
 */
import { readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../src/pitwall/web/src/ds/', import.meta.url);
interface Token { name: string; value: string | Record<string, string>; usage?: string }
const t = JSON.parse(readFileSync(new URL('tokens.json', dir), 'utf8'));
const themes: { id: string }[] = t.color.themes;
const first = themes[0].id;

const val = (v: string) => v.replace(/^\{(.+)\}$/, 'var(--$1)');
const perTheme = (tokens: Token[], theme: string, all: boolean) =>
  tokens
    .filter((k) => all || (typeof k.value === 'object' && theme in k.value))
    .map((k) => `  --${k.name}: ${val(typeof k.value === 'string' ? k.value : k.value[theme] ?? k.value[first])};`);

const themed = [...t.color.tokens, ...(t.shadow?.tokens ?? [])];
const plain: Token[] = [...t.spacing.tokens, ...t.radius.tokens, ...(t.stroke?.tokens ?? [])];

let css = `/* F1 23 Telemetry Design System — generated from tokens.json by scripts/tokens-to-css.ts */\n`;
css += `:root, [data-theme="${first}"] {\n${perTheme(themed, first, true).join('\n')}\n  color-scheme: ${first};\n}\n`;
for (const { id } of themes.slice(1)) {
  // Aliases are re-declared so they resolve against this theme's values.
  const aliases = themed.filter((k) => typeof k.value === 'string' && k.value.startsWith('{')).map((k) => `  --${k.name}: ${val(k.value as string)};`);
  css += `[data-theme="${id}"] {\n${perTheme(themed, id, false).join('\n')}\n${aliases.join('\n')}\n  color-scheme: ${id};\n}\n`;
}
css += `:root {\n${plain.map((k) => `  --${k.name}: ${k.value};`).join('\n')}\n`;
css += Object.entries(t.type.families as Record<string, string>).map(([k, v]) => `  --font-${k}: ${v};`).join('\n') + '\n}\n';
writeFileSync(new URL('tokens.css', dir), css);
console.log(`wrote ${new URL('tokens.css', dir).pathname}`);
