import express from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseBackup, toBackup } from '../shared/backup.ts';
import { parseSettings, validateMonth } from '../shared/calc.ts';
import { parseCsv, toCsv } from '../shared/csv.ts';
import { historyCsv, parseElprisCsv, parseProfile } from '../shared/market.ts';
import { swedish, towns, type Collector } from './collector.ts';
import type { Db } from './db.ts';

const NORTH = ['Sorsele', 'Berg', 'Vännäs', 'Arvidsjaur', 'Krokom', 'Piteå', 'Åre', 'Boden', 'Haparanda', 'Bjurholm', 'Lycksele', 'Älvsbyn', 'Gällivare', 'Jokkmokk', 'Malå', 'Ragunda', 'Pajala', 'Skellefteå', 'Dorotea', 'Luleå', 'Nordmaling', 'Kiruna', 'Övertorneå', 'Norsjö', 'Vilhelmina', 'Härjedalen', 'Arjeplog', 'Storuman', 'Strömsund', 'Överkalix', 'Östersund', 'Åsele', 'Umeå', 'Robertsfors', 'Kalix', 'Vindeln', 'Bräcke', 'Sollefteå', 'Ånge', 'Örnsköldsvik', 'Ljusdal', 'Malung-Sälen', 'Mora', 'Orsa', 'Älvdalen', 'Torsby'];

export function createApp(db: Db, staticDir?: string, collector?: Collector) {
  const app = express();
  app.disable('x-powered-by');
  // Säkerhetskopian kan bli större än övriga anrop och måste tolkas före den allmänna gränsen.
  app.use('/api/restore', express.json({ limit: '100mb' }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => { res.json({ ok: true }); });
  app.get('/api/months', (_req, res) => { res.json(db.list()); });

  const save = (id: number | null, body: unknown, res: express.Response) => {
    const result = validateMonth((body ?? {}) as Record<string, unknown>);
    if ('error' in result) return void res.status(400).json(result);
    const existing = db.idFor(result.value.year, result.value.month);
    if (existing !== undefined && existing !== id) {
      return void res.status(409).json({ error: 'Den månaden finns redan. Redigera den raden i stället.' });
    }
    if (id === null) return void res.status(201).json({ id: db.create(result.value), ...result.value });
    if (!db.update(id, result.value)) return void res.status(404).json({ error: 'Raden finns inte längre.' });
    res.json({ id, ...result.value });
  };
  app.post('/api/months', (req, res) => save(null, req.body, res));
  app.put('/api/months/:id', (req, res) => save(Number(req.params.id), req.body, res));
  app.delete('/api/months/:id', (req, res) => {
    if (!db.remove(Number(req.params.id))) return void res.status(404).json({ error: 'Raden finns inte längre.' });
    res.status(204).end();
  });

  app.get('/api/settings', (_req, res) => { res.json(db.getSettings()); });
  app.put('/api/settings', (req, res) => {
    const settings = parseSettings(req.body);
    if (!settings) return void res.status(400).json({ error: 'Ogiltigt värde.' });
    db.saveSettings(settings);
    res.json(settings);
  });

  app.get('/api/backup', (_req, res) => {
    const date = new Date().toISOString().slice(0, 10);
    res.attachment(`elkoll-sakerhetskopia-${date}.json`).json(toBackup(db.list(), db.getSettings(), db.getProfile(), db.priceDays()));
  });
  app.post('/api/restore', (req, res) => {
    const parsed = parseBackup(req.body);
    if ('error' in parsed) return void res.status(400).json(parsed);
    const overwrite = req.query.overwrite === '1';
    // Priserna återställs till en tom installation, annars bara när man valt att skriva över.
    const withSettings = overwrite || db.list().length === 0;
    const result = db.import(parsed.months, overwrite);
    if (withSettings) {
      db.saveSettings(parsed.settings);
      if (parsed.profile) db.saveProfile(parsed.profile);
    }
    const prices = db.importPrices(parsed.prices, overwrite);
    res.json({ ...result, settings: withSettings, priceDays: prices.added + prices.updated });
  });

  app.get('/api/profile', (_req, res) => { res.json(db.getProfile()); });
  app.put('/api/profile', (req, res) => {
    const profile = parseProfile(req.body);
    if (!profile) return void res.status(400).json({ error: 'Ogiltigt värde.' });
    db.saveProfile(profile);
    res.json(profile);
  });
  app.get('/api/market', (_req, res) => { res.json({ days: db.priceDays(), error: db.priceError() }); });
  app.post('/api/market/refresh', async (_req, res) => {
    if (!collector) return void res.status(503).json({ error: 'Prisinsamlingen är inte igång.' });
    try {
      await collector.collect();
      res.status(204).end();
    } catch (error) {
      res.status(502).json({ error: `Hämtningen misslyckades. ${(error as Error).message}` });
    }
  });
  app.get('/api/market.csv', (_req, res) => {
    res.attachment('elkoll-prislogg.csv').type('text/csv; charset=utf-8').send('\uFEFF' + historyCsv(db.priceDays()));
  });
  app.post('/api/market/import', express.text({ type: 'text/csv', limit: '100mb' }), (req, res) => {
    if (typeof req.body !== 'string') return void res.status(415).json({ error: 'Skicka filen som text/csv.' });
    const parsed = parseElprisCsv(req.body);
    if ('error' in parsed) return void res.status(400).json(parsed);
    res.json(db.importPrices(parsed.days, req.query.overwrite === '1'));
  });
  app.get('/api/grid', (_req, res) => {
    res.json({ towns, north: NORTH, tariffs: db.getTariffs(), year: Number(swedish().day.slice(0, 4)) });
  });

  app.get('/api/export.csv', (_req, res) => {
    res.attachment('elkoll.csv').type('text/csv; charset=utf-8').send('\uFEFF' + toCsv(db.list()));
  });
  app.post('/api/import', express.text({ type: 'text/csv', limit: '1mb' }), (req, res) => {
    if (typeof req.body !== 'string') return void res.status(415).json({ error: 'Skicka filen som text/csv.' });
    const parsed = parseCsv(req.body);
    if ('error' in parsed) return void res.status(400).json(parsed);
    res.json(db.import(parsed.months, req.query.overwrite === '1'));
  });

  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Finns inte.' }); });
  if (staticDir && existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get('/{*path}', (_req, res) => { res.sendFile(join(staticDir, 'index.html')); });
  }
  return app;
}
