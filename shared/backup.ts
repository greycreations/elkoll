// Säkerhetskopian: månader, inställningar och prishistoriken i en JSON-fil.
import { parseSettings, validateMonth, type Month, type MonthInput, type Settings } from './calc.ts';
import { checkDay, parseProfile, type PriceDay, type Profile } from './market.ts';

export function toBackup(months: Month[], settings: Settings, profile: Profile, prices: PriceDay[]) {
  return { app: 'elkoll', version: 2, months: months.map(({ id: _, ...m }) => m), settings, profile, prices };
}

/** Version 1 saknar Elavtal. Sådana filer går fortfarande att läsa in. */

export function parseBackup(data: unknown):
  { months: MonthInput[]; settings: Settings; profile: Profile | null; prices: PriceDay[] } | { error: string } {
  const file = (data ?? {}) as { app?: unknown; version?: unknown; months?: unknown; settings?: unknown; profile?: unknown; prices?: unknown };
  if (file.app !== 'elkoll' || (file.version !== 1 && file.version !== 2) || !Array.isArray(file.months)) {
    return { error: 'Filen är inte en säkerhetskopia från Elkoll.' };
  }
  const settings = parseSettings(file.settings);
  if (!settings) return { error: 'Jämförelsepriserna i filen är ogiltiga.' };

  const months: MonthInput[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of file.months.entries()) {
    const result = validateMonth(raw ?? {});
    if ('error' in result) return { error: `Månad ${index + 1} i filen: ${result.error}` };
    const id = `${result.value.year}-${result.value.month}`;
    if (seen.has(id)) return { error: `Månad ${index + 1} i filen finns två gånger.` };
    seen.add(id);
    months.push(result.value);
  }
  let profile: Profile | null = null;
  const prices: PriceDay[] = [];
  if (file.version === 2) {
    profile = parseProfile(file.profile);
    if (!profile || !Array.isArray(file.prices)) return { error: 'Elavtalsdelen i filen är ogiltig.' };
    for (const raw of file.prices) {
      const day = checkDay(raw);
      if (!day) return { error: 'Prishistoriken i filen är ogiltig.' };
      prices.push(day);
    }
  }
  return { months, settings, profile, prices };
}
