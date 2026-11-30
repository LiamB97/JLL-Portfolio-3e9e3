import {engagementRepository} from '../../server/engagement-store.mjs';
import {portfolioRepository,refreshPortfolio} from '../../server/netlify-store.mjs';
import {resendMailer} from '../../server/resend.mjs';
import {isDailyStockScanTime,sendStockUpdateDigest,stockUpdateEmailSettings} from '../../server/stock-updates.mjs';
import {fetchSource} from '../../server/sync.mjs';

export default async function handler(_request, context) {
  if (context?.deploy?.context !== 'production') return new Response(null, {status: 204});
  const now = new Date(), scan = isDailyStockScanTime(now);
  const {apiKey, from, to} = stockUpdateEmailSettings();
  const email = apiKey && from && to ? {from, to} : undefined;
  if (!scan && !email) return new Response(null, {status: 204});

  const repository = portfolioRepository();
  let failed = false;
  if (scan) {
    try {
      const result = await refreshPortfolio(repository, () => fetchSource({timeoutMs: 18_000}), undefined, 'scheduled', {email});
      console.log(`JLL stock scan ${result.status}; ${result.imported} listings checked.`);
    } catch (error) {
      failed = true;
      console.error('Scheduled JLL refresh failed; stock preserved:', error.message);
    }
  }

  if (email) {
    try {
      await sendStockUpdateDigest(repository, {send: resendMailer(apiKey, 'stock-update')});
    } catch (error) {
      console.error('Stock update email delivery will retry at the next invocation:', error.message);
    }
  }

  if (scan) {
    try {
      await engagementRepository().prune(new Date(+now - 399 * 86400000).toISOString().slice(0, 10));
    } catch (error) {
      console.error('Engagement cleanup will retry at the next scheduled refresh:', error.message);
    }
  }
  return failed ? new Response('Refresh failed; existing stock preserved.', {status: 502}) : new Response(null, {status: 204});
}

// One slot is 06:00 London time. Later slots can retry the email without scanning twice.
export const config = {schedule: '0 5,6,7 * * *'};
