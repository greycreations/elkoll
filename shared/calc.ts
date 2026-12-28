// Beräkningar och validering som delas mellan server och gränssnitt.
export type Contract = 'kvart' | 'fast';

export interface MonthInput {
  year: number;
  month: number;
  kwh: number;
  energyCost: number;
  gridVariable: number;
  supplierFee: number;
  gridFee: number;
  carKwh: number;
  carCost: number;
  contract: Contract;
  spotOre: number | null;
}
export interface Month extends MonthInput { id: number }
export interface Settings { fixedOre: number; fixedFee: number; spotFee: number }

export const DEFAULT_SETTINGS: Settings = { fixedOre: 90, fixedFee: 39, spotFee: 49 };
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Maj', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'];

export const total = (m: MonthInput) => m.energyCost + m.gridVariable + m.supplierFee + m.gridFee;
export const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((acc, x) => acc + f(x), 0);
export const ratio = (a: number, b: number) => (b ? a / b : 0);

export function summarize(list: MonthInput[]) {
  const cost = sum(list, total);
  const kwh = sum(list, (m) => m.kwh);
  const carKwh = sum(list, (m) => m.carKwh);
  const carCost = sum(list, (m) => m.carCost);
  return {
    cost, kwh, carKwh, carCost,
    orePerKwh: ratio(cost, kwh) * 100,
    fixedShare: ratio(sum(list, (m) => m.supplierFee + m.gridFee), cost) * 100,
  };
}

/** Samma månader ett år tidigare, eller null om någon av dem saknas. */
export function previousPeriod(all: Month[], current: Month[]): Month[] | null {
  const prev = current.map((c) => all.find((m) => m.year === c.year - 1 && m.month === c.month));
  return current.length && prev.every(Boolean) ? (prev as Month[]) : null;
}

/** Elhandelskostnad för en månad med kvartspris respektive fast pris. diff > 0 betyder att kvartspris är billigare. */
export function compare(m: MonthInput, s: Settings) {
  const spotEnergy = m.contract === 'fast' ? (m.kwh * (m.spotOre ?? 0)) / 100 : m.energyCost;
  const spot = spotEnergy + s.spotFee;
  const fixed = (m.kwh * s.fixedOre) / 100 + s.fixedFee;
  return { spotEnergy, spot, fixed, diff: fixed - spot };
}

/** Det fasta öre-pris som hade gett samma totalkostnad som kvartspriset. */
export function breakEvenOre(list: MonthInput[], s: Settings) {
  const spot = sum(list, (m) => compare(m, s).spot);
  return ratio(spot - list.length * s.fixedFee, sum(list, (m) => m.kwh)) * 100;
}

type Raw = Partial<Record<keyof MonthInput, unknown>>;

/** Tolkar tal skrivna på svenska, t.ex. "1 234,50". Tomt ger null, skräp ger NaN. */
export function parseNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value;
  const text = String(value).replace(/\s/g, '').replace(',', '.');
  return text === '' ? null : Number(text);
}

export function validateMonth(raw: Raw): { value: MonthInput } | { error: string } {
  const errors: string[] = [];
  const num = (key: keyof MonthInput, label: string, required = false) => {
    const n = parseNumber(raw[key]);
    if (n === null) {
      if (required) errors.push(`${label} måste anges.`);
      return 0;
    }
    if (!Number.isFinite(n) || n < 0) errors.push(`${label} måste vara ett tal som är 0 eller större.`);
    return n;
  };
  const year = num('year', 'År', true);
  const month = num('month', 'Månad', true);
  const kwh = num('kwh', 'Förbrukning', true);
  const energyCost = num('energyCost', 'Kostnad för el', true);
  const gridVariable = num('gridVariable', 'Rörlig nätavgift');
  const supplierFee = num('supplierFee', 'Fast avgift elhandel');
  const gridFee = num('gridFee', 'Fast avgift elnät');
  const carKwh = num('carKwh', 'Bilens kWh');
  let carCost = num('carCost', 'Bilens kostnad');
  const contract: Contract = raw.contract === 'fast' ? 'fast' : 'kvart';
  const hasSpot = parseNumber(raw.spotOre) !== null;
  const spotOre = contract === 'fast' && hasSpot ? num('spotOre', 'Kvartsprisets snitt') : null;

  if (!errors.length) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) errors.push('År måste vara mellan 2000 och 2100.');
    if (!Number.isInteger(month) || month < 1 || month > 12) errors.push('Månad måste vara 1–12.');
    if (raw.contract && raw.contract !== 'fast' && raw.contract !== 'kvart') errors.push('Avtal måste vara "kvart" eller "fast".');
    if (carKwh > kwh) errors.push('Bilens kWh kan inte vara mer än den totala förbrukningen.');
    if (contract === 'fast' && spotOre === null) errors.push('Ange kvartsprisets snitt, annars går månaden inte att jämföra.');
  }
  if (errors.length) return { error: errors.join(' ') };

  // Lämnas bilens kostnad tom räknas den ut från månadens snittpris för el och rörlig nätavgift.
  if (parseNumber(raw.carCost) === null && kwh) carCost = Math.round((carKwh * (energyCost + gridVariable)) / kwh);
  return { value: { year, month, kwh, energyCost, gridVariable, supplierFee, gridFee, carKwh, carCost, contract, spotOre } };
}
