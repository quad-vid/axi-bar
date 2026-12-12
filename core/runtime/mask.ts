/** Hides Authorization headers and bearer tokens in text that may reach a log. */
export function maskSecrets(text: string): string {
  return text
    .replace(/(authorization\s*[:=]\s*)(?:bearer\s+)?[^\s,;'"]+/giu, '$1[masked]')
    .replace(/\bbearer\s+[^\s,;'"]+/giu, 'Bearer [masked]');
}
