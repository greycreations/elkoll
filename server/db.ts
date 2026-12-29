import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATES, DEFAULT_SETTINGS, FIELDS, NUMBERS, type Month, type MonthInput, type Settings } from '../shared/calc.ts';

export function openDb(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  // Tabellen från första versionen har andra kolumner. Den sparas undan, inget raderas.
  const columns = db.prepare('PRAGMA table_info(months)').all() as { name: string }[];
  if (columns.some((c) => c.name === 'energyCost')) db.exec('ALTER TABLE months RENAME TO months_v1');
  db.exec(`
    CREATE TABLE IF NOT EXISTS months (
      id INTEGER PRIMARY KEY,
      year INTEGER NOT NULL, month INTEGER NOT NULL, contract TEXT NOT NULL,
      ${NUMBERS.map((f) => `${f} REAL`).join(', ')},
      ${DATES.map((f) => `${f} TEXT`).join(', ')},
      UNIQUE (year, month)
    );
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
  `);
  // Påslag och rörliga kostnader sparades först i öre/kWh. Räkna om dem till kronor.
  const current = db.prepare('PRAGMA table_info(months)').all() as { name: string }[];
  if (!current.some((c) => c.name === 'markupKr')) {
    db.exec(`
      BEGIN;
      ALTER TABLE months ADD COLUMN markupKr REAL;
      ALTER TABLE months ADD COLUMN variableKr REAL;
      UPDATE months SET markupKr = round(tibberKwh * markupOre / 100, 2), variableKr = round(tibberKwh * variableOre / 100, 2);
      COMMIT;
    `);
  }
  const values = (m: MonthInput) => FIELDS.map((f) => m[f]);
  const insert = db.prepare(`INSERT INTO months (${FIELDS.join(',')}) VALUES (${FIELDS.map(() => '?').join(',')})`);
  const update = db.prepare(`UPDATE months SET ${FIELDS.map((f) => `${f} = ?`).join(',')} WHERE id = ?`);
  const find = db.prepare('SELECT id FROM months WHERE year = ? AND month = ?');

  return {
    list: () => db.prepare('SELECT * FROM months ORDER BY year, month').all() as unknown as Month[],
    idFor: (year: number, month: number) => (find.get(year, month) as { id: number } | undefined)?.id,
    create: (m: MonthInput) => Number(insert.run(...values(m)).lastInsertRowid),
    update: (id: number, m: MonthInput) => update.run(...values(m), id).changes > 0,
    remove: (id: number) => db.prepare('DELETE FROM months WHERE id = ?').run(id).changes > 0,
    import(months: MonthInput[], overwrite: boolean) {
      const result = { added: 0, updated: 0, skipped: 0 };
      db.exec('BEGIN');
      try {
        for (const m of months) {
          const id = this.idFor(m.year, m.month);
          if (id === undefined) { this.create(m); result.added++; }
          else if (overwrite) { this.update(id, m); result.updated++; }
          else result.skipped++;
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return result;
    },
    getSettings(): Settings {
      const row = db.prepare('SELECT json FROM settings WHERE id = 1').get() as { json: string } | undefined;
      return { ...DEFAULT_SETTINGS, ...(row ? JSON.parse(row.json) : {}) };
    },
    saveSettings: (s: Settings) =>
      db.prepare('INSERT INTO settings (id, json) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json').run(JSON.stringify(s)),
    close: () => db.close(),
  };
}
export type Db = ReturnType<typeof openDb>;
