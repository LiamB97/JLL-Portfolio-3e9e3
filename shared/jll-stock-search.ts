export const JLL_NEW_HOMES_URL = 'https://residential.jll.co.uk/search?tenureType=sale&flags=new-home&sortBy=newestListed&currencyType=GBP';
export const JLL_STOCK_FILE_LIMIT = 3_000_000;

type Listing = Record<string, unknown>;
type StockSnapshot = {fullUrl: string; propertiesTotalResults: number; allDevelopments: Listing[]};
const sourceFields = [
  'id', 'title', 'city', 'tenureType', 'isNewDevelopment', 'price', 'rooms', 'amenities',
  'description', 'developmentHeadline', 'postcode', 'lat', 'lng', 'images', 'videos', 'showComingSoon', 'pageUrl',
];
const expectedSearch = new URL(JLL_NEW_HOMES_URL);
expectedSearch.searchParams.sort();

function parseUrl(value: unknown, base?: string) {
  try { return typeof value === 'string' ? new URL(value, base) : null; }
  catch { return null; }
}

export function validateJllBrowserSnapshot(value: unknown): StockSnapshot {
  const snapshot = value as Partial<StockSnapshot> | null | undefined;
  const url = parseUrl(snapshot?.fullUrl);
  url?.searchParams.sort();
  if (!snapshot || url?.href !== expectedSearch.href) {
    throw Error('Save the unfiltered JLL new homes search using the link provided.');
  }
  const {allDevelopments, propertiesTotalResults} = snapshot;
  if (!Array.isArray(allDevelopments) || !allDevelopments.length || allDevelopments.length !== propertiesTotalResults) {
    throw Error('This file does not contain the complete JLL search results. Save the page again after it loads.');
  }
  const ids = new Set<string>();
  for (const listing of allDevelopments) {
    const id = listing?.id;
    const page = parseUrl(listing?.pageUrl, expectedSearch.origin);
    if (typeof id !== 'string' || !id || ids.has(id.toLowerCase()) || page?.origin !== expectedSearch.origin ||
      !page.pathname.startsWith('/sale-development/') || !page.pathname.toLowerCase().endsWith('-' + id.toLowerCase())) {
      throw Error('A listing is duplicated or lacks a matching JLL development link. Save a fresh copy of the search.');
    }
    ids.add(id.toLowerCase());
  }
  return {fullUrl: url.href, propertiesTotalResults, allDevelopments};
}

export function readSavedJllSearch(html: string): StockSnapshot {
  const embedded = /<script\b[^>]*\bid=(["'])__NEXT_DATA__\1[^>]*>([\s\S]*?)<\/script\s*>/i.exec(html)?.[2];
  if (!embedded) throw Error('This file has no JLL search data. Save the page as Web Page, HTML Only and try again.');
  let data;
  try { data = JSON.parse(embedded); }
  catch { throw Error('The saved JLL search could not be read. Save a fresh copy of the page.'); }
  const {fullUrl, propertiesTotalResults, allDevelopments} = validateJllBrowserSnapshot(data?.props?.pageProps);
  // Read the saved page locally. Submit only the public fields the stock importer uses.
  const listings = allDevelopments.map(listing => Object.fromEntries(sourceFields.map(key => [key, listing[key]])));
  return {fullUrl, propertiesTotalResults, allDevelopments:listings};
}
