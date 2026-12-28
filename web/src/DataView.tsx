import { useState, type ChangeEvent, type FormEvent } from 'react';
import { MONTHS, total, type Month } from '../../shared/calc.ts';
import { api } from './api.ts';
import { kr, num } from './format.ts';

const FIELDS = [
  ['year', 'År'], ['month', 'Månad (1–12)'], ['kwh', 'Förbrukning (kWh)'], ['energyCost', 'Kostnad förbrukad el (kr)'],
  ['gridVariable', 'Elnät, rörlig avgift + skatt (kr, valfritt)'], ['supplierFee', 'Fast avgift elhandel, t.ex. Tibber (kr)'],
  ['gridFee', 'Fast avgift elnät (kr)'], ['carKwh', 'Varav bilen (kWh)'], ['carCost', 'Bilens kostnad (kr, tomt = beräknas)'],
] as const;
type Form = Record<(typeof FIELDS)[number][0] | 'contract' | 'spotOre', string>;

const text = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
const toForm = (m: Month): Form => ({
  ...(Object.fromEntries(FIELDS.map(([k]) => [k, text(m[k])])) as Form),
  contract: m.contract, spotOre: text(m.spotOre),
});

/** Ny månad: nästa i ordningen, med fasta avgifter och avtal från den senaste. */
function blank(months: Month[]): Form {
  const last = months.at(-1);
  const today = new Date();
  return {
    year: String(last ? (last.month === 12 ? last.year + 1 : last.year) : today.getFullYear()),
    month: String(last ? (last.month % 12) + 1 : today.getMonth() + 1),
    kwh: '', energyCost: '', gridVariable: '', carKwh: '', carCost: '', spotOre: '',
    supplierFee: text(last?.supplierFee ?? null), gridFee: text(last?.gridFee ?? null),
    contract: last?.contract ?? 'kvart',
  };
}

interface Props { months: Month[]; selected: Month[]; reload: () => Promise<void>; onSaved: (year: number) => void }

export function DataView({ months, selected, reload, onSaved }: Props) {
  const [draft, setDraft] = useState<Form | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [message, setMessage] = useState({ text: '', bad: false });
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = draft ?? blank(months);

  const reset = () => { setDraft(null); setEditing(null); };
  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    try {
      const done = await action();
      await reload();
      setMessage({ text: done, bad: false });
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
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
  const remove = (m: Month) => run(async () => {
    await api.removeMonth(m.id);
    setConfirm(null);
    if (editing === m.id) reset();
    return `${MONTHS[m.month - 1]} ${m.year} borttagen.`;
  });
  const importFile = (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    void run(async () => {
      const r = await api.importCsv(await file.text(), overwrite);
      reset();
      return `Import klar: ${r.added} nya, ${r.updated} uppdaterade, ${r.skipped} fanns redan och hoppades över.`;
    }).finally(() => { input.value = ''; });
  };

  return (
    <div className="stack">
      <form className="card" onSubmit={save}>
        <h2>{editing === null ? 'Lägg till månad' : 'Redigera månad'}</h2>
        <div className="grid">
          {FIELDS.map(([key, label]) => (
            <label key={key}>{label}
              <input inputMode="decimal" value={form[key]} onChange={(e) => setDraft({ ...form, [key]: e.target.value })} />
            </label>
          ))}
          <label>Elavtal den månaden
            <select value={form.contract} onChange={(e) => setDraft({ ...form, contract: e.target.value })}>
              <option value="kvart">Kvartspris (rörligt)</option>
              <option value="fast">Fast pris</option>
            </select>
          </label>
          {form.contract === 'fast' && (
            <label>Kvartsprisets snitt (öre/kWh)
              <input inputMode="decimal" value={form.spotOre} onChange={(e) => setDraft({ ...form, spotOre: e.target.value })} />
            </label>
          )}
        </div>
        <p className="muted small">Belopp inkl. moms.</p>
        <p role="status" className={message.bad ? 'bad' : 'good'}>{message.text}</p>
        <div className="actions">
          <button className="primary" disabled={busy}>Spara</button>
          <button type="button" onClick={() => { reset(); setMessage({ text: '', bad: false }); }}>Rensa</button>
        </div>
      </form>

      <section className="card">
        <div className="head">
          <h2>Registrerade månader</h2>
          <div className="actions">
            <label className="inline"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />Skriv över befintliga vid import</label>
            <label className="button">Importera CSV<input className="hidden" type="file" accept=".csv,text/csv" onChange={importFile} /></label>
            <a className="button" href="/api/export.csv">Exportera CSV</a>
          </div>
        </div>
        <div className="scroll">
          <table>
            <thead><tr>{['Period', 'kWh', 'El, kr', 'Nät rörl.', 'Elhandel', 'Nät fast', 'Summa', 'Bil, kWh', 'Bil, kr', 'Åtgärd'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {[...selected].reverse().map((m) => {
                const name = `${MONTHS[m.month - 1]} ${m.year}`;
                return (
                  <tr key={m.id} className={confirm === m.id ? 'deleting' : editing === m.id ? 'editing' : ''}>
                    <td>{name}{m.contract === 'fast' && <span className="tag">Fast</span>}</td>
                    <td>{num(m.kwh)}</td><td>{num(m.energyCost)}</td><td>{num(m.gridVariable)}</td><td>{num(m.supplierFee)}</td><td>{num(m.gridFee)}</td>
                    <td><strong>{kr(total(m))}</strong></td><td>{num(m.carKwh)}</td><td>{num(m.carCost)}</td>
                    <td className="actions">
                      {confirm === m.id ? (
                        <>
                          <button onClick={() => setConfirm(null)}>Avbryt</button>
                          <button className="bad" disabled={busy} onClick={() => void remove(m)}>Ja, ta bort</button>
                        </>
                      ) : (
                        <>
                          <button aria-label={`Redigera ${name}`} onClick={() => { setDraft(toForm(m)); setEditing(m.id); setMessage({ text: '', bad: false }); scrollTo({ top: 0 }); }}>Redigera</button>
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
