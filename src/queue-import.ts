import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';

type QueueItem = {
  item_id?: string;
  id?: string;
  affiliate_link?: string;
  link?: string;
  category?: string;
};

function parseCsv(source: string): QueueItem[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' && quoted && source[i + 1] === '"') { field += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) { row.push(field); field = ''; }
    else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(field); if (row.some(v => v.trim())) rows.push(row);
      row = []; field = '';
    } else field += ch;
  }
  row.push(field); if (row.some(v => v.trim())) rows.push(row);
  const headers = (rows.shift() || []).map(v => v.trim().replace(/^"|"$/g, '').toLowerCase());
  return rows.map(values => Object.fromEntries(headers.map((h, i) => [h, (values[i] || '').trim()])) as QueueItem[]);
}

export function importQueueFile(db: Database.Database, filename: string, log: (level: string, message: string) => void): number {
  const resolved = path.resolve(filename);
  if (!fs.existsSync(resolved)) return 0;
  const source = fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '').trim();
  if (!source) return 0;
  let items: QueueItem[];
  if (resolved.toLowerCase().endsWith('.csv')) items = parseCsv(source);
  else {
    const parsed: unknown = JSON.parse(source);
    if (Array.isArray(parsed)) items = parsed as QueueItem[];
    else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as {products?: unknown}).products)) items = (parsed as {products: QueueItem[]}).products;
    else throw new Error('JSON deve conter uma lista de produtos ou um objeto com a propriedade products.');
  }
  const insert = db.prepare('INSERT OR IGNORE INTO products(item_id,affiliate_link,category) VALUES(?,?,?)');
  let inserted = 0;
  const transaction = db.transaction((rows: QueueItem[]) => {
    for (const item of rows) {
      const itemId = String(item.item_id || item.id || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const link = String(item.affiliate_link || item.link || '').trim();
      const category = String(item.category || 'geral').trim().slice(0, 80) || 'geral';
      if (!/^MLB\d{6,}$/.test(itemId) || !/^https:\/\//i.test(link)) continue;
      inserted += Number(insert.run(itemId, link, category).changes);
    }
  });
  transaction(items);
  log('info', 'Fila importada: ' + inserted + ' novo(s) produto(s).');
  return inserted;
}
