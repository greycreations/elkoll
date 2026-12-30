import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { breakEvenOre, compare, derive, previousPeriod, readMonth, summarize, validateMonth, DEFAULT_SETTINGS, NUMBERS } from '../shared/calc.ts';
import { parseCsv, toCsv } from '../shared/csv.ts';
import { parseBackup, toBackup } from '../shared/backup.ts';
import { DEFAULT_PROFILE } from '../shared/market.ts';

// Påhittade, jämna siffror så att summorna går att räkna i huvudet.
const raw = {
  year: 2026, month: 1, contract: 'kvart', tibberKwh: 1000, spot: 1000, rewards: 40, markupKr: 60, variableKr: 40, monthlyFee: 40,
  gridYearFee: 6000, transferOre: 20, taxOre: 40, startReading: 5000, endReading: 6000, carKwh: 250,
};
const base = readMonth(raw);
const row = (change: object = {}, id = 1) => derive({ id, ...readMonth({ ...raw, ...change }) });

test('fakturaposterna räknas ihop, med moms på Tibber', () => {
  const m = row();
  assert.equal(m.tibberCalc, 1375); // (1000 − 40 + 60 + 40 + 40) × 1,25
  assert.equal(m.gridCalc, 1100); // 500 + 200 + 400
  assert.equal(m.total, 2475);
  assert.equal(m.supplierFee + m.energyCost + m.gridFee + m.gridVariable, m.total);
  assert.equal(m.carTotal, 481.25); // 250 × (1325 + 600) / 1000
});

test('fakturans summa går före posterna', () => {
  const m = row({ tibberTotal: 1376, gridTotal: 1109 });
  assert.equal(m.total, 2485);
  assert.equal(m.gridFee, 509);
  assert.equal(m.supplierFee + m.energyCost + m.gridFee + m.gridVariable, m.total);
});

test('en månad får sakna en av fakturorna', () => {
  const onlyTibber = { ...raw, endReading: '' };
  assert.ok('value' in validateMonth(onlyTibber));
  assert.equal(derive(readMonth(onlyTibber)).total, 1375);
  const onlyGrid = { ...raw, tibberKwh: '', spot: '' };
  assert.ok('value' in validateMonth(onlyGrid));
  assert.equal(derive(readMonth(onlyGrid)).kwh, 1000);
  const s = summarize([row(), row({ endReading: '' })]);
  assert.equal(s.incomplete, 1);
  assert.equal(s.orePerKwh, 247.5);
});

test('jämförelse fast mot kvartspris', () => {
  const c = compare(row(), DEFAULT_SETTINGS);
  assert.deepEqual([c.spot, c.fixed, c.diff], [1375, 939, -436]);
  assert.equal(compare(row({ contract: 'fast', spotOre: 50 }), DEFAULT_SETTINGS).spot, 549);
  const even = breakEvenOre([row()], DEFAULT_SETTINGS);
  assert.ok(Math.abs(compare(row(), { ...DEFAULT_SETTINGS, fixedOre: even }).diff) < 1e-9);
});

test('föregående period kräver samma månader och samma fakturor', () => {
  const now = row();
  assert.equal(previousPeriod([now], [now]), null);
  const prev = row({ year: 2025 }, 2);
  assert.deepEqual(previousPeriod([prev, now], [now]), [prev]);
  assert.equal(previousPeriod([row({ year: 2025, endReading: '' }, 2), now], [now]), null);
});

test('validering', () => {
  assert.ok('error' in validateMonth({ ...raw, carKwh: 3000 }));
  assert.ok('error' in validateMonth({ ...raw, month: 13 }));
  assert.ok('error' in validateMonth({ ...raw, spot: '' }));
  assert.ok('error' in validateMonth({ ...raw, endReading: 4000 }));
  assert.ok('error' in validateMonth({ ...raw, endDate: 'i går' }));
  assert.ok('error' in validateMonth({ ...raw, contract: 'fast' }));
  assert.ok('error' in validateMonth({ year: 2026, month: 1 }));
  assert.equal(readMonth({ ...raw, rewards: '−40,00' }).rewards, 40);
});

test('CSV fram och tillbaka, med decimalkomma', () => {
  const month = { ...base, tibberKwh: 1000.5, endDate: '2026-02-01' };
  assert.deepEqual(parseCsv(toCsv([month])), { months: [month] });
  assert.ok('error' in parseCsv('år;kwh\n2026;1'));
  const csv = toCsv([base]);
  assert.ok('error' in parseCsv(csv + csv.split('\r\n')[1]));
});

test('påslag i öre/kWh räknas om till kronor', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'elkoll-')), 'ore.db');
  const old = new DatabaseSync(path);
  const numbers = NUMBERS.map((f) => `${f.replace(/^(markup|variable)Kr$/, '$1Ore')} REAL`).join(', ');
  old.exec(`CREATE TABLE months (id INTEGER PRIMARY KEY, year INTEGER, month INTEGER, contract TEXT, ${numbers}, startDate TEXT, endDate TEXT);
    INSERT INTO months (year, month, contract, tibberKwh, markupOre, variableOre) VALUES (2026, 1, 'kvart', 2000, 6, 3.98)`);
  old.close();
  for (let i = 0; i < 2; i++) {
    const migrated = openDb(path);
    assert.deepEqual([migrated.list()[0].markupKr, migrated.list()[0].variableKr], [120, 79.6]);
    migrated.close();
  }
});

test('databas från första versionen sparas undan', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'elkoll-')), 'gammal.db');
  const old = new DatabaseSync(path);
  old.exec('CREATE TABLE months (id INTEGER PRIMARY KEY, energyCost REAL); INSERT INTO months VALUES (1, 100)');
  old.close();
  const migrated = openDb(path);
  assert.deepEqual(migrated.list(), []);
  migrated.close();
  const check = new DatabaseSync(path);
  assert.equal(check.prepare('SELECT energyCost FROM months_v1').get()!.energyCost, 100);
  check.close();
});

const db = openDb(':memory:');
const server = createApp(db).listen(0);
let url = '';
before(() => { url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`; });
after(() => { server.close(); db.close(); });
const send = (path: string, method: string, body?: unknown, type = 'application/json') =>
  fetch(url + path, { method, headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('API: skapa, dubblett, ändra, ta bort', async () => {
  const created = await send('/months', 'POST', base);
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as { id: number };
  assert.equal((await send('/months', 'POST', base)).status, 409);
  assert.equal((await send(`/months/${id}`, 'PUT', { ...base, tibberKwh: 1800 })).status, 200);
  assert.equal(db.list()[0].tibberKwh, 1800);
  assert.equal((await send(`/months/${id}`, 'DELETE')).status, 204);
  assert.equal((await send(`/months/${id}`, 'DELETE')).status, 404);
});

test('API: import hoppar över befintliga om man inte väljer att skriva över', async () => {
  const csv = toCsv([base]);
  assert.deepEqual(await (await send('/import', 'POST', csv, 'text/csv')).json(), { added: 1, updated: 0, skipped: 0 });
  assert.deepEqual(await (await send('/import', 'POST', csv, 'text/csv')).json(), { added: 0, updated: 0, skipped: 1 });
  assert.deepEqual(await (await send('/import?overwrite=1', 'POST', csv, 'text/csv')).json(), { added: 0, updated: 1, skipped: 0 });
});

test('API: inställningar sparas', async () => {
  assert.equal((await send('/settings', 'PUT', { fixedOre: 85, fixedFee: 29, spotFee: 49 })).status, 200);
  assert.equal(db.getSettings().fixedOre, 85);
  assert.equal((await send('/settings', 'PUT', { fixedOre: -1 })).status, 400);
});

test('API: säkerhetskopia fram och tillbaka till en tom databas', async () => {
  const source = openDb(':memory:');
  const target = openDb(':memory:');
  source.create(base);
  source.saveSettings({ fixedOre: 77, fixedFee: 1, spotFee: 2 });
  const servers = [createApp(source).listen(0), createApp(target).listen(0)];
  const [from, to] = servers.map((s) => `http://127.0.0.1:${(s.address() as AddressInfo).port}/api`);
  const file = await (await fetch(`${from}/backup`)).text();
  const restore = (body: string, query = '') =>
    fetch(`${to}/restore${query}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });

  assert.deepEqual(await (await restore(file)).json(), { added: 1, updated: 0, skipped: 0, settings: true, priceDays: 0 });
  assert.deepEqual(target.list(), source.list());
  assert.deepEqual(target.getSettings(), source.getSettings());

  target.saveSettings(DEFAULT_SETTINGS);
  assert.deepEqual(await (await restore(file)).json(), { added: 0, updated: 0, skipped: 1, settings: false, priceDays: 0 });
  assert.deepEqual(target.getSettings(), DEFAULT_SETTINGS);
  assert.deepEqual(await (await restore(file, '?overwrite=1')).json(), { added: 0, updated: 1, skipped: 0, settings: true, priceDays: 0 });

  assert.equal((await restore('{"app":"annat"}')).status, 400);
  for (const s of servers) s.close();
  source.close();
  target.close();
});

test('trasig säkerhetskopia avvisas i sin helhet', () => {
  const good = toBackup([{ id: 1, ...base }], DEFAULT_SETTINGS, DEFAULT_PROFILE, []);
  assert.ok('months' in parseBackup({ app: 'elkoll', version: 1, months: good.months, settings: good.settings }));
  assert.ok('months' in parseBackup(good));
  assert.ok('error' in parseBackup({ ...good, months: [good.months[0], { year: 2026, month: 13 }] }));
  assert.ok('error' in parseBackup({ ...good, months: [good.months[0], good.months[0]] }));
  assert.ok('error' in parseBackup({ ...good, settings: {} }));
  assert.ok('error' in parseBackup(null));
});
