import { useEffect, useRef, useState, type DragEvent } from 'react';
import { FIELDS, MONTHS, parseNumber, validateMonth, type Row } from '../../shared/calc.ts';
import { parseInvoice, SUPPLIERS, type Invoice, type InvoiceKey } from '../../shared/invoice.ts';
import { api } from './api.ts';

const LABELS: Record<InvoiceKey, string> = {
  tibberKwh: 'Förbrukning, kWh', spot: 'Spotpris, kr', rewards: 'Grid Rewards, kr', markupKr: 'Fasta påslag, kr',
  variableKr: 'Rörliga kostnader, kr', monthlyFee: 'Månadsavgift, kr', tibberTotal: 'Fakturans summa, kr',
  fuse: 'Säkring, A', gridYearFee: 'Fast avgift, kr/år', transferOre: 'Elöverföring, öre/kWh', taxOre: 'Energiskatt, öre/kWh',
  startDate: 'Avläsning start, datum', startReading: 'Avläsning start, kWh', endDate: 'Avläsning slut, datum',
  endReading: 'Avläsning slut, kWh', gridTotal: 'Fakturans summa, kr',
};

export type Values = Record<(typeof FIELDS)[number], unknown>;
interface Item { id: number; file: string; invoice: Invoice; year: string; month: string }

const show = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('sv-SE') : String(v));

interface Props {
  months: Row[];
  onSaved: (year: number, id: number) => Promise<void>;
  onEdit: (values: Values, id: number | null) => void;
}

export function InvoiceImport({ months, onSaved, onEdit }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState('');
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const nextId = useRef(0);

  // En fil som släpps bredvid rutan ska inte öppnas i stället för appen.
  useEffect(() => {
    const block = (e: Event) => e.preventDefault();
    addEventListener('dragover', block);
    addEventListener('drop', block);
    return () => { removeEventListener('dragover', block); removeEventListener('drop', block); };
  }, []);

  const read = async (files: File[]) => {
    setBusy(true);
    setDone('');
    setErrors([]);
    const failed: string[] = [];
    for (const file of files) {
      try {
        const { pdfLines } = await import('./pdf.ts');
        const invoice = parseInvoice(await pdfLines(file));
        if (!invoice) {
          failed.push(`${file.name}: känns inte igen som en faktura från Tibber eller Härryda Energi.`);
          continue;
        }
        const item = { id: nextId.current++, file: file.name, invoice, year: String(invoice.period?.year ?? ''), month: String(invoice.period?.month ?? '') };
        // En ny fil för samma leverantör och period ersätter den förra.
        setItems((list) => [...list.filter((i) => !(i.invoice.supplier === invoice.supplier && item.month && i.month === item.month && i.year === item.year)), item]);
      } catch {
        failed.push(`${file.name}: kunde inte läsas. Är det en PDF som du laddat ner från leverantören?`);
      }
    }
    setErrors(failed);
    setBusy(false);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!busy) void read([...e.dataTransfer.files]);
  };

  // Fakturor för samma månad sparas tillsammans. Utan period väljer man månad för varje fil.
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = item.year && item.month ? `${item.year}-${item.month}` : `?${item.id}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  const cards = [...groups].map(([key, group]) => {
    const { year, month } = group[0]!;
    const existing = months.find((m) => m.year === Number(year) && m.month === Number(month));
    const values = Object.fromEntries(FIELDS.map((k) => [k, existing?.[k] ?? ''])) as Values;
    values.year = year;
    values.month = month;
    values.contract = existing?.contract ?? 'kvart';
    let replaces = false;
    for (const { invoice } of group) {
      if (invoice.contract) values.contract = invoice.contract;
      for (const [k, v] of Object.entries(invoice.fields) as [InvoiceKey, number | string][]) {
        const before = existing?.[k] ?? null;
        if (before !== null && before !== v) replaces = true;
        values[k] = v;
      }
    }
    const check = year && month ? validateMonth(values) : { error: 'Välj år och månad.' };
    const title = year && month ? `${MONTHS[parseNumber(month)! - 1]} ${year}` : 'Okänd period';
    return { key, group, year, month, existing, values, replaces, check, title };
  });
  type Card = (typeof cards)[number];
  // Månader som skulle skriva över sparade värden får bekräftas en i taget.
  const ready = cards.filter((c) => !c.replaces && !('error' in c.check));

  const save = async (list: Card[]) => {
    setBusy(true);
    setErrors([]);
    setDone('');
    const saved: string[] = [];
    const failed: string[] = [];
    for (const card of list) {
      try {
        const month = await api.saveMonth(card.existing?.id ?? null, card.values);
        setItems((items) => items.filter((i) => !card.group.includes(i)));
        await onSaved(month.year, month.id);
        saved.push(card.title);
      } catch (e) {
        failed.push(`${card.title}: ${(e as Error).message}`);
      }
    }
    setErrors(failed);
    if (saved.length) setDone(`${saved.join(', ')} sparad.`);
    setBusy(false);
  };

  return (
    <section className={over ? 'card drop over' : 'card drop'} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={drop}>
      <div className="head">
        <div>
          <h2>Importera fakturor</h2>
          <p className="muted small">Dra hit PDF-fakturor från Tibber och Härryda Energi. De läses i webbläsaren och inget sparas förrän du har kontrollerat värdena.</p>
        </div>
        <label className="button">{busy ? 'Läser …' : 'Välj PDF-filer'}
          <input className="hidden" type="file" accept=".pdf,application/pdf" multiple disabled={busy}
            onChange={(e) => { const input = e.target; void read([...(input.files ?? [])]).finally(() => { input.value = ''; }); }} />
        </label>
      </div>
      {errors.map((text) => <p key={text} className="bad" role="alert">{text}</p>)}
      {done && <p className="good" role="status">{done}</p>}

      {ready.length > 1 && (
        <div className="actions invoice">
          <button type="button" className="primary" disabled={busy} onClick={() => void save(ready)}>Spara alla ({ready.length} månader)</button>
          {ready.length < cards.length && <span className="muted small">Övriga sparar du var för sig.</span>}
        </div>
      )}

      {cards.map((card) => {
        const { key, group, year, month, existing, values, replaces, check, title } = card;
        const forget = () => setItems((list) => list.filter((i) => !group.includes(i)));
        const change = (change: Partial<Item>) => setItems((list) => list.map((i) => (group.includes(i) ? { ...i, ...change } : i)));

        return (
          <article key={key} className="invoice">
            <h3>{title} <span className="tag">{existing ? 'Finns redan, kompletteras' : 'Ny månad'}</span></h3>
            {group.some((i) => !i.invoice.period) && (
              <div className="fields">
                <p className="bad">Perioden kunde inte läsas. Välj månaden som elen förbrukades.</p>
                <label>År<input inputMode="numeric" value={year} onChange={(e) => change({ year: e.target.value })} /></label>
                <label>Månad
                  <select value={month} onChange={(e) => change({ month: e.target.value })}>
                    <option value="">Välj</option>
                    {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
                  </select>
                </label>
              </div>
            )}
            <div className="pairs">
              {group.map(({ id, file, invoice }) => (
                <div key={id}>
                  <h4>{SUPPLIERS[invoice.supplier]} <span className="muted small">{file}</span></h4>
                  {invoice.warnings.map((w) => <p key={w} className="bad small">{w}</p>)}
                  <dl>
                    {(Object.entries(invoice.fields) as [InvoiceKey, number | string][]).map(([k, v]) => {
                      const before = existing?.[k] ?? null;
                      return (
                        <div key={k}>
                          <dt>{LABELS[k]}</dt>
                          <dd>{before !== null && before !== v && <span className="bad small">sparat {show(before)} → </span>}{show(v)}</dd>
                        </div>
                      );
                    })}
                  </dl>
                </div>
              ))}
            </div>
            {'error' in check && <p className="bad">{check.error}</p>}
            <div className="actions">
              <button type="button" className="primary" disabled={busy || 'error' in check} onClick={() => void save([card])}>
                {replaces ? `Spara och ersätt i ${title}` : `Spara ${title}`}
              </button>
              <button type="button" disabled={!year || !month} onClick={() => { onEdit(values, existing?.id ?? null); forget(); }}>Ändra i formuläret</button>
              <button type="button" onClick={forget}>Släng</button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
