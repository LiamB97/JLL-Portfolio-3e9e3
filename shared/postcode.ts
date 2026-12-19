export function fullPostcode(value: unknown) {
  if (typeof value !== 'string') return null;
  const raw = value.trim().toUpperCase().replace(/\s/g, '');
  return /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(raw) ? raw.slice(0, -3) + ' ' + raw.slice(-3) : null;
}
