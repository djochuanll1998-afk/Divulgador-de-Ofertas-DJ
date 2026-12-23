import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { importQueueFile } from '../queue-import';

const dbPath = process.env.DB_PATH || './data/bot.db';
fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
const db = new Database(dbPath);
db.exec(`CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL UNIQUE, affiliate_link TEXT NOT NULL,
 category TEXT NOT NULL DEFAULT 'geral', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);
const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'add') {
    const [link, rawId, rawCategory = 'geral'] = args;
    const itemId = String(rawId || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^MLB\d{6,}$/.test(itemId) || !/^https:\/\/(meli\.la|mercadolivre\.com\.br|produto\.mercadolivre\.com\.br)\//i.test(link || '')) throw new Error('Uso: npm run queue -- add https://meli.la/link MLB1234567 categoria');
    db.prepare('INSERT INTO products(item_id,affiliate_link,category) VALUES(?,?,?)').run(itemId, link, rawCategory.slice(0,80));
    console.log('Produto adicionado:', itemId);
  } else if (command === 'import') {
    if (!args[0]) throw new Error('Uso: npm run queue -- import ./data/products.json');
    const count = importQueueFile(db, args[0], (level, message) => console.log(level.toUpperCase(), message));
    console.log(count + ' produto(s) importado(s).');
  } else if (command === 'list') {
    const rows = db.prepare('SELECT item_id,category,affiliate_link,active FROM products ORDER BY id').all() as Array<{item_id:string;category:string;affiliate_link:string;active:number}>;
    if (!rows.length) console.log('Fila vazia.');
    for (const row of rows) console.log(row.item_id + ' | ' + row.category + ' | ' + (row.active ? 'ativo' : 'inativo') + ' | ' + row.affiliate_link);
  } else if (command === 'remove') {
    const itemId = String(args[0] || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^MLB\d{6,}$/.test(itemId)) throw new Error('Uso: npm run queue -- remove MLB1234567');
    const result = db.prepare('UPDATE products SET active=0 WHERE item_id=?').run(itemId);
    console.log(result.changes ? 'Produto desativado: ' + itemId : 'Anúncio não encontrado.');
  } else {
    console.log('Comandos: add <link> <MLB_ID> [categoria] | import <arquivo.json|csv> | list | remove <MLB_ID>');
  }
} finally { db.close(); }
