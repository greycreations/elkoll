import { useCallback, useEffect, useState } from 'react';
import type { Row } from '../../shared/calc.ts';
import { NAMED_AREA, oreAt, ownFrom, summaryAt, type Named, type PriceDay, type Profile } from '../../shared/market.ts';
import { api } from './api.ts';

const DEFAULT_KWH = 5000;
export interface Offer extends Named { price: number; year: number; saving: number | null }

/** Profil, prislogg och jämförelsen mot brytpunkten. Delas mellan Analys och Elavtal. */
export function useMarket(months: Row[]) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [data, setData] = useState<{ days: PriceDay[]; error: string | null } | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      const [p, m] = await Promise.all([api.profile(), api.market()]);
      setProfile(p);
      setData(m);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(), 300_000);
    return () => clearInterval(timer);
  }, [reload]);

  const saveProfile = (next: Profile) => {
    setProfile(next);
    api.saveProfile(next).then(() => setError(''), (e: Error) => setError(e.message));
  };

  const own = ownFrom(months);
  const kwh = profile?.annualKwh ?? own.annualKwh ?? DEFAULT_KWH;
  const ownYear = own.ore === null ? null : (own.ore * kwh) / 100;
  const latest = data?.days[0] ?? null;
  const offersIn = (day: PriceDay): Offer[] => day.offers
    .filter((o) => !profile?.term || o.months === profile.term)
    .map((o) => {
      const price = oreAt(o, kwh);
      const year = (price * kwh) / 100;
      return { ...o, price, year, saving: ownYear === null ? null : ownYear - year };
    })
    .sort((a, b) => a.price - b.price);
  const offers = latest && profile?.area === NAMED_AREA ? offersIn(latest) : [];
  const summary = latest && profile ? summaryAt(latest.levels, profile.area, kwh).filter((s) => !profile.term || s.months === profile.term) : [];

  return { profile, saveProfile, data, error, reload, own, kwh, ownYear, latest, offers, summary };
}
export type Market = ReturnType<typeof useMarket>;
