import { dec, kr } from './format.ts';
import type { Market } from './useMarket.ts';

const ore = (v: number) => `${dec(v)} öre/kWh`;

/** Säger till när något erbjudande ligger under det man betalar idag. */
export function OfferAlert({ market, link = true }: { market: Market; link?: boolean }) {
  const { own, offers, summary, kwh, latest, profile } = market;
  if (!latest || !profile) return null;
  if (own.ore === null) {
    return <div className="card muted">Lägg in Tibber-fakturor för att se vilka elavtal som ligger under din brytpunkt.</div>;
  }
  const limit = own.ore;
  const saving = (price: number) => kr(((limit - price) * kwh) / 100);
  const hits = offers.filter((o) => o.price < limit);
  const overall = summary.filter((s) => s.cheapest < limit);
  const found = hits.length > 0 || overall.length > 0;
  const lowest = Math.min(...offers.map((o) => o.price), ...summary.map((s) => s.cheapest));

  return (
    <section className={`card alert ${found ? 'hit' : ''}`}>
      <h2>
        {hits.length > 0 ? `${hits.length} ${hits.length === 1 ? 'erbjudande ligger' : 'erbjudanden ligger'} under din brytpunkt`
          : found ? 'Det finns avtal under din brytpunkt' : 'Inget erbjudande ligger under din brytpunkt'}
      </h2>
      <p>
        Din brytpunkt är <strong>{ore(limit)}</strong> vid {kwh.toLocaleString('sv-SE')} kWh om året.
        {!found && Number.isFinite(lowest) && ` Lägsta pris just nu är ${ore(lowest)}.`}
      </p>
      {hits.length > 0 ? (
        <ul>
          {hits.slice(0, 3).map((o) => (
            <li key={`${o.name}-${o.months}`}><a href={o.link} target="_blank" rel="noopener noreferrer">{o.name}</a>, {o.months} mån: {ore(o.price)}, {saving(o.price)} lägre per år</li>
          ))}
        </ul>
      ) : found && (
        <ul>{overall.map((s) => <li key={s.months}>Lägsta {s.months} mån i {profile.area}: {ore(s.cheapest)}, {saving(s.cheapest)} lägre per år</li>)}</ul>
      )}
      {own.priceMonths < 12 && (
        <p className="small bad">Brytpunkten bygger på {own.priceMonths} av 12 månader. Importera fler Tibber-fakturor för en rättvisande jämförelse.</p>
      )}
      <p className="small muted">
        {link && <><a href="#avtal">Se alla elavtal</a> · </>}
        Priser från <a href="https://www.kollaelpris.se/sv?typ=fixed#resultat" target="_blank" rel="noopener noreferrer">kollaelpris.se</a>
      </p>
    </section>
  );
}
