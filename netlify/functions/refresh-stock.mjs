import {engagementRepository} from '../../server/engagement-store.mjs';
import {portfolioRepository,refreshPortfolio} from '../../server/netlify-store.mjs';
import {dailyStockScan,isDailyStockScanTime} from '../../server/stock-updates.mjs';
import {fetchSource} from '../../server/sync.mjs';

export default async function handler(_request, context) {
  if (context?.deploy?.context !== 'production') return new Response(null, {status: 204});
  const now = new Date();
  if (!isDailyStockScanTime(now)) return new Response(null, {status: 204});
  const repository = portfolioRepository();
  if (dailyStockScan(await repository.read(), +now)) return new Response(null, {status: 204});

  let failed = false;
  try {
    const result = await refreshPortfolio(repository, () => fetchSource({timeoutMs: 18_000}), undefined, 'scheduled');
    console.log(`JLL stock scan ${result.status}; ${result.imported} listings checked.`);
  } catch (error) {
    failed = true;
    console.error('Scheduled JLL refresh failed; stock preserved:', error.message);
  }

  try {
    await engagementRepository().prune(new Date(+now - 399 * 86400000).toISOString().slice(0, 10));
  } catch (error) {
    console.error('Engagement cleanup will retry at the next scheduled refresh:', error.message);
  }
  return failed ? new Response('Refresh failed; existing stock preserved.', {status: 502}) : new Response(null, {status: 204});
}

// One of these UTC slots is 06:00 in London throughout the year.
export const config = {schedule: '0 5,6 * * *'};
