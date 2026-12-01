import {portfolioRepository} from '../../server/netlify-store.mjs';
import {resendMailer,sendResendExamples} from '../../server/resend.mjs';
import {sendConfiguredStockExamples,sendStaffStockDigest,sendStockUpdateDigest,stockUpdateEmailSettings} from '../../server/stock-updates.mjs';

export default async function handler(_request, context) {
  const {apiKey, from, to} = stockUpdateEmailSettings();
  if (!apiKey || !from || !to || context?.deploy?.context !== 'production') return new Response(null, {status: 204});
  const repository = portfolioRepository();
  const state = await repository.read();
  try {
    if (await sendStockUpdateDigest(repository, {from, to, state, send: resendMailer(apiKey, 'stock-update')})) {
      console.log('Resend accepted the daily website stock scan report.');
    }
  } catch (error) {
    console.error('Daily website stock report delivery will retry:', error.message);
  }
  try {
    const examples = await sendConfiguredStockExamples(repository, {from, to, send: (id, messages) => sendResendExamples(apiKey, id, messages)});
    if (examples) console.log(`Resend accepted ${examples} example stock emails.`);
  } catch (error) {
    console.error('Configured stock example emails will retry:', error.message);
  }
  const result = await sendStaffStockDigest(repository, {state, send: resendMailer(apiKey, 'staff-stock-digest')});
  if (result.sent) console.log(`Resend accepted ${result.sent} staff stock digest(s).`);
  if (result.expired) console.error(`${result.expired} staff stock digest(s) expired before delivery was confirmed.`);
  if (result.pending) console.log(`${result.pending} staff stock digest(s) pending delivery.`);
  return new Response(null, {status: 204});
}

export const config = {schedule: '*/5 * * * *'};
