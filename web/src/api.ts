import type { Month, Settings } from '../../shared/calc.ts';
import type { PriceDay, Profile } from '../../shared/market.ts';
import type { Tariff } from '../../shared/tariffs.ts';

export interface GridData {
  towns: Record<string, Record<string, string>>; north: string[]; year: number;
  tariffs: Record<string, Partial<Tariff> & { url: string; error?: boolean }>;
}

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
  profile: () => request<Profile>('/profile'),
  saveProfile: (p: Profile) => request<Profile>('/profile', json('PUT', p)),
  market: () => request<{ days: PriceDay[]; error: string | null }>('/market'),
  refreshMarket: () => request<null>('/market/refresh', { method: 'POST' }),
  grid: () => request<GridData>('/grid'),
  importHistory: (text: string) =>
    request<{ added: number; updated: number; skipped: number }>('/market/import', { method: 'POST', headers: { 'content-type': 'text/csv' }, body: text }),
  restore: (text: string, overwrite: boolean) =>
    request<{ added: number; updated: number; skipped: number; settings: boolean; priceDays: number }>(`/restore${overwrite ? '?overwrite=1' : ''}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: text }),
  importCsv: (text: string, overwrite: boolean) =>
    request<{ added: number; updated: number; skipped: number }>(`/import${overwrite ? '?overwrite=1' : ''}`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: text }),
};
