import { useState, type ChangeEvent } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { parseNumber, type Row, type Settings } from '../../shared/calc.ts';
import { AREAS, NAMED_AREA, SUMMARY_TERMS, summaryAt, type Profile } from '../../shared/market.ts';
import { api } from './api.ts';
import { COLORS, dec, kr, num } from './format.ts';
import { Grid, useGrid } from './Grid.tsx';
import { OfferAlert } from './OfferAlert.tsx';
import type { Market, Offer } from './useMarket.ts';

const DAY = 86_400_000;
const COLUMNS = [
  ['name', 'Leverantör'], ['origin', 'Ursprung'], ['months', 'Bindning'], ['price', 'Öre/kWh'], ['year', 'Kr/år'], ['saving', 'Du sparar/år'],
] as const;
type Key = (typeof COLUMNS)[number][0];
const when = (stamp: string) => (Number.isNaN(Date.parse(stamp)) || !stamp.includes('T') ? stamp
  : new Date(stamp).toLocaleString('sv-SE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm' }));

interface Props { market: Market; months: Row[]; settings: Settings; onSettings: (s: Settings) => void }

export function Offers(props: Props) {
  const { market } = props;
  if (!market.profile || !market.data) {
    return <div className="card">{market.error ? <span className="bad">{market.error}</span> : 'Hämtar priser…'}</div>;
  }
  return <Content {...props} />;
}

function Content({ market, months, settings, onSettings }: Props) {
  const { own, kwh, ownYear, latest, offers, summary, data, saveProfile } = market;
  const profile = market.profile!;
  const grid = useGrid(market, months);
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: 'price', dir: 1 });
  const [origin, setOrigin] = useState('');
  const [vendor, setVendor] = useState('');
  const [days, setDays] = useState(0);
  const [usage, setUsage] = useState(profile.annualKwh ? String(profile.annualKwh) : '');
  const [status, setStatus] = useState({ text: '', bad: false });
  const [busy, setBusy] = useState(false);

  const save = (change: Partial<Profile>) => saveProfile({ ...profile, ...change });
  const saveUsage = () => {
    const n = parseNumber(usage);
    if (n === null) return save({ annualKwh: null });
    if (Number.isInteger(n) && n > 0 && n <= 1_000_000) return save({ annualKwh: n });
    setUsage(profile.annualKwh ? String(profile.annualKwh) : '');
  };
  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    try {
      setStatus({ text: await action(), bad: false });
    } catch (e) {
      setStatus({ text: (e as Error).message, bad: true });
    } finally {
      await market.reload();
      setBusy(false);
    }
  };
  const importHistory = (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    void run(async () => {
      const r = await api.importHistory(await file.text());
      return `Historiken är inläst: ${r.added} nya dagar, ${r.skipped} fanns redan.`;
    }).finally(() => { input.value = ''; });
  };
  const compareWith = (o: Offer) => api.saveSettings({ ...settings, fixedOre: Math.round(o.price * 10) / 10, fixedFee: 0 }).then((s) => {
    onSettings(s);
    location.hash = 'jamfor';
  }, (e: Error) => setStatus({ text: e.message, bad: true }));

  const vendors = [...new Set(offers.map((o) => o.name))].sort((a, b) => a.localeCompare(b, 'sv'));
  const origins = [...new Set(offers.map((o) => o.origin))].sort((a, b) => a.localeCompare(b, 'sv'));
  const list = offers
    .filter((o) => (!origin || o.origin === origin) && (!vendor || o.name === vendor))
    .sort((a, b) => {
      const [x, y] = [a[sort.key] ?? 0, b[sort.key] ?? 0];
      return sort.dir * (typeof x === 'string' ? x.localeCompare(String(y), 'sv') : x - Number(y));
    });
  const extra = profile.grid.include && grid.net ? grid.net.total : 0;

  // Utveckling: lägsta och median för vald bindningstid, "alla" visar lägsta av alla och ettårsmedianen.
  const points = (data?.days ?? []).map((d) => {
    const all = summaryAt(d.levels, profile.area, kwh);
    const chosen = all.filter((s) => !profile.term || s.months === profile.term);
    if (!chosen.length) return null;
    const middle = (profile.term ? chosen[0] : chosen.find((s) => s.months === 12))?.median ?? null;
    return { time: Date.parse(d.day), day: d.day, cheapest: Math.min(...chosen.map((s) => s.cheapest)), median: middle };
  }).filter((p) => p !== null).reverse();
  const shown = points.filter((p) => !days || points.at(-1)!.time - p.time < days * DAY);
  // Dagar utan hämtning blir avbrott i linjen.
  const series = shown.flatMap((p, i) => (i && p.time - shown[i - 1].time > DAY ? [{ day: '', cheapest: null, median: null }, p] : [p]));
  const best = offers[0]?.price ?? (summary.length ? Math.min(...summary.map((s) => s.cheapest)) : null);
  const axis = { tickLine: false, axisLine: false, fontSize: 12 } as const;

  return (
    <div className="stack">
      <section className="card">
        <div className="fields">
          <label>Elområde
            <select value={profile.area} onChange={(e) => save({ area: e.target.value as Profile['area'] })}>
              {AREAS.map((a) => <option key={a}>{a}</option>)}
            </select>
          </label>
          <label>Bindningstid
            <select value={profile.term} onChange={(e) => save({ term: Number(e.target.value) })}>
              <option value={0}>Alla</option>
              {SUMMARY_TERMS.map((t) => <option key={t} value={t}>{t} månader</option>)}
            </select>
          </label>
          <label>Årsförbrukning, kWh
            <input inputMode="numeric" value={usage} placeholder={own.annualKwh ? `${num(own.annualKwh)} från fakturorna` : '5 000'}
              onChange={(e) => setUsage(e.target.value)} onBlur={saveUsage} />
          </label>
          <button disabled={busy} onClick={() => void run(async () => { await api.refreshMarket(); return 'Priserna för idag är hämtade.'; })}>Hämta dagens priser</button>
        </div>
        <p className="small muted">
          {latest ? `Senast loggat ${latest.day}. Källan uppdaterad ${when(latest.stamp)}.` : 'Inga priser hämtade ännu.'} Nya priser hämtas varje dag efter kl. 18.30.
        </p>
        {data?.error && <p className="bad">Senaste hämtningen misslyckades. {data.error}</p>}
        {latest?.warning && <p className="bad">{latest.warning}</p>}
        <p role="status" className={status.bad ? 'bad' : 'good'}>{status.text}</p>
      </section>

      <OfferAlert market={market} link={false} />

      <div className="kpis">
        {[
          ['Din brytpunkt', own.ore === null ? '–' : `${dec(own.ore)} öre/kWh`, own.ore === null ? 'Kräver Tibber-faktura' : `${own.priceMonths} månader med faktura, ${own.period}`],
          ['Lägsta pris just nu', best === null ? '–' : `${dec(best)} öre/kWh`, `${profile.area}, vid ${num(kwh)} kWh om året`],
          ['Din elhandel per år', ownYear === null ? '–' : kr(ownYear + extra), extra ? 'Inklusive elnät och skatt' : 'Utan elnät och skatt'],
          ['Skillnad mot lägsta', ownYear === null || best === null ? '–' : kr(Math.abs(ownYear - (best * kwh) / 100)), ownYear !== null && best !== null && (best * kwh) / 100 < ownYear ? 'billigare per år' : 'dyrare per år'],
        ].map(([label, value, sub]) => (
          <div className="card" key={label}>
            <div className="muted">{label}</div>
            <div className="big">{value}</div>
            <div className="small muted">{sub}</div>
          </div>
        ))}
      </div>

      <section className="card">
        <div className="head">
          <h2>Billigaste fasta avtalen</h2>
          {offers.length > 0 && (
            <div className="actions">
              <select aria-label="Leverantör" value={vendor} onChange={(e) => setVendor(e.target.value)}>
                <option value="">Alla leverantörer</option>
                {vendors.map((v) => <option key={v}>{v}</option>)}
              </select>
              <select aria-label="Elens ursprung" value={origin} onChange={(e) => setOrigin(e.target.value)}>
                <option value="">Alla ursprung</option>
                {origins.map((o) => <option key={o}>{o}</option>)}
              </select>
            </div>
          )}
        </div>
        {profile.area !== NAMED_AREA ? (
          <p className="muted">Leverantörsnamn finns bara för {NAMED_AREA}. Lägsta pris och median för {profile.area} står i tabellen nedan.</p>
        ) : (
          <>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {COLUMNS.map(([key, title]) => (
                      <th key={key} scope="col" aria-sort={sort.key !== key ? 'none' : sort.dir === 1 ? 'ascending' : 'descending'}>
                        <button className="sort" onClick={() => setSort({ key, dir: sort.key === key ? (-sort.dir as 1 | -1) : 1 })}>
                          {title}{sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                        </button>
                      </th>
                    ))}
                    <th aria-label="Jämför" />
                  </tr>
                </thead>
                <tbody>
                  {list.map((o) => (
                    <tr key={`${o.name}-${o.months}`} className={o.saving !== null && o.saving > 0 ? 'hit' : ''}>
                      <td><a href={o.link} target="_blank" rel="noopener noreferrer">{o.name} ↗</a>{o.campaign && <span className="tag">Kampanj</span>}</td>
                      <td>{o.source ? <a href={o.source} target="_blank" rel="noopener noreferrer">{o.origin}</a> : o.origin}</td>
                      <td>{o.months} mån</td>
                      <td>{dec(o.price)}</td>
                      <td>{kr(o.year + extra)}</td>
                      <td>{o.saving === null ? '–' : kr(o.saving)}</td>
                      <td><button onClick={() => void compareWith(o)}>Jämför månad för månad</button></td>
                    </tr>
                  ))}
                  {!list.length && <tr><td colSpan={7}>Inga avtal för valet.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="small muted">
              De 15 billigaste enligt källans lista för 2 000 kWh, omräknade till din förbrukning. Vid annan förbrukning kan andra avtal vara billigare.
              Grön rad ligger under din brytpunkt. Kontrollera alltid pris och villkor hos elhandlaren.
            </p>
          </>
        )}
        <h3>Hela marknaden i {profile.area}</h3>
        <div className="scroll">
          <table>
            <thead><tr>{['Bindning', 'Lägsta, öre/kWh', 'Median, öre/kWh', 'Antal avtal', 'Du sparar/år med lägsta'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {summary.map((s) => (
                <tr key={s.months} className={own.ore !== null && s.cheapest < own.ore ? 'hit' : ''}>
                  <td>{s.months} mån</td>
                  <td>{dec(s.cheapest)}{s.discount && <span className="tag">Rabatt</span>}</td>
                  <td>{s.median === null ? '–' : dec(s.median)}</td>
                  <td>{s.count}</td>
                  <td>{own.ore === null ? '–' : kr(((own.ore - s.cheapest) * kwh) / 100)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="head">
          <h2>Prisutveckling, öre/kWh</h2>
          <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={0}>Hela historiken</option><option value={30}>30 dagar</option><option value={90}>90 dagar</option><option value={365}>Ett år</option>
          </select>
        </div>
        <div className="keys">
          <span><i style={{ background: COLORS.supplierFee }} />Lägsta</span>
          <span><i style={{ background: COLORS.energy }} />{profile.term ? `Median ${profile.term} mån` : 'Median 12 mån'}</span>
          {own.ore !== null && <span><i style={{ background: '#17201c' }} />Din brytpunkt</span>}
        </div>
        {series.length ? (
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={series} margin={{ top: 12, right: 16 }}>
              <CartesianGrid vertical={false} stroke="#e6e8e4" />
              <XAxis dataKey="day" {...axis} minTickGap={24} />
              <YAxis {...axis} width={48} tickFormatter={num} domain={[
                (min: number) => Math.floor(Math.min(min, own.ore ?? min) - 5),
                (max: number) => Math.ceil(Math.max(max, own.ore ?? max) + 5),
              ]} />
              <Tooltip formatter={(v) => `${dec(Number(v))} öre/kWh`} />
              {own.ore !== null && <ReferenceLine y={own.ore} stroke="#17201c" strokeDasharray="6 4" />}
              <Line dataKey="cheapest" name="Lägsta" stroke={COLORS.supplierFee} strokeWidth={2} isAnimationActive={false} />
              <Line dataKey="median" name="Median" stroke={COLORS.energy} strokeWidth={2} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        ) : <p className="muted">Inga priser för perioden.</p>}
        {shown.length === 1 && <p className="small muted">Linjer visas när det finns priser för två dagar i följd.</p>}
        <div className="actions">
          <a className="button" href="/api/market.csv">Exportera prisloggen</a>
          <label className="button">Läs in historik från gamla Elpris<input className="hidden" type="file" accept=".csv,text/csv" disabled={busy} onChange={importHistory} /></label>
        </div>
        <p className="small muted">Historik från gamla Elpris bygger på dess topplistor och saknar median.</p>
      </section>

      <Grid market={market} grid={grid} />
    </div>
  );
}
