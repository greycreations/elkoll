import express from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseNumber, validateMonth, type Settings } from '../shared/calc.ts';
import { parseCsv, toCsv } from '../shared/csv.ts';
import type { Db } from './db.ts';

export function createApp(db: Db, staticDir?: string) {
  const app = express();
  app.disable('x-powered-by');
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
    const settings = {} as Settings;
    for (const key of ['fixedOre', 'fixedFee', 'spotFee'] as const) {
      const n = parseNumber(req.body?.[key]);
      if (n === null || !Number.isFinite(n) || n < 0) return void res.status(400).json({ error: 'Ogiltigt värde.' });
      settings[key] = n;
    }
    db.saveSettings(settings);
    res.json(settings);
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
