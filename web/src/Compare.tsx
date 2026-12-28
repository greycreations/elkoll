import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { breakEvenOre, compare, MONTHS, parseNumber, ratio, sum, type Row, type Settings } from '../../shared/calc.ts';
import { api } from './api.ts';
import { COLORS, kr, num } from './format.ts';

const FIELDS: [keyof Settings, string][] = [
  ['fixedOre', 'Fast pris (öre/kWh)'], ['fixedFee', 'Månadsavgift fast avtal (kr)'], ['spotFee', 'Kvartsavgift vid fast avtal (kr)'],
];
const who = (diff: number) => (Math.round(diff) === 0 ? 'Lika' : `${diff > 0 ? 'Kvartspris' : 'Fast'} ${kr(Math.abs(diff))} billigare`);

interface Props { selected: Row[]; settings: Settings; onSettings: (s: Settings) => void }

export function Compare({ selected, settings, onSettings }: Props) {
  const [draft, setDraft] = useState(() => Object.fromEntries(FIELDS.map(([k]) => [k, String(settings[k]).replace('.', ',')])) as Record<keyof Settings, string>);
  const [error, setError] = useState('');

  // Räkna direkt medan man skriver, spara när fältet lämnas.
  const parsed = Object.fromEntries(FIELDS.map(([k]) => {
    const n = parseNumber(draft[k]);
    return [k, n !== null && Number.isFinite(n) && n >= 0 ? n : settings[k]];
  })) as unknown as Settings;
  const save = () => api.saveSettings(parsed).then((s) => { onSettings(s); setError(''); }, (e: Error) => setError(e.message));

  // Jämförelsen kräver Tibber-fakturan.
  const priced = selected.filter((m) => m.hasTibber);
  const rows = priced.map((m) => ({ m, ...compare(m, parsed) }));
  const spot = sum(rows, (r) => r.spot);
  const fixed = sum(rows, (r) => r.fixed);
  const kpis = [
    ['Skillnad för urvalet', who(fixed - spot), `Kvartspris billigare ${rows.filter((r) => r.diff > 0).length} av ${rows.length} månader`],
    ['Med kvartspris', kr(spot), 'Elhandel och månadsavgift'],
    [`Med fast pris ${String(parsed.fixedOre).replace('.', ',')} öre`, kr(fixed), 'Elhandel och månadsavgift'],
    ['Brytpunkt', `${num(breakEvenOre(priced, parsed))} öre/kWh`, 'Fast pris under detta hade varit billigare'],
  ];
  const chart = rows.map((r) => ({ name: `${MONTHS[r.m.month - 1]} ${String(r.m.year).slice(2)}`, diff: r.diff }));

  return (
    <div className="stack">
      <section className="card fields">
        {FIELDS.map(([key, label]) => (
          <label key={key}>{label}
            <input inputMode="decimal" value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} onBlur={() => void save()} />
          </label>
        ))}
        <p className="muted small">Priser inkl. moms. Elnätet kostar lika mycket med båda avtalen och räknas därför inte med. Kvartspriset är det du betalat enligt Tibber, inklusive Grid Rewards. Månader med fast avtal jämförs mot det kvartsprissnitt du angett. Månader utan Tibber-faktura räknas inte med.</p>
        {error && <p className="bad" role="alert">{error}</p>}
      </section>
      <div className="kpis">
        {kpis.map(([label, value, sub]) => (
          <div className="card" key={label}>
            <div className="muted">{label}</div>
            <div className="big">{value}</div>
            <div className="small muted">{sub}</div>
          </div>
        ))}
      </div>
      <section className="card">
        <h2>Skillnad månad för månad, kr</h2>
        <div className="keys"><span><i style={{ background: COLORS.energy }} />Uppåt: kvartspris billigare</span><span><i style={{ background: COLORS.gridVariable }} />Nedåt: fast pris billigare</span></div>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={chart}>
            <CartesianGrid vertical={false} stroke="#e6e8e4" />
            <XAxis dataKey="name" tickLine={false} axisLine={false} fontSize={12} />
            <YAxis tickLine={false} axisLine={false} fontSize={12} width={56} tickFormatter={num} domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]} />
            <Tooltip formatter={(v) => [who(Number(v)), 'Skillnad']} cursor={{ fill: 'rgba(23,32,28,0.06)' }} />
            <ReferenceLine y={0} stroke="#8b928d" />
            <Bar dataKey="diff" maxBarSize={40} isAnimationActive={false}>
              {chart.map((c) => <Cell key={c.name} fill={c.diff >= 0 ? COLORS.energy : COLORS.gridVariable} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </section>
      <section className="card scroll">
        <table>
          <thead><tr>{['Period', 'kWh', 'Kvartspris, öre/kWh', 'Med kvartspris', 'Med fast pris', 'Skillnad'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {[...rows].reverse().map((r) => (
              <tr key={r.m.id}>
                <td>{MONTHS[r.m.month - 1]} {r.m.year}</td><td>{num(r.m.kwh)}</td><td>{num(ratio(r.spotEnergy, r.m.kwh) * 100)}</td>
                <td>{kr(r.spot)}</td><td>{kr(r.fixed)}</td>
                <td><strong className={r.diff >= 0 ? 'spot' : 'fixed'}>{who(r.diff)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
