import {engagementRepository} from '../../server/engagement-store.mjs';
import {portfolioRepository,refreshPortfolio} from '../../server/netlify-store.mjs';
import {claimScheduledStockScan,websiteStockScanMode} from '../../server/stock-updates.mjs';
import {fetchSource} from '../../server/sync.mjs';

export default async function handler(_request, context) {
  if (context?.deploy?.context !== 'production') return new Response(null, {status: 204});
  const now = new Date();
  const repository = portfolioRepository();
  if (!await claimScheduledStockScan(repository, now)) return new Response(null, {status: 204});

  let failed = false;
  if (websiteStockScanMode() === 'website') {
    try {
      const result = await refreshPortfolio(repository, () => fetchSource({timeoutMs: 18_000}), undefined, 'scheduled');
      console.log(`JLL stock scan ${result.status}; ${result.imported} listings checked.`);
    } catch (error) {
      failed = true;
      console.error('Scheduled JLL refresh failed; stock preserved:', error.message);
      if (error.sourceRequestId) console.error('JLL website request reference:', error.sourceRequestId);
    }
  }

  try {
    await engagementRepository().prune(new Date(+now - 399 * 86400000).toISOString().slice(0, 10));
  } catch (error) {
    console.error('Engagement cleanup will retry at the next scheduled refresh:', error.message);
  }
  return failed ? new Response('Refresh failed; existing stock preserved.', {status: 502}) : new Response(null, {status: 204});
}

// These UTC slots cover 06:00 and 09:00 London time in GMT and BST.
export const config = {schedule: '0 5,6,8,9 * * *'};
