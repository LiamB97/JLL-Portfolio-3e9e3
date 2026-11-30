import {portfolioRepository} from '../../server/netlify-store.mjs';
import {resendMailer,sendResendExamples} from '../../server/resend.mjs';
import {sendConfiguredStockExamples,sendStaffStockAlerts,stockUpdateEmailSettings} from '../../server/stock-updates.mjs';

export default async function handler(_request, context) {
  const {apiKey, from, to} = stockUpdateEmailSettings();
  if (!apiKey || !from || !to || context?.deploy?.context !== 'production') return new Response(null, {status: 204});
  const repository = portfolioRepository();
  try {
    const examples = await sendConfiguredStockExamples(repository, {from, to, send: (id, messages) => sendResendExamples(apiKey, id, messages)});
    if (examples) console.log(`Resend accepted ${examples} example stock emails.`);
  } catch (error) {
    console.error('Configured stock example emails will retry:', error.message);
  }
  const result = await sendStaffStockAlerts(repository, {send: resendMailer(apiKey, 'staff-stock-change')});
  if (result.expired) console.error(`${result.expired} staff stock alert(s) expired before delivery was confirmed.`);
  if (result.pending) console.log(`${result.pending} staff stock alert(s) pending delivery.`);
  return new Response(null, {status: 204});
}

export const config = {schedule: '*/5 * * * *'};
