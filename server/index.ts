import { join } from 'node:path';
import { createApp } from './app.ts';
import { openDb } from './db.ts';

const port = Number(process.env.PORT ?? 8080);
const db = openDb(process.env.DB_PATH ?? join(import.meta.dirname, '..', 'data', 'elkoll.db'));
const server = createApp(db, join(import.meta.dirname, '..', 'dist')).listen(port, () => {
  console.log(`Elkoll kör på http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => { db.close(); process.exit(0); });
    server.closeAllConnections();
  });
}
