import { useCallback, useEffect, useState } from 'react';
import { derive, MONTHS, type Row, type Settings } from '../../shared/calc.ts';
import { api } from './api.ts';
import { Analysis } from './Analysis.tsx';
import { Compare } from './Compare.tsx';
import { DataView } from './DataView.tsx';
import { OfferAlert } from './OfferAlert.tsx';
import { Offers } from './Offers.tsx';
import { useMarket } from './useMarket.ts';

const VIEWS = { analys: 'Analys', jamfor: 'Fast vs rörligt', avtal: 'Elavtal', data: 'Data' };
type View = keyof typeof VIEWS;
export interface Filter { year: number; month: number }

const viewFromHash = (): View => (location.hash.slice(1) in VIEWS ? (location.hash.slice(1) as View) : 'analys');

export function App() {
  const [view, setView] = useState<View>(viewFromHash);
  const [months, setMonths] = useState<Row[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  // year null = senaste året med data, 0 = alla år
  const [year, setYear] = useState<number | null>(null);
  const [month, setMonth] = useState(0);

  const reload = useCallback(async () => {
    try {
      const [m, s] = await Promise.all([api.months(), api.settings()]);
      setMonths(m.map((row) => derive(row)));
      setSettings(s);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const onHash = () => setView(viewFromHash());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  const market = useMarket(months ?? []);
  const years = [...new Set((months ?? []).map((m) => m.year))];
  const latest = years.at(-1) ?? new Date().getFullYear();
  const filter: Filter = { year: year === null || (year !== 0 && !years.includes(year)) ? latest : year, month };
  const selected = (months ?? []).filter((m) => (!filter.year || m.year === filter.year) && (!filter.month || m.month === filter.month));
  const setFilter = (change: Partial<Filter>) => {
    if (change.year !== undefined) setYear(change.year);
    if (change.month !== undefined) setMonth(change.month);
  };

  return (
    <div className="page">
      <header>
        <h1>Elkoll</h1>
        <nav aria-label="Läge">
          {Object.entries(VIEWS).map(([id, label]) => (
            <a key={id} href={`#${id}`} aria-current={view === id ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
      </header>

      {error && <div className="card error" role="alert">{error} <button onClick={() => void reload()}>Försök igen</button></div>}

      {months && settings && (
        <>
          {months.length > 0 && view !== 'avtal' && (
            <div className="card filters">
              <strong>År</strong>
              <div className="chips">
                {[...years, 0].map((y) => (
                  <button key={y} aria-pressed={filter.year === y} onClick={() => setYear(y)}>{y || 'Alla'}</button>
                ))}
              </div>
              <label className="inline">
                <strong>Månad</strong>
                <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                  <option value={0}>Alla månader</option>
                  {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
                </select>
              </label>
              <span className="muted push">{selected.length} {selected.length === 1 ? 'månad' : 'månader'} i urvalet</span>
            </div>
          )}

          {view === 'data' ? (
            <DataView months={months} selected={selected} reload={async () => { await Promise.all([reload(), market.reload()]); }} onSaved={(y) => { setYear(y); setMonth(0); }} />
          ) : view === 'avtal' ? (
            <Offers market={market} months={months} settings={settings} onSettings={setSettings} />
          ) : months.length === 0 ? (
            <div className="card empty">
              <h2>Inga månader ännu</h2>
              <p>Lägg in din första månad, eller importera historiken från en CSV-fil.</p>
              <a className="button primary" href="#data">Till Data</a>
            </div>
          ) : view === 'analys' ? (
            <div className="stack">
              <OfferAlert market={market} />
              <Analysis months={months} selected={selected} filter={filter} setFilter={setFilter} />
            </div>
          ) : (
            <Compare selected={selected} settings={settings} onSettings={setSettings} />
          )}
        </>
      )}
    </div>
  );
}
