import {isBrokerActivityDigestTime,sendBrokerActivityDigest} from '../../server/broker-activity-digest.mjs';
import {engagementRepository} from '../../server/engagement-store.mjs';
import {portfolioRepository} from '../../server/netlify-store.mjs';
import {resendMailer} from '../../server/resend.mjs';
import {stockUpdateEmailSettings} from '../../server/stock-updates.mjs';

export default async function handler(_request, context) {
  if (context?.deploy?.context !== 'production' || !isBrokerActivityDigestTime(Date.now())) return new Response(null, {status: 204});
  const {apiKey, from} = stockUpdateEmailSettings();
  const to = globalThis.Netlify?.env?.get('BROKER_ACTIVITY_TO') ?? process.env.BROKER_ACTIVITY_TO;
  if (!apiKey || !from || !to) return new Response(null, {status: 204});
  try {
    if (await sendBrokerActivityDigest(portfolioRepository(), engagementRepository(), {
      from, to, send: resendMailer(apiKey, 'broker-activity-digest'),
    })) {
      console.log('Resend accepted the daily broker activity digest.');
    }
  } catch (error) {
    console.error('Daily broker activity digest will retry:', error.message);
  }
  return new Response(null, {status: 204});
}

// Send at 08:30 London time in either UTC offset, with later slots for retries.
export const config = {schedule: '0,30 7-11 * * *'};
