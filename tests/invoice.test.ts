import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseInvoice } from '../shared/invoice.ts';

// Påhittade fakturarader med samma uppbyggnad som de riktiga. Inga riktiga uppgifter får hamna här.
const tibber = [
  'Faktura | Test Testsson',
  'Fakturadatum: 3 februari 2027 | 111 11 Provstad',
  'Avtal: Kvartspris, löpande',
  'Spotpris för januari 2027 | 1 000,00 kr',
  '1 000,00 kWh à 100,00 öre/kWh.',
  'Besparing med Grid Rewards för januari 2027 | −40,00 kr',
  'Besparing per kWh: 4,00 öre.',
  'Fasta påslag för januari 2027 | 60,00 kr',
  '1 000,00 kWh à 6,00 öre/kWh. (Detaljer).',
  'Rörliga kostnader för januari 2027 | 40,00 kr',
  'Månadsavgift för januari 2027 | 40,00 kr',
  'Moms 25% | 275,00 kr',
  'Summa',
  '1 375 kr',
  'Nätavgifterna faktureras av Härryda Energi AB och är inte en del av denna faktura.',
  'Tibber AB, Exempelgatan 1',
];
const grid = [
  'START_NEW_PAGE%%personnr = 000000-0000%%name = Test Testsson',
  'Avser period: 2026-12-01 - 2026-12-31',
  '2027-01-30 | 1 000,00 SEK | 1 000,00 SEK | 250,00 SEK | 0,00 SEK | 1 260,00 SEK',
  'Härryda Energi AB',
  'Fast avgift 20A',
  'Fast avgift | 2026-12-01 - 2026-12-31 | 31 dagar | 6 000,00 kr/år | 510,00',
  'Elöverföring | 2026-12-01 - 2026-12-31 | 1 000 kWh | 30,00 öre/kWh | 300,00',
  'Energiskatt | 2026-12-01 - 2026-12-31 | 1 000 kWh | 45,00 öre/kWh | 450,00',
  '1111111111111111 | 2026-12-01 | 5 000 | Avläst',
  '1111111111111111 | 2027-01-01 | 6 000 | Avläst',
];

test('Tibberfakturan ger alla fält och perioden, inte fakturadatumet', () => {
  const invoice = parseInvoice(tibber)!;
  assert.equal(invoice.supplier, 'tibber');
  assert.deepEqual(invoice.period, { year: 2027, month: 1 });
  assert.equal(invoice.contract, 'kvart');
  assert.deepEqual(invoice.fields, { tibberKwh: 1000, spot: 1000, rewards: 40, markupKr: 60, variableKr: 40, monthlyFee: 40, tibberTotal: 1375 });
  assert.deepEqual(invoice.warnings, []);
});

test('Härrydafakturan hamnar på perioden och personraden ignoreras', () => {
  const invoice = parseInvoice(grid)!;
  assert.equal(invoice.supplier, 'harryda');
  assert.deepEqual(invoice.period, { year: 2026, month: 12 });
  assert.deepEqual(invoice.fields, {
    fuse: 20, gridYearFee: 6000, transferOre: 30, taxOre: 45, gridTotal: 1260,
    startDate: '2026-12-01', startReading: 5000, endDate: '2027-01-01', endReading: 6000,
  });
  assert.deepEqual(invoice.warnings, []);
  assert.doesNotMatch(JSON.stringify(invoice), /Testsson|000000/);
});

test('En månad utan Grid Rewards ger ingen varning', () => {
  const lines = tibber.filter((l) => !l.startsWith('Besparing')).map((l) => (l === '1 375 kr' ? '1 425 kr' : l));
  const invoice = parseInvoice(lines)!;
  assert.equal(invoice.fields.rewards, undefined);
  assert.deepEqual(invoice.warnings, []);
});

test('Det som inte går att läsa säkert lämnas tomt och flaggas', () => {
  const split = parseInvoice(grid.map((l) => l.replace('Avser period: 2026-12-01', 'Avser period: 2026-11-15')))!;
  assert.equal(split.period, null);

  const twoPrices = parseInvoice([...grid, grid[6]!])!;
  assert.equal(twoPrices.fields.transferOre, undefined);
  assert.match(twoPrices.warnings.join(' '), /flera gånger/);

  const unknownFee = parseInvoice(tibber.map((l) => (l === '1 375 kr' ? '1 500 kr' : l)))!;
  assert.match(unknownFee.warnings.join(' '), /stämmer inte/);

  assert.equal(parseInvoice(['Kvitto', 'Något annat']), null);
});
