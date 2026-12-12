const nfCache = new Map();

function formatter(digits) {
  if (!nfCache.has(digits)) {
    nfCache.set(digits, new Intl.NumberFormat('zh-CN', { maximumFractionDigits: digits }));
  }
  return nfCache.get(digits);
}

export function num(value, digits = 2) {
  if (value == null || value === '' || Number.isNaN(Number(value))) return '—';
  return formatter(digits).format(Number(value));
}

export function money(value, currency) {
  if (value == null || value === '' || Number.isNaN(Number(value))) return '—';
  const text = num(value, 2);
  return currency ? `${text} ${currency}` : text;
}

export function shortMoney(value) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const n = Number(value);
  if (Math.abs(n) >= 1e8) return `${(n / 1e8).toFixed(2)} 亿`;
  if (Math.abs(n) >= 1e4) return `${(n / 1e4).toFixed(1)} 万`;
  return formatter(0).format(Math.round(n));
}

export function pct(value, digits = 1) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  return `${Number(value).toFixed(digits)}%`;
}

export function text(value, fallback = '—') {
  if (value == null || value === '') return fallback;
  return String(value);
}
