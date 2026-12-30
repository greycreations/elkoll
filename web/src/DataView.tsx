import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { derive, FIELDS, MONTHS, readMonth, VAT, type Row } from '../../shared/calc.ts';
import { api } from './api.ts';
import { dec, num } from './format.ts';
import { InvoiceImport, type Values } from './InvoiceImport.tsx';

type Key = (typeof FIELDS)[number];
type Form = Record<Key, string>;

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
const emptyForm = () => Object.fromEntries(FIELDS.map((k) => [k, ''])) as Form;
const order = (m: { year: number; month: number }) => m.year * 12 + m.month;

/** Avgifter som sällan ändras, och startavläsningen, hämtas från månaden före. */
function carried(months: Row[], before: number): Partial<Form> {
  const last = months.filter((m) => order(m) < before).at(-1);
  if (!last) return {};
  const keys = ['monthlyFee', 'fuse', 'gridYearFee', 'transferOre', 'taxOre'] as const;
  const result: Partial<Form> = Object.fromEntries(keys.map((k) => [k, text(last[k])]));
  if (order(last) === before - 1) {
    result.startDate = last.endDate ?? '';
    result.startReading = text(last.endReading);
  }
  return result;
}

/** Ny månad: nästa i ordningen. */
function blank(months: Row[]): Form {
  const last = months.at(-1);
  const today = new Date();
  const year = last ? (last.month === 12 ? last.year + 1 : last.year) : today.getFullYear();
  const month = last ? (last.month % 12) + 1 : today.getMonth() + 1;
  return { ...emptyForm(), ...carried(months, order({ year, month })), year: String(year), month: String(month), contract: last?.contract ?? 'kvart' };
}

/** Befintlig månad. Tomma fält i en ofullständig månad fylls i från månaden före. */
function toForm(months: Row[], m: Row): Form {
  const form = Object.fromEntries(FIELDS.map((k) => [k, text(m[k])])) as Form;
  form.startDate = m.startDate ?? '';
  form.endDate = m.endDate ?? '';
  for (const [key, value] of Object.entries(carried(months, order(m))) as [Key, string][]) {
    if (!form[key]) form[key] = value;
  }
  return form;
}

interface Props { months: Row[]; selected: Row[]; reload: () => Promise<void>; onSaved: (year: number) => void }

export function DataView({ months, selected, reload, onSaved }: Props) {
  const [draft, setDraft] = useState<Form | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [message, setMessage] = useState({ text: '', bad: false });
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState({ text: '', bad: false });
  const form = draft ?? blank(months);
  const live = derive(readMonth(form));

  const reset = () => { setDraft(null); setEditing(null); };
  const run = async (action: () => Promise<string>, report = setMessage) => {
    setBusy(true);
    try {
      const done = await action();
      await reload();
      report({ text: done, bad: false });
    } catch (e) {
      report({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const saved = await api.saveMonth(editing, form);
      reset();
      onSaved(saved.year);
      return `${MONTHS[saved.month - 1]} ${saved.year} sparad.`;
    });
  };
  const remove = (m: Row) => run(async () => {
    await api.removeMonth(m.id);
    setConfirm(null);
    if (editing === m.id) reset();
    return `${MONTHS[m.month - 1]} ${m.year} borttagen.`;
  });
  const readFile = (send: (text: string) => Promise<{ added: number; updated: number; skipped: number; settings?: boolean; priceDays?: number }>) =>
    (e: ChangeEvent<HTMLInputElement>) => {
      const input = e.target;
      const file = input.files?.[0];
      if (!file) return;
      void run(async () => {
        const r = await send(await file.text());
        reset();
        return `Import klar: ${r.added} nya, ${r.updated} uppdaterade, ${r.skipped} fanns redan och hoppades över.${r.settings ? ' Inställningarna återställdes.' : ''}${r.priceDays ? ` ${r.priceDays} dagars prishistorik lästes in.` : ''}`;
      }, setBackup).finally(() => { input.value = ''; });
    };

  const bind = (key: Key) => ({ value: form[key], onChange: (e: { target: { value: string } }) => setDraft({ ...form, [key]: e.target.value }) });
  const input = (key: Key, label: string) => <input inputMode="decimal" aria-label={label} {...bind(key)} />;
  const line = (label: string, key: Key, result: ReactNode = null) => (
    <div className="line" key={key}>
      <span>{label}</span>
      {input(key, label)}
      <span className="result">{result}</span>
    </div>
  );
  const reading = (label: string, date: Key, value: Key) => (
    <div className="line">
      <span>{label}</span>
      <input type="date" aria-label={`${label}, datum`} {...bind(date)} />
      {input(value, `${label}, mätarställning i kWh`)}
    </div>
  );
  const amount = (ok: boolean, v: number) => (ok && Number.isFinite(v) ? `${dec(v)} kr` : '');
  const check = (total: number | null, calc: number, ok: boolean) => {
    if (!ok || !Number.isFinite(calc)) return '';
    if (total === null || !Number.isFinite(total)) return <span className="muted">Beräknat {dec(calc)} kr</span>;
    const diff = total - calc;
    return Math.abs(diff) < 1
      ? <span className="good">Stämmer med posterna</span>
      : <span className="bad">Posterna ger {dec(calc)} kr ({diff > 0 ? '+' : '−'}{dec(Math.abs(diff))})</span>;
  };
  const perKwh = (v: number | null) => (live.tibberKwh && v !== null && Number.isFinite(v) ? `${dec((v / live.tibberKwh) * 100)} öre/kWh` : '');
  const gridReady = live.hasGrid && live.gridKwh >= 0;

  const imported = async (year: number, id: number) => {
    // Ett öppet formulär för samma månad skulle annars kunna spara tillbaka de gamla värdena.
    if (editing === id) reset();
    await reload();
    onSaved(year);
  };
  const editImported = (values: Values, id: number | null) => {
    setDraft(Object.fromEntries(FIELDS.map((k) => [k, k === 'contract' || k === 'startDate' || k === 'endDate' ? String(values[k] ?? '') : text(values[k])])) as Form);
    setEditing(id);
    setMessage({ text: 'Värdena från fakturan är ifyllda. Kontrollera och spara.', bad: false });
    document.getElementById('month-form')?.scrollIntoView();
  };

  return (
    <div className="stack">
      <InvoiceImport months={months} onSaved={imported} onEdit={editImported} />

      <section className="card">
        <div className="head">
          <div>
            <h2>Säkerhetskopia</h2>
            <p className="muted small">Filen innehåller alla månader, dina inställningar och prishistoriken. Spara den någon annanstans än på servern.</p>
          </div>
          <div className="actions">
            <a className="button primary" href="/api/backup" download>Ladda ner säkerhetskopia</a>
            <label className="button">Läs in säkerhetskopia<input className="hidden" type="file" accept=".json,application/json" disabled={busy} onChange={readFile((text) => api.restore(text, overwrite))} /></label>
          </div>
        </div>
        <div className="actions">
          <label className="inline"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />Skriv över befintliga månader vid inläsning</label>
          <span className="push muted small">För kalkylprogram:</span>
          <label className="button">Importera CSV<input className="hidden" type="file" accept=".csv,text/csv" disabled={busy} onChange={readFile((text) => api.importCsv(text, overwrite))} /></label>
          <a className="button" href="/api/export.csv">Exportera CSV</a>
        </div>
        <p role="status" className={backup.bad ? 'bad' : 'good'}>{backup.text}</p>
      </section>

      <form id="month-form" className="stack" onSubmit={save}>
        <section className="card">
          <h2>{editing === null ? 'Lägg till månad' : 'Redigera månad'}</h2>
          <div className="fields">
            <label>År<input inputMode="numeric" {...bind('year')} /></label>
            <label>Månad (förbrukning)
              <select {...bind('month')}>{MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}</select>
            </label>
            <label>Elavtal
              <select {...bind('contract')}>
                <option value="kvart">Kvartspris (rörligt)</option>
                <option value="fast">Fast pris</option>
              </select>
            </label>
            {form.contract === 'fast' && <label>Kvartsprisets snitt (öre/kWh){input('spotOre', 'Kvartsprisets snitt, öre per kWh')}</label>}
          </div>
        </section>

        <div className="pairs">
          <section className="card">
            <h2>Tibber</h2>
            <p className="muted small">Belopp exkl. moms, som på fakturan. Appen lägger på {Math.round((VAT - 1) * 100)} %.</p>
            {line('Förbrukning, kWh', 'tibberKwh')}
            {line('Spotpris, kr', 'spot', perKwh(live.spot))}
            {line('Grid Rewards, kr (dras av)', 'rewards', live.rewards ? `−${dec(live.rewards)} kr` : '')}
            {line('Fasta påslag, kr', 'markupKr', perKwh(live.markupKr))}
            {line('Rörliga kostnader, kr', 'variableKr', perKwh(live.variableKr))}
            {line('Månadsavgift, kr', 'monthlyFee')}
            {line('Fakturans summa, kr', 'tibberTotal', check(live.tibberTotal, live.tibberCalc, live.hasTibber))}
          </section>

          <section className="card">
            <h2>Härryda Energi</h2>
            <p className="muted small">Belopp inkl. moms. Kan fyllas i senare om fakturan inte har kommit.</p>
            {line('Säkring, A', 'fuse')}
            {line('Fast avgift, kr/år', 'gridYearFee', live.gridYearFee ? `${dec(live.fixedMonth)} kr/mån` : '')}
            {line('Elöverföring, öre/kWh', 'transferOre', amount(gridReady, live.transfer))}
            {line('Energiskatt, öre/kWh', 'taxOre', amount(gridReady, live.tax))}
            {reading('Avläsning start', 'startDate', 'startReading')}
            {reading('Avläsning slut', 'endDate', 'endReading')}
            <p className="small muted right">{gridReady ? `Förbrukning ${num(live.gridKwh)} kWh` : 'Förbrukningen räknas ut från avläsningarna'}</p>
            {line('Fakturans summa, kr', 'gridTotal', check(live.gridTotal, live.gridCalc, gridReady))}
          </section>
        </div>

        <section className="card">
          <h2>Bilen</h2>
          <div className="fields">
            <label>Varav bilen, kWh{input('carKwh', 'Varav bilen, kWh')}</label>
            <label>Bilens kostnad, kr (tomt = beräknas){input('carCost', 'Bilens kostnad, kr')}</label>
          </div>
          <p role="status" className={message.bad ? 'bad' : 'good'}>{message.text}</p>
          <div className="actions">
            <button className="primary" disabled={busy}>Spara månaden</button>
            <button type="button" onClick={() => { reset(); setMessage({ text: '', bad: false }); }}>Rensa</button>
          </div>
        </section>
      </form>

      <section className="card">
        <h2>Registrerade månader</h2>
        <div className="scroll">
          <table className="data">
            <thead>
              <tr>
                <th colSpan={2} />
                <th colSpan={7} className="group">Tibber (exkl. moms)</th>
                <th colSpan={6} className="group">Härryda (inkl. moms)</th>
                <th colSpan={4} className="group">Totalt</th>
              </tr>
              <tr>{['År', 'Månad', 'kWh', 'Spot', 'Rewards', 'Påslag', 'Rörliga', 'Avgift', 'Faktura', 'kWh', 'Mätare', 'Fast', 'Överföring', 'Skatt', 'Faktura', 'Summa', 'Bil, kWh', 'Bil, kr', 'Åtgärd']
                .map((h, i) => <th key={i} scope="col" className={i === 2 || i === 9 || i === 15 ? 'sep' : undefined}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {[...selected].reverse().map((m) => {
                const name = `${MONTHS[m.month - 1]} ${m.year}`;
                const t = (v: number | null) => (m.hasTibber && v !== null ? dec(v) : '–');
                const g = (v: number | null) => (m.hasGrid && v !== null ? dec(v) : '–');
                return (
                  <tr key={m.id} className={confirm === m.id ? 'deleting' : editing === m.id ? 'editing' : ''}>
                    <td>{m.year}</td>
                    <td>{MONTHS[m.month - 1]}{m.contract === 'fast' && <span className="tag">Fast</span>}</td>
                    <td className="sep">{t(m.tibberKwh)}</td><td>{t(m.spot)}</td><td>{m.hasTibber && m.rewards ? `−${dec(m.rewards)}` : '–'}</td>
                    <td>{t(m.markup)}</td><td>{t(m.variable)}</td><td>{t(m.monthlyFee)}</td><td>{t(m.tibberCost)}</td>
                    <td className="sep">{m.hasGrid ? num(m.gridKwh) : '–'}</td><td>{m.hasGrid ? num(m.endReading!) : '–'}</td>
                    <td>{g(m.fixedMonth)}</td><td>{g(m.transfer)}</td><td>{g(m.tax)}</td><td>{g(m.gridCost)}</td>
                    <td className="sep"><strong>{dec(m.total)}</strong>{!m.complete && <span className="tag">Ofullständig</span>}</td>
                    <td>{m.carUsed ? num(m.carUsed) : '–'}</td><td>{m.carUsed || m.carCost ? dec(m.carTotal) : '–'}</td>
                    <td className="actions">
                      {confirm === m.id ? (
                        <>
                          <button onClick={() => setConfirm(null)}>Avbryt</button>
                          <button className="bad" disabled={busy} onClick={() => void remove(m)}>Ja, ta bort</button>
                        </>
                      ) : (
                        <>
                          <button aria-label={`Redigera ${name}`} onClick={() => { setDraft(toForm(months, m)); setEditing(m.id); setMessage({ text: '', bad: false }); document.getElementById('month-form')?.scrollIntoView(); }}>Redigera</button>
                          <button className="bad" aria-label={`Ta bort ${name}`} onClick={() => setConfirm(m.id)}>Ta bort</button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
