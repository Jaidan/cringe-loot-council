export class ImportError extends Error {}

export function looksLikeHtml(text: string): boolean {
  return /^\s*</.test(text);
}

export function rejectHtml(text: string, expected: string): void {
  if (looksLikeHtml(text)) {
    throw new ImportError(`This looks like a web page, not ${expected}. If it is TMB's login page, sign in to TMB and download the export again.`);
  }
}
