import {portfolioRepository} from '../../server/netlify-store.mjs';
import {resendMailer} from '../../server/resend.mjs';
import {sendStaffStockAlerts,stockUpdateEmailSettings} from '../../server/stock-updates.mjs';

export default async function handler(_request, context) {
  const {apiKey, from, to} = stockUpdateEmailSettings();
  if (!apiKey || !from || !to || context?.deploy?.context !== 'production') return new Response(null, {status: 204});
  const result = await sendStaffStockAlerts(portfolioRepository(), {send: resendMailer(apiKey, 'staff-stock-change')});
  if (result.expired) console.error(`${result.expired} staff stock alert(s) expired before delivery was confirmed.`);
  if (result.pending) console.log(`${result.pending} staff stock alert(s) pending delivery.`);
  return new Response(null, {status: 204});
}

export const config = {schedule: '*/5 * * * *'};
