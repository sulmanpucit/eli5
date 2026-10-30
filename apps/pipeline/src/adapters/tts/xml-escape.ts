/**
 * Pitfall 9 / T-01-13: msedge-tts inserts text raw into its SSML template, so every narration string
 * is escaped first. '&' goes first so the other entities are not double-escaped.
 */
export function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
