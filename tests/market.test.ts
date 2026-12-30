import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createCollector } from '../server/collector.ts';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { derive, readMonth } from '../shared/calc.ts';
import { DATA_URL, DEFAULT_PROFILE, oreAt, ownFrom, parseData, parseElprisCsv, parsePage, parseProfile, summaryAt } from '../shared/market.ts';
import { parseTariff } from '../shared/tariffs.ts';

// Påhittade siffror. Ett avtal på 100 öre plus 20 kr/mån: 112 öre vid 2 000 kWh, 104,8 vid 5 000.
const level = (cheapest: number) => ({ cheapest, cheapestDiscount: false, median: cheapest + 20, offers: 7 });
const data = JSON.stringify({
  version: 1, updated: '2026-05-01T10:00:00Z', vatIncluded: true,
  areas: { SE3: { fixed12: { months: 12, kwh2000: level(112), kwh5000: level(104.8), kwh20000: level(101.2) } } },
});
const row = (name: string, months: number, ore: string, fee: string) => `<tr class="cmp-row cmp-row--flow"><td><a href="/sv/elhandlare/x">${name}</a><a class="ext ext--label" href="https://exempel.se/el?a=1&amp;b=2">Till bolaget</a></td>`
  + `<td class="num cmp-term" data-l="Bindningstid">${months}<!-- --> <small>mån</small></td>`
  + `<td class="num strong glc cmp-price"><span class="gl-l"><a href="/o">Jämförpris</a></span>${ore}<!-- --> <small>öre/kWh</small></td>`
  + `<td class="num cmp-fee">${fee} <small>kr/mån</small></td></tr>`;
const page = `<table><tbody>${row('Alfa &amp; Beta', 12, '112,0', '20')}${row('Gamma', 36, '120', '<abbr title="x">≈ <!-- -->24</abbr>')}</tbody></table>`;

test('datafilen: nivåer och omräkning till annan förbrukning', () => {
  const { stamp, levels } = parseData(data);
  assert.equal(stamp, '2026-05-01T10:00:00Z');
  assert.equal(levels.length, 3);
  const [s] = summaryAt(levels, 'SE3', 10_000);
  assert.ok(Math.abs(s.cheapest - 102.4) < 1e-9);
  assert.ok(Math.abs(s.median! - 122.4) < 1e-9);
  assert.equal(summaryAt(levels, 'SE3', 5000)[0].cheapest, 104.8);
  assert.throws(() => parseData(data.replace('"version":1', '"version":2')));
});

test('jämförelsesidan: namn, pris och avgift', () => {
  const offers = parsePage(page, { Gamma: { origin: 'Förnybar', url: 'https://gamma.se' } });
  assert.deepEqual(offers.map((o) => [o.name, o.months, o.ore, o.fee, o.origin]), [['Alfa & Beta', 12, 112, 20, 'Ej verifierat'], ['Gamma', 36, 120, 24, 'Förnybar']]);
  assert.equal(offers[0].link, 'https://exempel.se/el?a=1&b=2');
  assert.ok(Math.abs(oreAt(offers[0], 5000) - 104.8) < 1e-9);
  assert.throws(() => parsePage('<table></table>', {}));
});

test('brytpunkten räknas ur de senaste tolv månaderna', () => {
  const month = (year: number, m: number, tibberTotal: number | string) => derive({
    id: year * 100 + m,
    ...readMonth({ year, month: m, tibberKwh: 500, spot: tibberTotal === '' ? '' : 400, monthlyFee: 40, markupKr: 0, variableKr: 0, tibberTotal }),
  });
  const own = ownFrom([month(2025, 1, 9999), month(2026, 1, 600), month(2026, 2, 700)]);
  assert.equal(own.ore, 130); // 1 300 kr för 1 000 kWh, januari 2025 ligger utanför
  assert.equal(own.priceMonths, 2);
  assert.equal(own.annualKwh, Math.round((1000 / 59) * 365));
  assert.equal(ownFrom([]).ore, null);
});

test('historik från gamla Elpris', () => {
  const header = 'Loggdatum;Uppdatering;Elområde;kWh/år;Bindning år;Leverantör / produkt;Öre/kWh;Kr/år;Ursprung;Avtalslänk;Ursprungskälla;Fel';
  const line = (kwh: number, ore: string) => `2026-12-14;14 dec;SE3;${kwh};1;"Alfa; Beta";${ore};1;Förnybar;https://a.se;;`;
  const parsed = parseElprisCsv(`\uFEFF${header}\r\n${line(2000, '112')}\r\n${line(5000, '104,8')}\r\n2026-12-13;;;;;;;;;;;Fel hos källan\r\n`);
  assert.ok('days' in parsed);
  const [day] = parsed.days;
  assert.equal(parsed.days.length, 1);
  assert.deepEqual(day.offers.map((o) => [o.name, o.months, o.ore, o.fee]), [['Alfa; Beta', 12, 112, 20]]);
  assert.equal(day.levels.length, 2);
  assert.ok('error' in parseElprisCsv('a;b\n1;2'));
});

test('tariffen från Härryda, inklusive moms', () => {
  const html = `Nedan gäller från och med 2024-04-01 23,90 öre/kWh inkl. moms<table>${[['16A', 3720, 4650], ['20A', 4640, '5 800'], ['25A', 5776, 7220], ['35A', 7920, 9900]]
    .map((c) => `<tr>${c.map((v) => `<td>${v}</td>`).join('')}</tr>`).join('')}</table>`;
  const tariff = parseTariff('Härryda Energi AB', html, '2026-05-01');
  assert.deepEqual([tariff.fixed['20A'], tariff.rate], [5800, 23.9]);
  assert.throws(() => parseTariff('Härryda Energi AB', html.replace('5 800', '800'), '2026-05-01'));
});

test('profilen kontrolleras', () => {
  assert.deepEqual(parseProfile(DEFAULT_PROFILE), DEFAULT_PROFILE);
  assert.equal(parseProfile({ ...DEFAULT_PROFILE, area: 'SE9' }), null);
  assert.equal(parseProfile({ ...DEFAULT_PROFILE, term: 5 }), null);
});

test('insamlingen sparar priserna även när namnen inte går att läsa', async () => {
  const db = openDb(':memory:');
  const collector = createCollector(db, async (url) => (url === DATA_URL ? data : '<html>ombyggd</html>'));
  await collector.collect();
  const [day] = db.priceDays();
  assert.equal(day.levels.length, 3);
  assert.deepEqual(day.offers, []);
  assert.match(day.warning!, /Leverantörsnamnen/);
  assert.equal(collector.due(), false);

  const broken = openDb(':memory:');
  await assert.rejects(createCollector(broken, async () => 'skräp').collect());
  assert.ok(broken.priceError());
  db.close();
  broken.close();
});

test('API: säkerhetskopian tar med prishistorik och profil', async () => {
  const source = openDb(':memory:');
  const target = openDb(':memory:');
  await createCollector(source, async (url) => (url === DATA_URL ? data : page)).collect();
  source.saveProfile({ ...DEFAULT_PROFILE, area: 'SE4' });
  const servers = [createApp(source).listen(0), createApp(target).listen(0)];
  const [from, to] = servers.map((s) => `http://127.0.0.1:${(s.address() as AddressInfo).port}/api`);
  const file = await (await fetch(`${from}/backup`)).text();
  const result = await (await fetch(`${to}/restore`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: file })).json();
  assert.equal((result as { priceDays: number }).priceDays, 1);
  assert.deepEqual(target.priceDays(), source.priceDays());
  assert.equal(target.getProfile().area, 'SE4');
  for (const s of servers) s.close();
  source.close();
  target.close();
});
