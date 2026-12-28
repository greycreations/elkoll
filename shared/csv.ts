import { validateMonth, type MonthInput } from './calc.ts';

const COLUMNS: [string, keyof MonthInput][] = [
  ['år', 'year'], ['månad', 'month'], ['kwh', 'kwh'], ['el_kr', 'energyCost'],
  ['nät_rörligt_kr', 'gridVariable'], ['elhandel_fast_kr', 'supplierFee'], ['nät_fast_kr', 'gridFee'],
  ['bil_kwh', 'carKwh'], ['bil_kr', 'carCost'], ['avtal', 'contract'], ['kvartspris_öre', 'spotOre'],
];
const REQUIRED = ['år', 'månad', 'kwh', 'el_kr'];

export function toCsv(months: MonthInput[]) {
  const cell = (v: unknown) => (v === null ? '' : String(v).replace('.', ','));
  const lines = months.map((m) => COLUMNS.map(([, key]) => cell(m[key])).join(';'));
  return [COLUMNS.map(([name]) => name).join(';'), ...lines].join('\r\n') + '\r\n';
}

export function parseCsv(text: string): { months: MonthInput[] } | { error: string } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.replace(/[;\s]/g, ''));
  if (lines.length < 2) return { error: 'Filen innehåller inga rader.' };
  const header = lines[0].split(';').map((h) => h.trim().toLowerCase());
  const missing = REQUIRED.filter((name) => !header.includes(name));
  if (missing.length) return { error: `Kolumner saknas: ${missing.join(', ')}. Filen ska vara semikolonseparerad.` };

  const months: MonthInput[] = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.slice(1).entries()) {
    const cells = line.split(';').map((c) => c.trim());
    const raw: Record<string, string> = {};
    for (const [name, key] of COLUMNS) raw[key] = cells[header.indexOf(name)] ?? '';
    raw.contract = raw.contract.toLowerCase();
    const result = validateMonth(raw);
    if ('error' in result) return { error: `Rad ${index + 2}: ${result.error}` };
    const id = `${result.value.year}-${result.value.month}`;
    if (seen.has(id)) return { error: `Rad ${index + 2}: månaden finns två gånger i filen.` };
    seen.add(id);
    months.push(result.value);
  }
  return { months };
}
