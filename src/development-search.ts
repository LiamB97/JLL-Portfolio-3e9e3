import {fullPostcode} from '../shared/postcode.ts';

type SearchableDevelopment = {name: string; postcode: string} & ({area: string} | {borough: string});

export function developmentMatcher(query: string): (row: SearchableDevelopment) => boolean {
  const text = query.trim().toLowerCase();
  if (!text) return () => true;
  const postcode = fullPostcode(text);
  const prefix = /^[a-z]{1,2}\d/.test(text) ? text.toUpperCase().replace(/\s+/g, ' ') : '';
  const district = /^[a-z]{1,2}\d[a-z\d]?$/.test(text);

  return row => {
    // A name fragment can look like a postcode, so always check the text fields.
    const address = postcode || prefix ? '' : row.postcode;
    const fields = 'area' in row ? [row.name, row.area, address] : [row.name, address, row.borough];
    if (fields.join(' ').toLowerCase().includes(text)) return true;
    if (!postcode && !prefix) return false;

    const code = fullPostcode(row.postcode) ?? (row.postcode ?? '').trim().toUpperCase();
    if (postcode) return code === postcode || code.startsWith(postcode + ' ');
    const location = 'borough' in row ? `${code} ${row.borough}`.toUpperCase() : code;
    // E145 can match E14 5AB, but E14 must never cross the space in E1 4AA.
    return location.startsWith(prefix) || (!district && code.replace(' ', '').startsWith(prefix));
  };
}
