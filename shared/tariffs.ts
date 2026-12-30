// Säkringstariffer från nätbolagens webbsidor. Alla belopp inkl. moms.
import { decode } from './market.ts';

export const SOURCES: Record<string, string> = {
  'Härryda Energi AB': 'https://harrydaenergi.se/elnat/elnatspriser/',
  'Vattenfall Eldistribution AB': 'https://www.vattenfalleldistribution.se/abonnemang-och-avgifter/avtal-och-avgifter/elnatsavgifter/sakringsabonnemang-16-63a/',
  'Lerum Nät AB': 'https://www.lerumenergi.se/Elnat/Elnatsavgifter',
  'Mölndal Energi Nät AB': 'https://www.molndalenergi.se/privat/elnat/avgifter-ersattningar',
};
export const FUSES = ['16A', '20A', '25A', '35A', '50A', '63A'];
export interface Tariff { fixed: Record<string, number>; rate: number; valid: string }

const plain = (s: string) => decode(s.replace(/<[^>]*>/g, ' ')).split(/\s+/).filter(Boolean).join(' ');
const number = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
function need(text: string, pattern: RegExp) {
  const found = text.match(pattern);
  if (!found) throw new Error('Nätbolagets sida har ändrats.');
  return found;
}

export function parseTariff(owner: string, page: string, today: string): Tariff {
  const year = today.slice(0, 4);
  const text = plain(page);
  let fixed: Record<string, number> = {};
  let rate: number;
  let valid: string;
  if (owner.startsWith('Vattenfall')) {
    const part = text.split(`Prislista Enkeltariff ${year}`)[1]?.split('Prislista')[0] ?? '';
    for (const [, a, p] of part.matchAll(/(\d+) A ([\d ]+) kr\/år/g)) fixed[`${a}A`] = number(p);
    rate = number(need(part, /Övrig tid ([\d,]+) öre\/kWh/)[1]);
    valid = year;
  } else if (owner.startsWith('Mölndal')) {
    const m = need(text, /från (\d{4}-\d\d-\d\d) och är inklusive moms.{0,150}lgh 16 A 16 A 20 A 25 A 35 A Fast avgift kr\/år ([\d ]+) Överföring öre\/kWh ([\d, ]+) Energiskatt/);
    valid = m[1];
    const amounts = m[2].match(/\d{1,2} \d{3}/g) ?? [];
    const rates = m[3].split(' ').filter(Boolean);
    if (new Set(rates).size !== 1 || rates.length !== 5 || amounts.length !== 5) throw new Error('Nätbolagets tabell har ändrats.');
    fixed = Object.fromEntries(['16A lgh', ...FUSES.slice(0, 4)].map((f, i) => [f, number(amounts[i]!)]));
    rate = number(rates[0]);
  } else {
    const lerum = owner.startsWith('Lerum');
    rate = number(need(text, /([\d,]+) öre\/kWh inkl\. moms/)[1]);
    let html = page;
    if (lerum) {
      valid = year;
      html = decode(page);
      const start = html.indexOf(`>Elnätsavgifter ${year}`);
      if (start < 0) throw new Error('Årets prislista saknas.');
      html = html.slice(start);
    } else {
      valid = need(text, /Nedan gäller från och med (\d{4}-\d\d-\d\d)/)[1];
    }
    for (const [, row] of html.split('</table>')[0].matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gs)) {
      const cells = [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((c) => plain(c[1]));
      if (cells.length !== 3) continue;
      const key = lerum ? `${cells[0]}A` : cells[0];
      if (![...FUSES, '16A lgh'].includes(key)) continue;
      if (!(Math.abs(number(cells[1]) * 1.25 - number(cells[2])) <= 1)) throw new Error('Momsen stämmer inte i tabellen.');
      fixed[key] = number(cells[2]);
    }
  }
  if (!FUSES.slice(0, 4).every((f) => f in fixed) || !(rate > 0 && rate < 200) || !Object.values(fixed).every((v) => v > 100 && v < 100000)) {
    throw new Error('Ogiltiga nätpriser.');
  }
  if (valid.length === 10 && valid > today) throw new Error('Prislistan gäller först senare.');
  return { fixed, rate, valid };
}
