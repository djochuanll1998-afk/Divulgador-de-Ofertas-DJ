import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { importQueueFile } from './queue-import';

function setup() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE products (id INTEGER PRIMARY KEY, item_id TEXT UNIQUE, affiliate_link TEXT, category TEXT)`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offers-'));
  const logs: string[] = [];
  return { db, dir, logs, log: (_level: string, message: string) => logs.push(message), close: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('imports valid JSON rows and ignores duplicates/invalid rows', () => {
  const ctx = setup();
  try {
    const file = path.join(ctx.dir, 'products.json');
    fs.writeFileSync(file, JSON.stringify([
      { item_id: 'MLB1234567', affiliate_link: 'https://meli.la/abc', category: 'tech' },
      { id: 'MLB1234567', link: 'https://meli.la/duplicate' },
      { item_id: 'invalid', link: 'https://meli.la/no' }
    ]));
    assert.equal(importQueueFile(ctx.db, file, ctx.log), 1);
    assert.equal((ctx.db.prepare('SELECT COUNT(*) AS n FROM products').get() as {n:number}).n, 1);
    assert.match(ctx.logs[0], /1 novo/);
  } finally { ctx.close(); }
});

test('imports CSV with quoted commas', () => {
  const ctx = setup();
  try {
    const file = path.join(ctx.dir, 'products.csv');
    fs.writeFileSync(file, 'item_id,affiliate_link,category\nMLB1234567,https://meli.la/abc,"casa, cozinha"\n');
    assert.equal(importQueueFile(ctx.db, file, ctx.log), 1);
    const row = ctx.db.prepare('SELECT category FROM products').get() as {category:string};
    assert.equal(row.category, 'casa, cozinha');
  } finally { ctx.close(); }
});

test('rejects malformed JSON structure', () => {
  const ctx = setup();
  try {
    const file = path.join(ctx.dir, 'products.json');
    fs.writeFileSync(file, JSON.stringify({ items: [] }));
    assert.throws(() => importQueueFile(ctx.db, file, ctx.log), /JSON deve conter/);
  } finally { ctx.close(); }
});
