export const num = (v: number) => (Math.round(v) || 0).toLocaleString('sv-SE');
export const dec = (v: number) => v.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const kr = (v: number) => `${num(v)} kr`;
export const COLORS = { energy: '#257de0', gridVariable: '#f47230', supplierFee: '#00b894', gridFee: '#f2a600', car: '#6a4ce2', neutral: '#a9b0ab' };
