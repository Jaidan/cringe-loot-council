import { ImportError } from '../core/parse/errors';
import { parseLyporpHtml, type ParsedSims } from '../core/parse/lyporpSims';
import { SIM_PROFILES } from '../core/specMap';

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchSimPages(baseUrl: string, fetcher: Fetcher = fetch): Promise<ParsedSims> {
  const root = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const out: ParsedSims = { results: [], itemInfo: [], errors: [] };
  const pages = await Promise.all(SIM_PROFILES.map(async (slug) => {
    try {
      const r = await fetcher(`${root}${slug}`, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(10000), redirect: 'manual' });
      if (r.status < 200 || r.status > 299) return { slug, error: `${slug}: page returned ${r.status}` };
      return { slug, parsed: parseLyporpHtml(await r.text(), slug) };
    } catch (e) {
      return { slug, error: `${slug}: ${e instanceof Error ? e.message : 'fetch failed'}` };
    }
  }));
  const seenInfo = new Set<number>();
  for (const p of pages) {
    if ('error' in p && p.error) { out.errors.push(p.error); continue; }
    const parsed = (p as { parsed: ParsedSims }).parsed;
    out.results.push(...parsed.results);
    out.errors.push(...parsed.errors);
    for (const info of parsed.itemInfo) if (!seenInfo.has(info.itemId)) { seenInfo.add(info.itemId); out.itemInfo.push(info); }
  }
  if (out.results.length === 0) throw new ImportError(`No sim pages could be read. ${out.errors.join('; ')}`);
  return out;
}
