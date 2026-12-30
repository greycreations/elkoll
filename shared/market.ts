// Fasta elavtal. Två källor hos kollaelpris.se: den öppna datafilen (lägsta och median per elområde) och
// jämförelsesidan (de 15 billigaste avtalen i SE3 med namn).
import { MONTHS, sum, type Row } from './calc.ts';

export const AREAS = ['SE1', 'SE2', 'SE3', 'SE4'] as const;
export type Area = (typeof AREAS)[number];
export const REFERENCE_KWH = [2000, 5000, 20000] as const;
export const SUMMARY_TERMS = [12, 24, 36] as const;
export const NAMED_AREA: Area = 'SE3';
export const DATA_URL = 'https://www.kollaelpris.se/data/v1/fast-elpris.json';
export const PAGE_URL = 'https://www.kollaelpris.se/sv?typ=fixed';
export const LINK_URL = 'https://www.kollaelpris.se/sv?typ=fixed#resultat';

/** Lägsta och mittersta jämförpris för ett område, en bindningstid och en förbrukningsnivå. */
export type Level = [area: Area, months: number, kwh: number, cheapest: number, median: number | null, count: number, discount: boolean];
/** Ett namngivet avtal i SE3. Jämförpriset gäller 2 000 kWh om året, avgiften är kronor per månad. */
export interface Named { name: string; months: number; ore: number; fee: number; link: string; origin: string; source: string; campaign: boolean }
export interface PriceDay { day: string; stamp: string; levels: Level[]; offers: Named[]; warning?: string }
export type Catalog = Record<string, { url?: string; origin?: string; source?: string }>;

export function decode(s: string) {
  const named: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', aring: 'å', auml: 'ä', ouml: 'ö',
    Aring: 'Å', Auml: 'Ä', Ouml: 'Ö', eacute: 'é', ndash: '–', mdash: '—',
  };
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return named[e] ?? all;
    return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const https = (v: unknown) => (typeof v === 'string' && v.startsWith('https://') ? v : '');

export function parseData(text: string): { stamp: string; levels: Level[] } {
  const data = JSON.parse(text);
  if (data?.version !== 1 || typeof data.updated !== 'string' || data.vatIncluded !== true) throw new Error('Datafilen har fått ett nytt format.');
  const levels: Level[] = [];
  for (const area of AREAS) {
    for (const months of SUMMARY_TERMS) {
      for (const kwh of REFERENCE_KWH) {
        const v = data.areas?.[area]?.[`fixed${months}`]?.[`kwh${kwh}`];
        if (positive(v?.cheapest)) levels.push([area, months, kwh, v.cheapest, positive(v.median) ? v.median : null, Number(v.offers) || 0, v.cheapestDiscount === true]);
      }
    }
  }
  if (!levels.some((l) => l[0] === NAMED_AREA)) throw new Error('Datafilen saknar priser.');
  return { stamp: data.updated, levels };
}

export function originOf(company: string, catalog: Catalog) {
  const entry = catalog[company];
  return { origin: entry?.origin ?? 'Ej verifierat', source: entry?.origin ? https(entry.source ?? entry.url) : '' };
}

export function parsePage(page: string, catalog: Catalog): Named[] {
  const table = page.slice(page.indexOf('<table'), page.indexOf('</table>'));
  const text = (html: string | undefined) => decode((html ?? '').replace(/<!--.*?-->/gs, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  const offers: Named[] = [];
  for (const [row] of table.matchAll(/<tr class="cmp-row[^"]*".*?<\/tr>/gs)) {
    const cell = (cls: string) => row.match(new RegExp(`<td[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>(.*?)</td>`, 's'))?.[1];
    const company = row.match(/<a href="(\/sv\/elhandlare\/[a-z0-9-]+)">(.*?)<\/a>/s);
    const months = Number(text(cell('cmp-term')).match(/^(\d+) mån/)?.[1]);
    // Första talet i cellen är priset; framför står rubriken som visas på smala skärmar.
    const ore = Number(text(cell('cmp-price')).match(/(\d+(?:,\d+)?) öre/)?.[1].replace(',', '.'));
    const fee = Number(text(cell('cmp-fee')).match(/(\d+(?:,\d+)?) kr/)?.[1].replace(',', '.'));
    if (!company || !positive(months) || !positive(ore) || !Number.isFinite(fee)) throw new Error('Jämförelsesidan har ändrats.');
    const name = text(company[2]);
    const external = row.match(/<a class="ext[^"]*" href="(https:\/\/[^"]+)"/)?.[1];
    offers.push({
      name, months, ore, fee,
      link: external ? decode(external) : `https://www.kollaelpris.se${company[1]}`,
      ...originOf(name, catalog),
      campaign: /kampanj|nya kunder/i.test(row),
    });
  }
  if (!offers.length) throw new Error('Jämförelsesidan har ändrats.');
  return offers;
}

/** Jämförpriset vid annan förbrukning: energipriset är detsamma, avgiften slås ut på fler eller färre kWh. */
export const oreAt = (o: Named, kwh: number) => o.ore + o.fee * 1200 * (1 / kwh - 1 / 2000);

/**
 * Datafilen har tre förbrukningsnivåer. Mellan dem räknas priset linjärt i 1/kWh,
 * vilket är exakt för ett avtal med fast månadsavgift.
 */
function between(points: [kwh: number, ore: number][], kwh: number) {
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  if (sorted.length === 1) return sorted[0][1];
  const i = Math.max(1, Math.min(sorted.length - 1, sorted.findIndex((p) => p[0] >= kwh) === -1 ? sorted.length - 1 : sorted.findIndex((p) => p[0] >= kwh)));
  const [[k0, v0], [k1, v1]] = [sorted[i - 1], sorted[i]];
  // Långt utanför nivåerna hålls priset vid den yttersta.
  const x = 1 / Math.max(sorted[0][0] / 2, Math.min(sorted.at(-1)![0] * 2, kwh));
  return v0 + ((v1 - v0) * (x - 1 / k0)) / (1 / k1 - 1 / k0);
}

export interface Summary { months: number; cheapest: number; median: number | null; count: number; discount: boolean }

/** Lägsta och median per bindningstid för en viss förbrukning. */
export function summaryAt(levels: Level[], area: Area, kwh: number): Summary[] {
  return SUMMARY_TERMS.flatMap((months) => {
    const found = levels.filter((l) => l[0] === area && l[1] === months);
    if (!found.length) return [];
    const nearest = [...found].sort((a, b) => Math.abs(a[2] - kwh) - Math.abs(b[2] - kwh))[0];
    const medians = found.filter((l) => l[4] !== null).map((l): [number, number] => [l[2], l[4]!]);
    return [{
      months,
      cheapest: between(found.map((l): [number, number] => [l[2], l[3]]), kwh),
      median: medians.length ? between(medians, kwh) : null,
      count: nearest[5],
      discount: nearest[6],
    }];
  });
}

export interface Own {
  /** Antal månader med förbrukning respektive Tibber-faktura bakom siffrorna. */
  usageMonths: number; priceMonths: number;
  annualKwh: number | null;
  /** Brytpunkten: det man betalat för elhandeln per kWh, alla avgifter inräknade. */
  ore: number | null;
  /** Fasta avgiften till elhandeln per år, inkl. moms. */
  yearFee: number;
  period: string;
}

/** Senaste tolv månaderna räknat bakåt från den sist registrerade. */
export function ownFrom(months: Row[]): Own {
  const index = (m: Row) => m.year * 12 + m.month - 1;
  const used = months.filter((m) => m.kwh > 0);
  const last = used.length ? Math.max(...used.map(index)) : 0;
  const window = used.filter((m) => index(m) > last - 12);
  const priced = window.filter((m) => m.hasTibber && m.tibberKwh! > 0);
  const days = sum(window, (m) => new Date(m.year, m.month, 0).getDate());
  const total = sum(window, (m) => m.kwh);
  const name = (i: number) => `${MONTHS[i % 12]} ${Math.floor(i / 12)}`;
  return {
    usageMonths: window.length,
    priceMonths: priced.length,
    // Saknas månader räknas dygnssnittet upp till ett år.
    annualKwh: window.length ? Math.round(window.length === 12 ? total : (total / days) * 365) : null,
    ore: priced.length ? (sum(priced, (m) => m.tibberCost) / sum(priced, (m) => m.tibberKwh!)) * 100 : null,
    yearFee: priced.length ? (sum(priced, (m) => m.supplierFee) / priced.length) * 12 : 0,
    period: window.length ? `${name(Math.min(...window.map(index)))}–${name(last)}` : '',
  };
}

export interface GridChoice {
  include: boolean; source: 'invoice' | 'tariff' | 'manual';
  town: string; owner: string; fuse: string;
  fixed: number | null; transfer: number | null; extra: number; tax: number | null;
}
/** term 0 = alla bindningstider, annars antal månader. */
export interface Profile { area: Area; term: number; annualKwh: number | null; grid: GridChoice }

export const DEFAULT_PROFILE: Profile = {
  area: 'SE3', term: 0, annualKwh: null,
  grid: { include: false, source: 'invoice', town: 'Härryda', owner: 'Härryda Energi AB', fuse: '16A', fixed: null, transfer: null, extra: 0, tax: null },
};

export function parseProfile(raw: unknown): Profile | null {
  const p = raw as Profile | null;
  const g = p?.grid;
  const amount = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
  const text = (v: unknown) => typeof v === 'string' && v.length <= 100;
  const ok = p && g && AREAS.includes(p.area) && [0, ...SUMMARY_TERMS].includes(p.term as 0)
    && (p.annualKwh === null || (Number.isInteger(p.annualKwh) && p.annualKwh > 0 && p.annualKwh <= 1_000_000))
    && typeof g.include === 'boolean' && ['invoice', 'tariff', 'manual'].includes(g.source)
    && text(g.town) && text(g.owner) && text(g.fuse)
    && amount(g.fixed) && amount(g.transfer) && amount(g.tax) && g.extra !== null && amount(g.extra);
  if (!ok) return null;
  const { include, source, town, owner, fuse, fixed, transfer, extra, tax } = g;
  return { area: p.area, term: p.term, annualKwh: p.annualKwh, grid: { include, source, town, owner, fuse, fixed, transfer, extra, tax } };
}

/** Kontrollerar en dag ur en säkerhetskopia. */
export function checkDay(raw: unknown): PriceDay | null {
  const d = raw as Partial<PriceDay> | null;
  if (typeof d?.day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d.day) || typeof d.stamp !== 'string') return null;
  if (!Array.isArray(d.levels) || !Array.isArray(d.offers)) return null;
  const levelsOk = d.levels.every((l) => Array.isArray(l) && AREAS.includes(l[0]) && positive(l[1]) && positive(l[2]) && positive(l[3]) && (l[4] === null || positive(l[4])));
  const offersOk = d.offers.every((o) => o && typeof o.name === 'string' && typeof o.origin === 'string' && positive(o.months) && positive(o.ore) && typeof o.fee === 'number' && o.fee >= 0);
  if (!levelsOk || !offersOk) return null;
  const offers = d.offers.map((o) => ({ ...o, link: https(o.link), source: https(o.source), campaign: o.campaign === true }));
  return { day: d.day, stamp: d.stamp, levels: d.levels, offers };
}

const HEADER = ['Loggdatum', 'Uppdatering', 'Slag', 'Elområde', 'Bindning mån', 'kWh/år', 'Leverantör', 'Öre/kWh', 'Kr/mån'];

/** Hela prisloggen för kalkylprogram. */
export function historyCsv(days: PriceDay[]) {
  const cell = (v: unknown) => {
    let s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? '');
    if (typeof v === 'string' && /^\s*[=+\-@]/.test(s)) s = `'${s}`;
    return /[;"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = days.flatMap((d) => [
    ...d.levels.flatMap(([area, months, kwh, cheapest, median]) => [
      [d.day, d.stamp, 'Lägsta', area, months, kwh, '', cheapest, ''],
      ...(median === null ? [] : [[d.day, d.stamp, 'Median', area, months, kwh, '', median, '']]),
    ]),
    ...d.offers.map((o) => [d.day, d.stamp, 'Avtal', NAMED_AREA, o.months, 2000, o.name, o.ore, o.fee]),
  ].map((row) => row.map(cell).join(';')));
  return [HEADER.join(';'), ...lines].join('\r\n') + '\r\n';
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [[]];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') { value += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !value) quoted = true;
    else if (c === ';') { rows.at(-1)!.push(value); value = ''; }
    else if (c === '\n') { rows.at(-1)!.push(value); value = ''; rows.push([]); }
    else if (c !== '\r') value += c;
  }
  rows.at(-1)!.push(value);
  return rows.filter((r) => r.some((v) => v.trim()));
}

const ELPRIS = ['Loggdatum', 'Uppdatering', 'Elområde', 'kWh/år', 'Bindning år', 'Leverantör / produkt', 'Öre/kWh', 'Kr/år', 'Ursprung', 'Avtalslänk', 'Ursprungskälla'];

/**
 * Läser ”Hela prisloggen” från gamla Elpris. Den hade bara topplistan per leverantör, så lägsta pris
 * går att räkna fram men inte någon median för hela marknaden.
 */
export function parseElprisCsv(text: string): { days: PriceDay[] } | { error: string } {
  const [header, ...rows] = csvRows(text.replace(/^\uFEFF/, ''));
  if (!header || ELPRIS.some((name, i) => header[i] !== name)) {
    return { error: 'Filen är inte prisloggen från gamla Elpris (knappen ”Hela prisloggen”).' };
  }
  const unquoted = (s = '') => (/^'\s*[=+\-@]/.test(s) ? s.slice(1) : s);
  interface Item { area: Area; kwh: number; months: number; name: string; ore: number; origin: string; link: string; source: string }
  const days = new Map<string, { stamp: string; items: Item[] }>();
  for (const [index, row] of rows.entries()) {
    const [day, stamp, area, kwh, term, name, price, , origin, link, source] = row;
    // Rader för misslyckade hämtningar har bara datum och feltext.
    if (!area) continue;
    const item: Item = {
      area: area as Area, kwh: Number(kwh), months: Number(term) * 12, name: unquoted(name),
      ore: Number(price?.replace(',', '.')), origin: origin ?? '', link: https(link), source: https(source),
    };
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !AREAS.includes(item.area) || !positive(item.kwh) || !positive(item.months) || !positive(item.ore) || !item.name) {
      return { error: `Rad ${index + 2} går inte att läsa.` };
    }
    if (!days.has(day)) days.set(day, { stamp: unquoted(stamp), items: [] });
    days.get(day)!.items.push(item);
  }
  if (!days.size) return { error: 'Filen innehåller inga priser.' };

  return {
    days: [...days].map(([day, { stamp, items }]) => {
      const groups = new Map<string, Item[]>();
      for (const i of items) {
        const key = `${i.area}|${i.months}|${i.kwh}`;
        groups.set(key, [...(groups.get(key) ?? []), i]);
      }
      const levels: Level[] = [...groups.values()].map((g) => [g[0].area, g[0].months, g[0].kwh, Math.min(...g.map((i) => i.ore)), null, g.length, false]);
      const contracts = new Map<string, Item[]>();
      for (const i of items.filter((i) => i.area === NAMED_AREA)) {
        const key = `${i.name}|${i.months}`;
        contracts.set(key, [...(contracts.get(key) ?? []), i]);
      }
      const offers = [...contracts.values()].map((c): Named => {
        // Avgiften syns i skillnaden mellan två förbrukningsnivåer.
        const [a, b] = c.sort((x, y) => x.kwh - y.kwh);
        const fee = b ? Math.max(0, (a.ore - b.ore) / (1200 * (1 / a.kwh - 1 / b.kwh))) : 0;
        return {
          name: a.name, months: a.months, fee: Math.round(fee * 10) / 10,
          ore: Math.round((a.ore + fee * 1200 * (1 / 2000 - 1 / a.kwh)) * 10) / 10,
          link: a.link, origin: a.origin, source: a.source, campaign: false,
        };
      });
      return { day, stamp, levels, offers };
    }),
  };
}
