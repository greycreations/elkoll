// Hämtar erbjudanden en gång om dagen och nätbolagens tariffer.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { DATA_URL, PAGE_URL, parseData, parsePage, type Catalog, type Named } from '../shared/market.ts';
import { parseTariff, SOURCES } from '../shared/tariffs.ts';
import type { Db } from './db.ts';

const read = (name: string) => JSON.parse(readFileSync(new URL(`./market/${name}`, import.meta.url), 'utf8'));
export const catalog = read('suppliers.json') as Catalog;
export const towns = read('towns.json') as Record<string, Record<string, string>>;

/** Datum och klockslag i svensk tid, oberoende av hur containern är inställd. */
export function swedish(date = new Date()) {
  const [day, time] = date.toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }).split(' ');
  return { day, time };
}

async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(25_000) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} svarade ${response.status}.`);
  const body = Buffer.from(await response.arrayBuffer());
  return (body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body).toString('utf8');
}

export function createCollector(db: Db, get: (url: string) => Promise<string> = download) {
  let running: Promise<void> | null = null;

  async function collectPrices() {
    const { day } = swedish();
    if (db.hasPrices(day)) return;
    try {
      const { stamp, levels } = parseData(await get(DATA_URL));
      // Namnen är ett tillägg. Slutar sidan gå att läsa sparas dagens priser ändå.
      let offers: Named[] = [];
      let warning: string | undefined;
      try {
        offers = parsePage(await get(PAGE_URL), catalog);
      } catch (error) {
        warning = `Leverantörsnamnen kunde inte hämtas. ${(error as Error).message}`;
        console.warn(warning);
      }
      db.savePrices({ day, stamp, levels, offers, warning });
      console.log(day, stamp, levels.length, 'prisnivåer,', offers.length, 'namngivna avtal');
    } catch (error) {
      db.saveFailure(day, (error as Error).message);
      throw error;
    }
  }
  /** Samtidiga anrop delar på samma hämtning. */
  const collect = () => (running ??= collectPrices().finally(() => { running = null; }));

  async function tariffs() {
    const { day } = swedish();
    for (const [owner, url] of Object.entries(SOURCES)) {
      const all = db.getTariffs();
      if (all[owner]?.date === day) continue;
      try {
        all[owner] = { ...parseTariff(owner, await get(url), day), date: day, url };
      } catch (error) {
        console.warn('Kunde inte uppdatera nätpris', owner, (error as Error).message);
        all[owner] = { ...all[owner], error: true, url };
      }
      db.saveTariffs(all);
    }
  }

  /** Ny hämtning efter kl. 18.30, eller direkt om en hel dag saknas. */
  function due(now = new Date()) {
    const { day, time } = swedish(now);
    const latest = db.latestPriceDay();
    const yesterday = swedish(new Date(now.getTime() - 86_400_000)).day;
    return latest !== day && (!latest || time >= '18:30' || latest < yesterday);
  }

  function start() {
    const prices = async () => {
      let wait = 60_000;
      try {
        if (due()) await collect();
      } catch (error) {
        console.warn('Prisinsamlingen misslyckades, nytt försök om 30 minuter:', (error as Error).message);
        wait = 30 * 60_000;
      }
      setTimeout(prices, wait).unref();
    };
    const grid = async () => {
      await tariffs().catch((error) => console.warn(error));
      setTimeout(grid, 3_600_000).unref();
    };
    void prices();
    void grid();
  }

  return { collect, tariffs, due, start };
}
export type Collector = ReturnType<typeof createCollector>;
