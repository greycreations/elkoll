// Tolkar texten i Tibbers och Härryda Energis PDF-fakturor. Varje rad är textbitarna på samma höjd, åtskilda med " | ".
// Bara de fält formuläret har plockas ut. Namn, adress och personnummer lämnar aldrig tolken.
import { parseNumber, VAT } from './calc.ts';

export type Supplier = 'tibber' | 'harryda';
export type InvoiceKey =
  | 'tibberKwh' | 'spot' | 'rewards' | 'markupKr' | 'variableKr' | 'monthlyFee' | 'tibberTotal'
  | 'fuse' | 'gridYearFee' | 'transferOre' | 'taxOre' | 'startReading' | 'endReading' | 'gridTotal'
  | 'startDate' | 'endDate';
export interface Invoice {
  supplier: Supplier;
  /** Förbrukningsperioden. null när fakturan inte anger exakt en kalendermånad. */
  period: { year: number; month: number } | null;
  contract: 'kvart' | null;
  fields: Partial<Record<InvoiceKey, number | string>>;
  warnings: string[];
}

export const SUPPLIERS: Record<Supplier, string> = { tibber: 'Tibber', harryda: 'Härryda Energi' };

const NUMBER = '([−-]?\\d[\\d\\s]*(?:,\\d+)?)';
const MONTH_NAMES = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];

/** Första gruppen i varje rad som matchar. */
const all = (lines: string[], re: RegExp) => lines.map((l) => l.match(re)).filter((m) => m !== null);

export function parseInvoice(input: string[]): Invoice | null {
  // Härrydas PDF har en dold styrrad med personuppgifter överst på varje sida.
  const lines = input.filter((l) => !l.startsWith('START_NEW_PAGE'));
  const text = lines.join('\n');
  // Tibbers faktura nämner också Härryda Energi, så Tibber måste prövas först.
  if (/Tibber AB/.test(text)) return tibber(lines);
  if (/Härryda Energi/.test(text)) return harryda(lines);
  return null;
}

function collector(supplier: Supplier) {
  const invoice: Invoice = { supplier, period: null, contract: null, fields: {}, warnings: [] };
  /** Lägger in ett värde bara om det finns exakt en träff. Appen gissar inte. */
  const take = (key: InvoiceKey, label: string, found: string[], optional = false) => {
    if (found.length === 1) {
      const value = key === 'startDate' || key === 'endDate' ? found[0]! : parseNumber(found[0])!;
      invoice.fields[key] = typeof value === 'number' ? Math.abs(value) : value;
    } else if (found.length > 1) {
      invoice.warnings.push(`${label} förekommer flera gånger på fakturan. Fyll i den själv.`);
    } else if (!optional) {
      invoice.warnings.push(`${label} kunde inte läsas.`);
    }
  };
  return { invoice, take };
}

const value = (invoice: Invoice, key: InvoiceKey) => invoice.fields[key] as number | undefined;

function tibber(lines: string[]): Invoice {
  const { invoice, take } = collector('tibber');
  const periods = all(lines, /^Spotpris för (\p{L}+) (\d{4})/u);
  const month = MONTH_NAMES.indexOf(periods[0]?.[1]?.toLowerCase() ?? '') + 1;
  if (periods.length === 1 && month) invoice.period = { year: Number(periods[0]![2]), month };

  const contract = all(lines, /^Avtal: (.*)/)[0]?.[1] ?? '';
  if (/kvartspris/i.test(contract)) invoice.contract = 'kvart';
  else invoice.warnings.push('Avtalstypen kändes inte igen. Kontrollera Elavtal i formuläret.');

  const amount = (label: string) => all(lines, new RegExp(`^${label}[^|]*\\| ${NUMBER} kr$`)).map((m) => m[1]!);
  // Förbrukningen står på raden under spotpriset: "2 485,70 kWh à 170,59 öre/kWh."
  const spotRow = lines.findIndex((l) => l.startsWith('Spotpris för'));
  take('tibberKwh', 'Förbrukningen', all(spotRow < 0 ? [] : [lines[spotRow + 1] ?? ''], new RegExp(`^${NUMBER} kWh à`)).map((m) => m[1]!));
  take('spot', 'Spotpriset', amount('Spotpris för'));
  take('rewards', 'Grid Rewards', amount('Besparing med Grid Rewards'), true);
  take('markupKr', 'Fasta påslag', amount('Fasta påslag'));
  take('variableKr', 'Rörliga kostnader', amount('Rörliga kostnader'));
  take('monthlyFee', 'Månadsavgiften', amount('Månadsavgift'));
  const sumRow = lines.indexOf('Summa');
  take('tibberTotal', 'Summan', all(sumRow < 0 ? [] : [lines[sumRow + 1] ?? ''], new RegExp(`^${NUMBER} kr$`)).map((m) => m[1]!));

  const total = value(invoice, 'tibberTotal');
  const spot = value(invoice, 'spot');
  if (total !== undefined && spot !== undefined) {
    const calc = (spot - (value(invoice, 'rewards') ?? 0) + (value(invoice, 'markupKr') ?? 0)
      + (value(invoice, 'variableKr') ?? 0) + (value(invoice, 'monthlyFee') ?? 0)) * VAT;
    if (Math.abs(total - calc) >= 1.5) invoice.warnings.push('Posterna stämmer inte med fakturans summa. Kan det finnas en post som appen inte känner till?');
  }
  return invoice;
}

function harryda(lines: string[]): Invoice {
  const { invoice, take } = collector('harryda');
  const period = all(lines, /^Avser period: (\d{4})-(\d\d)-\d\d - (\d{4})-(\d\d)-\d\d/)[0];
  if (period && period[1] === period[3] && period[2] === period[4]) invoice.period = { year: Number(period[1]), month: Number(period[2]) };

  take('fuse', 'Säkringen', all(lines, /^Fast avgift (\d+)\s?A$/).map((m) => m[1]!));
  // "Elöverföring | 2026-10-01 - 2026-10-31 | 1 683 kWh | 23,90 öre/kWh | 402,24"
  const rows = (label: string) => all(lines, new RegExp(`^${label} \\| [\\d-]+ - [\\d-]+ \\| ${NUMBER} (?:dagar|kWh) \\| ${NUMBER} (?:kr/år|öre/kWh) \\| ${NUMBER}$`));
  const [fee, transfer, tax] = [rows('Fast avgift'), rows('Elöverföring'), rows('Energiskatt')];
  take('gridYearFee', 'Fast avgift', fee.map((m) => m[2]!));
  take('transferOre', 'Elöverföringen', transfer.map((m) => m[2]!));
  take('taxOre', 'Energiskatten', tax.map((m) => m[2]!));

  // "mätarnummer | 2026-10-01 | 126 118 | Avläst", en rad för start och en för slut.
  const readings = all(lines, /^\d{10,} \| (\d{4}-\d\d-\d\d) \| (\d[\d\s]*) \|/);
  const pair = readings.length === 2 ? readings : [];
  if (readings.length !== 2) invoice.warnings.push('Mätaravläsningarna kunde inte läsas. Fyll i dem själv.');
  take('startDate', 'Startdatum', pair.slice(0, 1).map((m) => m[1]!), true);
  take('startReading', 'Startavläsningen', pair.slice(0, 1).map((m) => m[2]!), true);
  take('endDate', 'Slutdatum', pair.slice(1).map((m) => m[1]!), true);
  take('endReading', 'Slutavläsningen', pair.slice(1).map((m) => m[2]!), true);
  take('gridTotal', 'Summan', all(lines, new RegExp(`\\| ${NUMBER} SEK$`)).map((m) => m[1]!));

  const total = value(invoice, 'gridTotal');
  if (total !== undefined && fee.length && transfer.length && tax.length) {
    const sum = [...fee, ...transfer, ...tax].reduce((acc, m) => acc + parseNumber(m[3])!, 0);
    if (Math.abs(total - sum) >= 1.5) invoice.warnings.push('Posterna stämmer inte med fakturans summa. Kan det finnas en post som appen inte känner till?');
  }
  const [start, end] = [value(invoice, 'startReading'), value(invoice, 'endReading')];
  const billed = parseNumber(transfer[0]?.[1]);
  if (start !== undefined && end !== undefined && billed !== null && Math.abs(end - start - billed) > 1) {
    invoice.warnings.push('Skillnaden mellan avläsningarna stämmer inte med debiterad förbrukning.');
  }
  return invoice;
}
