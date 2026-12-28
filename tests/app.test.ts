import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { breakEvenOre, compare, previousPeriod, summarize, validateMonth, DEFAULT_SETTINGS } from '../shared/calc.ts';
import { parseCsv, toCsv } from '../shared/csv.ts';

const base = { year: 2026, month: 1, kwh: 2000, energyCost: 2200, gridVariable: 1400, supplierFee: 49, gridFee: 445, carKwh: 300, carCost: 500, contract: 'kvart' as const, spotOre: null };

test('summering', () => {
  const s = summarize([base]);
  assert.equal(s.cost, 4094);
  assert.equal(Math.round(s.orePerKwh), 205);
  assert.equal(Math.round(s.fixedShare), 12);
});

test('jämförelse fast mot kvartspris', () => {
  const c = compare(base, DEFAULT_SETTINGS);
  assert.deepEqual([c.spot, c.fixed, c.diff], [2249, 1839, -410]);
  assert.equal(compare({ ...base, contract: 'fast', spotOre: 50 }, DEFAULT_SETTINGS).spot, 1049);
  const even = breakEvenOre([base], DEFAULT_SETTINGS);
  assert.ok(Math.abs(compare(base, { ...DEFAULT_SETTINGS, fixedOre: even }).diff) < 1e-9);
});

test('föregående period kräver att alla månader finns', () => {
  const now = { id: 1, ...base };
  assert.equal(previousPeriod([now], [now]), null);
  const prev = { id: 2, ...base, year: 2025 };
  assert.deepEqual(previousPeriod([now, prev], [now]), [prev]);
});

test('validering', () => {
  assert.ok('error' in validateMonth({ ...base, carKwh: 3000 }));
  assert.ok('error' in validateMonth({ ...base, month: 13 }));
  assert.ok('error' in validateMonth({ ...base, kwh: '' }));
  assert.ok('error' in validateMonth({ ...base, contract: 'fast' }));
  const auto = validateMonth({ ...base, carCost: '' });
  assert.ok('value' in auto);
  assert.equal(auto.value.carCost, 540);
});

test('CSV fram och tillbaka, med decimalkomma', () => {
  const month = { ...base, kwh: 2000.5 };
  assert.deepEqual(parseCsv(toCsv([month])), { months: [month] });
  assert.ok('error' in parseCsv('år;månad\n2026;1'));
  assert.ok('error' in parseCsv('år;månad;kwh;el_kr\n2026;1;10;5\n2026;1;10;5'));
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
  assert.equal((await send(`/months/${id}`, 'PUT', { ...base, kwh: 1800 })).status, 200);
  assert.equal(db.list()[0].kwh, 1800);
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
