import { useEffect, useState } from 'react';
import { parseNumber, type Row } from '../../shared/calc.ts';
import type { GridChoice } from '../../shared/market.ts';
import { FUSES } from '../../shared/tariffs.ts';
import { api, type GridData } from './api.ts';
import { dec, kr, num } from './format.ts';
import type { Market } from './useMarket.ts';

/** Energiskatt exkl. moms i öre/kWh. Norra Sverige har nedsatt skatt. */
const TAX: Record<number, number> = { 2026: 36, 2027: 36.2 };
const NORTH_REDUCTION = 9.6;
export interface Net { fixed: number; transfer: number; extra: number; tax: number; total: number }

function Amount({ label, value, onSave }: { label: string; value: number | null; onSave: (v: number | null) => void }) {
  const shown = value === null ? '' : String(value).replace('.', ',');
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  return (
    <label>{label}
      <input inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => {
        const n = parseNumber(draft);
        if (n === null || (Number.isFinite(n) && n >= 0)) onSave(n);
        else setDraft(shown);
      }} />
    </label>
  );
}

export function useGrid(market: Market, months: Row[]) {
  const [data, setData] = useState<GridData | null>(null);
  useEffect(() => { api.grid().then(setData, () => setData(null)); }, []);
  const choice = market.profile!.grid;
  const invoice = months.filter((m) => m.gridYearFee !== null && m.transferOre !== null && m.taxOre !== null).at(-1);

  let fixed = choice.fixed;
  let transfer = choice.transfer;
  let tax = choice.tax;
  if (choice.source === 'invoice') {
    fixed = invoice?.gridYearFee ?? null;
    transfer = invoice?.transferOre ?? null;
    tax = invoice?.taxOre ?? null;
  } else if (choice.source === 'tariff' && data) {
    const rate = data.tariffs[choice.owner];
    fixed = rate?.fixed?.[choice.fuse] ?? null;
    transfer = fixed === null ? null : rate!.rate!;
    const base = TAX[data.year];
    tax ??= base ? Math.round((base - (data.north.includes(choice.town) ? NORTH_REDUCTION : 0)) * 125) / 100 : null;
  }
  const net: Net | null = fixed === null || transfer === null || tax === null ? null : {
    fixed,
    transfer: (transfer * market.kwh) / 100,
    extra: choice.source === 'invoice' ? 0 : choice.extra,
    tax: (tax * market.kwh) / 100,
    total: 0,
  };
  if (net) net.total = net.fixed + net.transfer + net.extra + net.tax;
  return { data, choice, invoice, fixed, transfer, tax, net };
}

export function Grid({ market, grid }: { market: Market; grid: ReturnType<typeof useGrid> }) {
  const { data, choice, invoice, fixed, transfer, tax, net } = grid;
  const save = (change: Partial<GridChoice>) => market.saveProfile({ ...market.profile!, grid: { ...choice, ...change } });
  const owners = data?.towns[choice.town] ?? {};
  const rate = data?.tariffs[choice.owner];
  const areaHint = owners[choice.owner] && owners[choice.owner] !== market.profile!.area;

  const { ownYear, own, kwh } = market;
  const fee = own.ore === null ? 0 : own.yearFee;
  const total = ownYear === null || !net ? null : ownYear + net.total;
  const parts = total === null ? [] : ([
    ['Elhandel', (ownYear! - fee) / 1.25], ['Fast avgift elhandel', fee / 1.25], ['Nätabonnemang', net!.fixed / 1.25],
    ['Elöverföring', net!.transfer / 1.25], ['Övriga nätavgifter', net!.extra / 1.25], ['Energiskatt', net!.tax / 1.25], ['Moms', total / 5],
  ] as [string, number][]).filter(([, v]) => v !== 0);

  return (
    <section className="card">
      <div className="head">
        <h2>Elnät och skatt</h2>
        <label className="inline"><input type="checkbox" checked={choice.include} onChange={(e) => save({ include: e.target.checked })} />Räkna med i årskostnaden</label>
      </div>
      <div className="fields">
        <label>Hämta avgifterna från
          <select value={choice.source} onChange={(e) => save({
            source: e.target.value as GridChoice['source'], tax: null,
            // Börja med säkringen på fakturan, så att prislistan går att jämföra med den.
            fuse: e.target.value === 'tariff' && invoice?.fuse ? `${invoice.fuse}A` : choice.fuse,
          })}>
            <option value="invoice">Min senaste faktura</option>
            <option value="tariff">Nätbolagets prislista</option>
            <option value="manual">Egna avgifter</option>
          </select>
        </label>
        {choice.source === 'tariff' && data && (
          <>
            <label>Kommun
              <select value={choice.town} onChange={(e) => save({ town: e.target.value, owner: Object.keys(data.towns[e.target.value])[0], tax: null })}>
                {Object.keys(data.towns).sort((a, b) => a.localeCompare(b, 'sv')).map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label>Nätägare
              <select value={choice.owner} onChange={(e) => save({ owner: e.target.value })}>
                {Object.keys(owners).map((o) => <option key={o}>{o}</option>)}
              </select>
            </label>
            <label>Huvudsäkring
              <select value={choice.fuse} onChange={(e) => save({ fuse: e.target.value })}>
                {[...FUSES, '16A lgh'].map((f) => <option key={f}>{f}</option>)}
              </select>
            </label>
            <Amount label="Övrigt inkl. effekt, kr/år" value={choice.extra} onSave={(v) => save({ extra: v ?? 0 })} />
          </>
        )}
        {choice.source === 'manual' && (
          <>
            <Amount label="Abonnemang, kr/år" value={choice.fixed} onSave={(v) => save({ fixed: v })} />
            <Amount label="Överföring, öre/kWh" value={choice.transfer} onSave={(v) => save({ transfer: v })} />
            <Amount label="Övrigt inkl. effekt, kr/år" value={choice.extra} onSave={(v) => save({ extra: v ?? 0 })} />
            <Amount label="Energiskatt, öre/kWh" value={choice.tax} onSave={(v) => save({ tax: v })} />
          </>
        )}
      </div>
      <p className="small muted">
        {net ? `Abonnemang ${num(fixed!)} kr/år, överföring ${dec(transfer!)} öre/kWh, energiskatt ${dec(tax!)} öre/kWh. Alla belopp inkl. moms.`
          : choice.source === 'invoice' ? 'Ingen Härryda-faktura finns inlagd.' : choice.source === 'tariff' ? 'Inget automatiskt pris för valet. Välj Egna avgifter.' : 'Fyll i alla avgifter.'}
        {choice.source === 'invoice' && invoice && ` Från fakturan för ${invoice.month}/${invoice.year}.`}
        {choice.source === 'tariff' && rate?.valid && <> Gäller från {rate.valid}. <a href={rate.url} target="_blank" rel="noopener noreferrer">Prislista ↗</a></>}
        {choice.source === 'tariff' && rate?.error && ' Senaste hämtningen misslyckades, sparat pris visas.'}
        {choice.source === 'tariff' && areaHint && ` Nätägaren finns i ${owners[choice.owner]}. Kontrollera valt elområde.`}
      </p>
      {total !== null && (
        <>
          <h3>Din årskostnad: {kr(total)} <span className="muted small">cirka {kr(total / 12)} i månaden, {num(kwh)} kWh</span></h3>
          <dl>{parts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{kr(value)} · {num((value / total) * 100)} %</dd></div>)}</dl>
          <p className="small muted">Delarna visas utan moms, och momsen är en egen post.</p>
        </>
      )}
    </section>
  );
}
