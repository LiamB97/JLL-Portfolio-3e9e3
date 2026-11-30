import {brochureFileRepository} from '../../server/brochure-files.mjs';
import {developmentReviewEmailSettings} from '../../server/development-reviews.mjs';
import {engagementRepository} from '../../server/engagement-store.mjs';
import {translations} from '../../server/netlify-translations.mjs';
import {network,connections} from '../../server/netlify-transport.mjs';
import {createNetlifyApi} from '../../server/netlify-api.mjs';
import {portfolioRepository} from '../../server/netlify-store.mjs';
import {sendResendExamples} from '../../server/resend.mjs';
import {stockUpdateEmailSettings} from '../../server/stock-updates.mjs';

export default async function handler(request, context) {
  const production = context?.deploy?.context === 'production';
  const review = developmentReviewEmailSettings();
  const {apiKey, from, to} = stockUpdateEmailSettings();
  const stockEmail = production && apiKey && from && to ? {
    from, to, sendExamples: (id, messages) => sendResendExamples(apiKey, id, messages),
  } : undefined;
  return createNetlifyApi({
    repository:portfolioRepository(), brochureFiles:brochureFileRepository(),
    visitorRepository:engagementRepository(), password:process.env.ADMIN_PASSWORD, network, connections, translations,
    reviewEmailConfigured:Boolean(production&&review.apiKey&&review.from), stockEmail,
  })(request,{ip:context?.ip});
}
export const config={rateLimit:{windowSize:60,windowLimit:120,aggregateBy:['ip','domain']}};
