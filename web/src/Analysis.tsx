import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { MONTHS, previousPeriod, ratio, sum, summarize, type Row } from '../../shared/calc.ts';
import type { Filter } from './App.tsx';
import { COLORS, kr, num } from './format.ts';
import { barTopLabel, StackLabels } from './labels.tsx';

const PARTS = [
  { key: 'energyCost', label: 'Förbrukad el', color: COLORS.energy, ink: '#fff' },
  { key: 'gridVariable', label: 'Elnät rörligt', color: COLORS.gridVariable, ink: '#17201c' },
  { key: 'supplierFee', label: 'Elhandel fast', color: COLORS.supplierFee, ink: '#17201c' },
  { key: 'gridFee', label: 'Elnät fast', color: COLORS.gridFee, ink: '#17201c' },
] as const;

/** Rullar sidledes på smala skärmar och börjar vid den senaste stapeln med data. */
function Wide({ filled, children }: { filled: boolean[]; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const end = (filled.lastIndexOf(true) + 1) / filled.length;
  useEffect(() => {
    const el = ref.current!;
    el.scrollLeft = Math.max(0, el.scrollWidth * end - el.clientWidth);
  }, [end]);
  return <div className="scroll" ref={ref}><div className="wide">{children}</div></div>;
}

interface Props { months: Row[]; selected: Row[]; filter: Filter; setFilter: (f: Partial<Filter>) => void }

export function Analysis({ months, selected, filter, setFilter }: Props) {
  const [hidden, setHidden] = useState<string[]>([]);
  const [cut, setCut] = useState(10);
  const { year, month } = filter;
  const years = [...new Set(months.map((m) => m.year))];
  const currentYear = year || years.at(-1)!;

  // Staplarnas indelning: år för år (vald månad eller alla år), annars månader i valt år.
  const buckets = (month || !year
    ? years.map((y) => ({ name: String(y), rows: months.filter((m) => m.year === y && (!month || m.month === month)), pick: { year: y } }))
    : MONTHS.map((name, i) => ({ name, rows: months.filter((m) => m.year === year && m.month === i + 1), pick: { month: i + 1 } }))
  ).map((b) => ({
    name: b.name, pick: b.pick,
    ...Object.fromEntries(PARTS.map((p) => [p.key, sum(b.rows, (m) => m[p.key])])),
    car: sum(b.rows, (m) => m.carUsed),
    house: sum(b.rows, (m) => m.kwh - m.carUsed),
  }));

  const values = buckets as unknown as Record<(typeof PARTS)[number]['key'] | 'car' | 'house', number>[];
  const costStacks = buckets.map((b, i) => ({
    name: b.name,
    segments: PARTS.filter((p) => !hidden.includes(p.key)).map((p) => ({ value: values[i][p.key], color: p.color, ink: p.ink, label: true })),
  }));
  const carStacks = buckets.map((b) => ({
    name: b.name,
    segments: [
      { value: b.car, color: COLORS.car, ink: '#fff', label: true },
      { value: b.house, color: COLORS.neutral, ink: '#17201c', label: false },
    ],
  }));

  const now = summarize(selected);
  const prevRows = year ? previousPeriod(months, selected) : null;
  const before = prevRows && summarize(prevRows);
  const delta = (key: 'cost' | 'kwh' | 'orePerKwh' | 'fixedShare') => {
    if (!year) return { text: 'Välj ett år för att jämföra', tone: 'muted' };
    if (!before || !before[key]) return { text: `Ingen jämförbar data för ${year - 1}`, tone: 'muted' };
    const d = (now[key] / before[key] - 1) * 100;
    return { text: `${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1).replace('.', ',')} % mot samma period ${year - 1}`, tone: d > 0 ? 'bad' : 'good' };
  };
  const kpis = [
    { label: 'Total kostnad', value: kr(now.cost), ...delta('cost') },
    { label: 'Förbrukning', value: `${num(now.kwh)} kWh`, ...delta('kwh') },
    { label: 'Snittpris, allt inräknat', value: now.incomplete < selected.length ? `${num(now.orePerKwh)} öre/kWh` : '–', ...delta('orePerKwh') },
    { label: 'Andel fasta avgifter', value: now.incomplete < selected.length ? `${num(now.fixedShare)} %` : '–', ...delta('fixedShare') },
  ];

  const yearly = MONTHS.map((name, i) => {
    const cur = months.find((m) => m.year === currentYear && m.month === i + 1);
    const prev = months.find((m) => m.year === currentYear - 1 && m.month === i + 1);
    return {
      name, cur: cur?.kwh, prev: prev?.kwh,
      all: cur?.complete && cur.kwh ? (cur.total / cur.kwh) * 100 : undefined,
      energy: cur?.hasTibber && cur.kwh ? (cur.energyCost / cur.kwh) * 100 : undefined,
    };
  });

  const extreme = (score: (m: Row) => number, text: (m: Row) => string, rows = selected) => {
    const best = rows.length ? rows.reduce((a, b) => (score(b) > score(a) ? b : a)) : null;
    return best ? `${MONTHS[best.month - 1]} ${best.year} · ${text(best)}` : 'Ingen data';
  };
  const energyOre = (m: Row) => ratio(m.energyCost, m.kwh) * 100;
  const facts = [
    ['Dyraste månaden', extreme((m) => m.total, (m) => kr(m.total))],
    ['Högst förbrukning', extreme((m) => m.kwh, (m) => `${num(m.kwh)} kWh`)],
    ['Lägsta elpris (bara elhandel)', extreme((m) => -energyOre(m), (m) => `${num(energyOre(m))} öre/kWh`, selected.filter((m) => m.hasTibber && m.kwh))],
    ['Snittkostnad per månad', selected.length ? kr(now.cost / selected.length) : 'Ingen data'],
  ];
  const carStats = [
    ['Laddat', `${num(now.carKwh)} kWh`],
    ['Kostnad', kr(now.carCost)],
    ['Andel av förbrukningen', `${num(ratio(now.carKwh, now.kwh) * 100)} %`],
    ['Snittpris för laddningen', `${num(ratio(now.carCost, now.carKwh) * 100)} öre/kWh`],
  ];

  // Med två år bredvid varandra får texten bara plats stående.
  const bothYears = yearly.some((m) => m.prev) && yearly.some((m) => m.cur);

  // Husets och bilens del. Kronorna gäller förbrukningen, utan fasta avgifter, precis som bilens beräknade kostnad.
  const usageCost = sum(selected, (m) => m.energyCost + m.gridVariable);
  const shares = [
    { title: 'Förbrukning', house: Math.max(0, now.kwh - now.carKwh), car: now.carKwh, unit: 'kWh' },
    { title: 'Kostnad', house: Math.max(0, usageCost - now.carCost), car: now.carCost, unit: 'kr' },
  ];

  // Recharts ger index för den stapel man klickar på.
  const drill = (_: unknown, index: number) => setFilter(buckets[index].pick);
  const axis = { tickLine: false, axisLine: false, fontSize: 12 } as const;
  const tip = (unit: string) => (v: unknown) => `${num(Number(v))} ${unit}`;

  return (
    <div className="stack">
      {now.incomplete > 0 && (
        <p className="muted">{now.incomplete} {now.incomplete === 1 ? 'månad' : 'månader'} i urvalet saknar en faktura. Snittpris och andel fasta avgifter räknas bara på kompletta månader.</p>
      )}
      <div className="kpis">
        {kpis.map((k) => (
          <div className="card" key={k.label}>
            <div className="muted">{k.label}</div>
            <div className="big">{k.value}</div>
            <div className={`small ${k.tone}`}>{k.text}</div>
          </div>
        ))}
      </div>

      <section className="card">
        <div className="head">
          <div>
            <h2>{month ? `${MONTHS[month - 1]}, år för år` : year ? `Kostnad per månad ${year}` : 'Kostnad per år'}</h2>
            <div className="muted small">Kronor inkl. moms, med månadens summa ovanför stapeln. Klicka på en stapel för att filtrera.</div>
          </div>
          <div className="chips">
            {PARTS.map((p) => (
              <button key={p.key} className="legend" aria-pressed={!hidden.includes(p.key)}
                onClick={() => setHidden((h) => (h.includes(p.key) ? h.filter((k) => k !== p.key) : [...h, p.key]))}>
                <span className="swatch" style={{ background: p.color }} />{p.label}
              </button>
            ))}
          </div>
        </div>
        <Wide filled={buckets.map((b) => b.car + b.house > 0)}>
        <ResponsiveContainer width="100%" height={400}>
          <BarChart data={buckets} margin={{ top: 28, right: 14 }}>
            <CartesianGrid vertical={false} stroke="#e6e8e4" />
            <XAxis dataKey="name" {...axis} />
            <YAxis {...axis} width={56} tickFormatter={num} />
            <Tooltip formatter={tip('kr')} cursor={{ fill: 'rgba(23,32,28,0.06)' }} />
            {PARTS.map((p) => (
              <Bar key={p.key} dataKey={p.key} name={p.label} stackId="cost" fill={p.color} hide={hidden.includes(p.key)}
                stroke="#fff" strokeWidth={1} maxBarSize={46} onClick={drill} cursor="pointer" isAnimationActive={false} />
            ))}
            <StackLabels stacks={costStacks} unit="kr" maxBarSize={46} />
          </BarChart>
        </ResponsiveContainer>
        </Wide>
      </section>

      <section className="card split">
        <div>
          <h2>Bilen</h2>
          <dl>{carStats.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
        <div>
          <div className="keys"><span><i style={{ background: COLORS.car }} />Bilen, kWh</span><span><i style={{ background: COLORS.neutral }} />Huset i övrigt, kWh</span></div>
          <Wide filled={buckets.map((b) => b.car + b.house > 0)}>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={buckets} margin={{ top: 28, right: 14 }}>
              <CartesianGrid vertical={false} stroke="#e6e8e4" />
              <XAxis dataKey="name" {...axis} />
              <YAxis {...axis} width={48} tickFormatter={num} />
              <Tooltip formatter={tip('kWh')} cursor={{ fill: 'rgba(23,32,28,0.06)' }} />
              <Bar dataKey="car" name="Bilen" stackId="kwh" fill={COLORS.car} maxBarSize={40} isAnimationActive={false} />
              <Bar dataKey="house" name="Huset i övrigt" stackId="kwh" fill={COLORS.neutral} maxBarSize={40} isAnimationActive={false} />
              <StackLabels stacks={carStacks} unit="kWh" maxBarSize={40} />
            </BarChart>
          </ResponsiveContainer>
          </Wide>
        </div>
      </section>

      <section className="card">
        <h2>Huset och bilen</h2>
        <div className="donuts">
          {shares.map((s) => {
            const total = s.house + s.car;
            const slices = [
              { name: 'Huset', value: s.house, fill: COLORS.neutral },
              { name: 'Bilen', value: s.car, fill: COLORS.car },
            ];
            return (
              <div key={s.title}>
                <h3>{s.title}</h3>
                {total > 0 ? (
                  <div className="donut">
                    <ResponsiveContainer width="100%" height={200}>
                      <PieChart>
                        <Pie data={slices} dataKey="value" nameKey="name" innerRadius={62} outerRadius={96}
                          startAngle={90} endAngle={-270} stroke="#fff" strokeWidth={2} isAnimationActive={false} />
                        <Tooltip formatter={tip(s.unit)} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="donut-total"><strong>{num(total)}</strong>{s.unit}</div>
                  </div>
                ) : <p className="muted">Ingen data</p>}
                <dl>
                  {slices.map((p) => (
                    <div key={p.name}>
                      <dt><span className="swatch" style={{ background: p.fill }} /> {p.name}</dt>
                      <dd>{num(p.value)} {s.unit} · {num(ratio(p.value, total) * 100)} %</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
        </div>
        <p className="muted small">Kostnaden är det förbrukningen kostat: elen och de rörliga nätavgifterna. Fasta avgifter räknas inte med.</p>
      </section>

      <section className="card">
          <h2>Förbrukning, kWh</h2>
          <div className="keys"><span><i style={{ background: COLORS.neutral }} />{currentYear - 1}</span><span><i style={{ background: COLORS.energy }} />{currentYear}</span></div>
          <Wide filled={yearly.map((m) => Boolean(m.cur || m.prev))}>
          <ResponsiveContainer width="100%" height={320}>
            <BarChart data={yearly} barGap={2} margin={{ top: bothYears ? 64 : 24 }}>
              <CartesianGrid vertical={false} stroke="#e6e8e4" />
              <XAxis dataKey="name" {...axis} />
              <YAxis {...axis} width={48} tickFormatter={num} />
              <Tooltip formatter={tip('kWh')} cursor={{ fill: 'rgba(23,32,28,0.06)' }} />
              <Bar dataKey="prev" name={String(currentYear - 1)} fill={COLORS.neutral} label={barTopLabel('kWh', bothYears)} isAnimationActive={false} />
              <Bar dataKey="cur" name={String(currentYear)} fill={COLORS.energy} label={barTopLabel('kWh', bothYears)} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
          </Wide>
      </section>

      <section className="card">
          <h2>Vad kostar en kWh {currentYear}? (öre)</h2>
          <div className="keys"><span><i style={{ background: COLORS.car }} />Allt inräknat</span><span><i style={{ background: COLORS.energy }} />Bara elhandel</span></div>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={yearly}>
              <CartesianGrid vertical={false} stroke="#e6e8e4" />
              <XAxis dataKey="name" {...axis} />
              <YAxis {...axis} width={40} tickFormatter={num} />
              <Tooltip formatter={tip('öre/kWh')} />
              <Line dataKey="all" name="Allt inräknat" stroke={COLORS.car} strokeWidth={2} isAnimationActive={false} />
              <Line dataKey="energy" name="Bara elhandel" stroke={COLORS.energy} strokeWidth={2} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
      </section>

      <div className="pairs">
        <section className="card">
          <h2>Värt att notera</h2>
          <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </section>

        <section className="card">
          <h2>Tänk om jag förbrukar mindre?</h2>
          <label>Minskning av förbrukningen: <strong>{cut} %</strong>
            <input type="range" min={0} max={40} step={5} value={cut} onChange={(e) => setCut(Number(e.target.value))} />
          </label>
          <div className="big">{kr((sum(selected, (m) => m.energyCost + m.gridVariable) * cut) / 100)}</div>
          <p className="muted">Uppskattad besparing för valt urval. Fasta avgifter påverkas inte.</p>
        </section>
      </div>
    </div>
  );
}
