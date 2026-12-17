import { gargulExport } from '../../core/export/gargul';
import { itemsCsv, priorityCsv } from '../../core/export/sheetCsv';
import { tmbChecklist } from '../../core/export/tmbChecklist';
import { buildIndex } from '../../core/index';
import { newApp } from '../app';
import { loadSnapshot } from '../db';

export const exportRoutes = newApp();

const index = async (db: D1Database) => buildIndex(await loadSnapshot(db));
const csv = (name: string, body: string) => new Response(body, {
  headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` },
});

exportRoutes.get('/gargul.txt', async (c) => c.text(gargulExport(await index(c.env.DB))));
exportRoutes.get('/items.csv', async (c) => csv('items.csv', itemsCsv(await index(c.env.DB))));
exportRoutes.get('/priority.csv', async (c) => csv('priority.csv', priorityCsv(await index(c.env.DB))));
exportRoutes.get('/tmb-checklist', async (c) => c.json(tmbChecklist(await index(c.env.DB))));
