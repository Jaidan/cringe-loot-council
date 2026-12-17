/** Key used to compare character names: trimmed, lower case, realm suffix removed. */
export function nameKey(name: string): string {
  return name.trim().split('-')[0]!.toLowerCase();
}
