import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { CastMember, Icon } from '@eli5/core';

const require = createRequire(import.meta.url);

/** Shown when a cast emoji has no Fluent Emoji Flat icon. */
export const FALLBACK_ICON = 'sparkles';

/** Iconify icon names are lower-case words joined by dashes (T-03-12: only code-validated names are looked up). */
const ICON_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface IconifyIcon {
  body: string;
  width?: number;
  height?: number;
}
interface IconifySet {
  width?: number;
  height?: number;
  icons: Record<string, IconifyIcon>;
  aliases?: Record<string, { parent: string; width?: number; height?: number }>;
}

let cache: { chars: Record<string, string>; set: IconifySet } | null = null;

/**
 * The icon data stays in the pipeline (8.5 MB JSON); only the few SVG bodies a video uses travel in
 * RenderProps. Loaded once per process, on first use.
 */
function iconData(): { chars: Record<string, string>; set: IconifySet } {
  if (cache) return cache;
  const read = (f: string): unknown => JSON.parse(readFileSync(require.resolve(`@iconify-json/fluent-emoji-flat/${f}`), 'utf8'));
  cache = { chars: read('chars.json') as Record<string, string>, set: read('icons.json') as IconifySet };
  return cache;
}

/** chars.json keys: lower-case hex code points joined by '-' (variation selector FE0F usually omitted). */
function charKeys(emoji: string): string[] {
  const cps = [...emoji.trim()].map((ch) => ch.codePointAt(0)!.toString(16));
  const full = cps.join('-');
  const bare = cps.filter((cp) => cp !== 'fe0f').join('-');
  return full === bare ? [full] : [full, bare];
}

function iconByName(name: string): Icon | null {
  if (!ICON_NAME.test(name)) return null;
  const { set } = iconData();
  const own = Object.hasOwn(set.icons, name) ? set.icons[name] : undefined;
  const alias = !own && set.aliases && Object.hasOwn(set.aliases, name) ? set.aliases[name] : undefined;
  const base = own ?? (alias && Object.hasOwn(set.icons, alias.parent) ? set.icons[alias.parent] : undefined);
  if (!base) return null;
  return {
    body: base.body,
    width: alias?.width ?? base.width ?? set.width ?? 32,
    height: alias?.height ?? base.height ?? set.height ?? 32,
  };
}

/** The Fluent Emoji Flat icon name for one emoji, or null when the set has none. */
export function iconNameFor(emoji: string): string | null {
  const { chars } = iconData();
  for (const key of charKeys(emoji)) {
    if (Object.hasOwn(chars, key)) return chars[key]!;
  }
  return null;
}

/** The icon for one emoji; an unknown emoji gets the fallback icon ("sparkles"). */
export function resolveIcon(emoji: string): Icon {
  const name = iconNameFor(emoji);
  const icon = (name !== null ? iconByName(name) : null) ?? iconByName(FALLBACK_ICON);
  if (!icon) throw new Error(`fallback icon "${FALLBACK_ICON}" missing from @iconify-json/fluent-emoji-flat`);
  return icon;
}

/** VID-02: one icon per cast member, keyed by cast id. */
export function resolveCastIcons(cast: readonly Pick<CastMember, 'id' | 'emoji'>[]): Record<string, Icon> {
  const out: Record<string, Icon> = {};
  for (const c of cast) out[c.id] = resolveIcon(c.emoji);
  return out;
}
