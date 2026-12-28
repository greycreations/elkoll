import type { Month, Settings } from '../../shared/calc.ts';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, init).catch(() => { throw new Error('Servern svarar inte.'); });
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? `Något gick fel (${response.status}).`);
  return body as T;
}
const json = (method: string, data: unknown): RequestInit =>
  ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

export const api = {
  months: () => request<Month[]>('/months'),
  saveMonth: (id: number | null, data: unknown) => request<Month>(id === null ? '/months' : `/months/${id}`, json(id === null ? 'POST' : 'PUT', data)),
  removeMonth: (id: number) => request<null>(`/months/${id}`, { method: 'DELETE' }),
  settings: () => request<Settings>('/settings'),
  saveSettings: (s: unknown) => request<Settings>('/settings', json('PUT', s)),
  importCsv: (text: string, overwrite: boolean) =>
    request<{ added: number; updated: number; skipped: number }>(`/import${overwrite ? '?overwrite=1' : ''}`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: text }),
};
