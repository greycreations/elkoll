// Beräkningar och validering som delas mellan server och gränssnitt.
export type Contract = 'kvart' | 'fast';

export const VAT = 1.25;

/** Tal från fakturorna. Tibbers belopp är exkl. moms, Härrydas inkl. moms, precis som de står. */
export const NUMBERS = [
  'tibberKwh', 'spot', 'rewards', 'markupKr', 'variableKr', 'monthlyFee', 'tibberTotal',
  'fuse', 'gridYearFee', 'transferOre', 'taxOre', 'startReading', 'endReading', 'gridTotal',
  'carKwh', 'carCost', 'spotOre',
] as const;
export const DATES = ['startDate', 'endDate'] as const;
export const FIELDS = ['year', 'month', 'contract', ...NUMBERS, ...DATES] as const;

export type MonthInput = { year: number; month: number; contract: Contract }
  & Record<(typeof NUMBERS)[number], number | null>
  & Record<(typeof DATES)[number], string | null>;
export type Month = MonthInput & { id: number };
export interface Settings { fixedOre: number; fixedFee: number; spotFee: number }

export const DEFAULT_SETTINGS: Settings = { fixedOre: 90, fixedFee: 39, spotFee: 49 };
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Maj', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'];

export const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((acc, x) => acc + f(x), 0);
export const ratio = (a: number, b: number) => (b ? a / b : 0);
const round2 = (v: number) => Math.round(v * 100 + 1e-7) / 100;

/** Det som räknas ut ur fakturaposterna. Alla kronbelopp här är inkl. moms. */
export function derive<T extends MonthInput>(m: T) {
  const hasTibber = m.tibberKwh !== null && m.spot !== null;
  const hasGrid = m.startReading !== null && m.endReading !== null;
  const gridKwh = hasGrid ? m.endReading! - m.startReading! : 0;
  const kwh = m.tibberKwh ?? gridKwh;

  const markup = m.markupKr ?? 0;
  const variable = m.variableKr ?? 0;
  const tibberExVat = hasTibber ? m.spot! - (m.rewards ?? 0) + markup + variable + (m.monthlyFee ?? 0) : 0;
  const tibberCalc = round2(tibberExVat * VAT);
  // Fakturans summa gäller när den är ifylld, så att totalen blir det som faktiskt betalats.
  const tibberCost = hasTibber ? (m.tibberTotal ?? tibberCalc) : 0;
  const supplierFee = hasTibber ? (m.monthlyFee ?? 0) * VAT : 0;
  const energyCost = hasTibber ? tibberCost - supplierFee : 0;

  const fixedMonth = (m.gridYearFee ?? 0) / 12;
  const transfer = round2((gridKwh * (m.transferOre ?? 0)) / 100);
  const tax = round2((gridKwh * (m.taxOre ?? 0)) / 100);
  const gridCalc = hasGrid ? round2(fixedMonth + transfer + tax) : 0;
  const gridCost = hasGrid ? (m.gridTotal ?? gridCalc) : 0;
  const gridVariable = transfer + tax;
  // Härryda fördelar årsavgiften per dag. Skillnaden mot en tolftedel hamnar i den fasta delen.
  const gridFee = hasGrid ? gridCost - gridVariable : 0;

  const total = tibberCost + gridCost;
  const carKwh = m.carKwh ?? 0;
  const carTotal = m.carCost ?? ratio(carKwh * (energyCost + gridVariable), kwh);
  return {
    ...m, hasTibber, hasGrid, complete: hasTibber && hasGrid, kwh, gridKwh, markup, variable,
    tibberCalc, tibberCost, supplierFee, energyCost, fixedMonth, transfer, tax, gridCalc, gridCost,
    gridVariable, gridFee, total, carUsed: carKwh, carTotal,
  };
}
export type Row = ReturnType<typeof derive<Month>>;
type Derived = ReturnType<typeof derive<MonthInput>>;

export function summarize(list: Derived[]) {
  // Snittpris och andel fasta avgifter blir missvisande för månader där en faktura saknas.
  const complete = list.filter((m) => m.complete);
  const completeCost = sum(complete, (m) => m.total);
  return {
    cost: sum(list, (m) => m.total),
    kwh: sum(list, (m) => m.kwh),
    carKwh: sum(list, (m) => m.carUsed),
    carCost: sum(list, (m) => m.carTotal),
    orePerKwh: ratio(completeCost, sum(complete, (m) => m.kwh)) * 100,
    fixedShare: ratio(sum(complete, (m) => m.supplierFee + m.gridFee), completeCost) * 100,
    incomplete: list.length - complete.length,
  };
}

/** Samma månader ett år tidigare, eller null om någon saknas eller har andra fakturor ifyllda. */
export function previousPeriod(all: Row[], current: Row[]): Row[] | null {
  const prev = current.map((c) => all.find((m) =>
    m.year === c.year - 1 && m.month === c.month && m.hasTibber === c.hasTibber && m.hasGrid === c.hasGrid));
  return current.length && prev.every(Boolean) ? (prev as Row[]) : null;
}

/** Elhandelskostnad för en månad med kvartspris respektive fast pris. diff > 0 betyder att kvartspris är billigare. */
export function compare(m: Derived, s: Settings) {
  const fastContract = m.contract === 'fast';
  const spotEnergy = fastContract ? (m.kwh * (m.spotOre ?? 0)) / 100 : m.energyCost;
  const spot = spotEnergy + (fastContract ? s.spotFee : m.supplierFee);
  const fixed = (m.kwh * s.fixedOre) / 100 + s.fixedFee;
  return { spotEnergy, spot, fixed, diff: fixed - spot };
}

/** Det fasta öre-pris som hade gett samma totalkostnad som kvartspriset. */
export function breakEvenOre(list: Derived[], s: Settings) {
  const spot = sum(list, (m) => compare(m, s).spot);
  return ratio(spot - list.length * s.fixedFee, sum(list, (m) => m.kwh)) * 100;
}

type Raw = Partial<Record<(typeof FIELDS)[number], unknown>>;

/** Tolkar tal skrivna på svenska, t.ex. "1 234,50". Tomt ger null, skräp ger NaN. */
export function parseNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value;
  const text = String(value).replace(/\s/g, '').replace('−', '-').replace(',', '.');
  return text === '' ? null : Number(text);
}

/** Tolkar ett formulär eller en CSV-rad utan att klaga. Ogiltiga tal blir NaN. */
export function readMonth(raw: Raw): MonthInput {
  const value = {
    year: parseNumber(raw.year) ?? NaN,
    month: parseNumber(raw.month) ?? NaN,
    contract: raw.contract === 'fast' ? 'fast' : 'kvart',
  } as MonthInput;
  for (const key of NUMBERS) value[key] = parseNumber(raw[key]);
  for (const key of DATES) value[key] = String(raw[key] ?? '').trim() || null;
  // Grid Rewards står som minuspost på fakturan men är alltid ett avdrag här.
  if (value.rewards !== null) value.rewards = Math.abs(value.rewards);
  if (value.contract !== 'fast') value.spotOre = null;
  return value;
}

const LABELS: Record<(typeof NUMBERS)[number], string> = {
  tibberKwh: 'Tibber: förbrukning', spot: 'Spotpris', rewards: 'Grid Rewards', markupKr: 'Fasta påslag',
  variableKr: 'Rörliga kostnader', monthlyFee: 'Månadsavgift', tibberTotal: 'Tibber: fakturans summa',
  fuse: 'Säkring', gridYearFee: 'Fast avgift', transferOre: 'Elöverföring', taxOre: 'Energiskatt',
  startReading: 'Avläsning vid start', endReading: 'Avläsning vid slut', gridTotal: 'Härryda: fakturans summa',
  carKwh: 'Bilens kWh', carCost: 'Bilens kostnad', spotOre: 'Kvartsprisets snitt',
};

export function parseSettings(raw: unknown): Settings | null {
  const settings = {} as Settings;
  for (const key of ['fixedOre', 'fixedFee', 'spotFee'] as const) {
    const n = parseNumber((raw as Partial<Settings> | null | undefined)?.[key]);
    if (n === null || !Number.isFinite(n) || n < 0) return null;
    settings[key] = n;
  }
  return settings;
}

export function validateMonth(raw: Raw): { value: MonthInput } | { error: string } {
  const value = readMonth(raw);
  const errors: string[] = [];
  if (!Number.isInteger(value.year) || value.year < 2000 || value.year > 2100) errors.push('År måste vara mellan 2000 och 2100.');
  if (!Number.isInteger(value.month) || value.month < 1 || value.month > 12) errors.push('Månad måste vara 1–12.');
  if (raw.contract && raw.contract !== 'fast' && raw.contract !== 'kvart') errors.push('Avtal måste vara "kvart" eller "fast".');
  for (const key of NUMBERS) {
    const n = value[key];
    if (n !== null && (!Number.isFinite(n) || n < 0)) errors.push(`${LABELS[key]} måste vara ett tal som är 0 eller större.`);
  }
  for (const key of DATES) {
    const d = value[key];
    if (d !== null && !(/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)))) errors.push('Datum skrivs som ÅÅÅÅ-MM-DD.');
  }
  if (errors.length) return { error: errors.join(' ') };

  // Förifyllda avgifter och startavläsning räknas inte: det är spotpris respektive slutavläsning
  // som visar att fakturan har kommit.
  const tibber = value.spot !== null || value.tibberKwh !== null || value.tibberTotal !== null;
  const grid = value.endReading !== null || value.gridTotal !== null;
  const need = (keys: (typeof NUMBERS)[number][], company: string) => {
    const missing = keys.filter((k) => value[k] === null).map((k) => LABELS[k]);
    if (missing.length) errors.push(`${company}-fakturan saknar: ${missing.join(', ')}.`);
  };
  if (tibber) need(['tibberKwh', 'spot', 'markupKr', 'variableKr', 'monthlyFee'], 'Tibber');
  if (grid) need(['gridYearFee', 'transferOre', 'taxOre', 'startReading', 'endReading'], 'Härryda');
  if (!tibber && !grid) errors.push('Fyll i minst en av fakturorna.');
  if (grid && value.startReading !== null && value.endReading !== null && value.endReading < value.startReading) {
    errors.push('Avläsningen vid slut kan inte vara lägre än vid start.');
  }
  if (!errors.length) {
    if ((value.carKwh ?? 0) > derive(value).kwh) errors.push('Bilens kWh kan inte vara mer än den totala förbrukningen.');
    if (value.contract === 'fast' && value.spotOre === null) errors.push('Ange kvartsprisets snitt, annars går månaden inte att jämföra.');
  }
  return errors.length ? { error: errors.join(' ') } : { value };
}
