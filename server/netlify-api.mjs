import {brochureService,memoryBrochureFiles} from './brochures.mjs';
import {markManualEdit,resolveSourceField} from './source-review.mjs';
import {defaultCommute,CommuteError} from './commute.mjs';
import {pendingInputService} from './pending-input.mjs';
import {assignDevelopmentReview,confirmDevelopmentReview,developmentReviewWorkspace,saveDevelopmentReviewPrices} from './development-reviews.mjs';
import {recordStaff,touchStaff,initializeActivity,engagementService,activityReport,staffReportingIdentity} from './activity.mjs';
import {activityOverview} from './activity-overview.mjs';
import {translations as defaultTranslations} from './translations.mjs';
import {staffGuide} from './staff-guide.mjs';
import {analyticsConfiguration,validateAnalyticsConfiguration} from './analytics-config.mjs';
import {importForReview} from './review-import.mjs';
import {postcodeLocation} from './location.mjs';
import {parsePastedListing} from './pasted-import.mjs';
import {rejectDuplicate} from './duplicates.mjs';
import {accessService,AccessError,checkOrigin,sessionCookie,publicDevelopment,publicUser} from './access.mjs';
import {BuyerAccessError,brokerPortfolioPassword,buyerContext,buyerDevelopments,collectionPassword,eligibleForBrokerPassword,issueBrokerPassword,portfolioProtectionSettings,requireBuyerAccess,unlockBuyerLink,updateBuyerAccessSettings,updateCollectionPassword} from './buyer-access.mjs';
import {canManagePortfolioStock,canViewTeamActivity} from '../shared/staff-roles.ts';
import {isListingLanguage} from '../shared/buyer-language.ts';
import {JLL_STOCK_FILE_LIMIT,validateJllBrowserSnapshot} from '../shared/jll-stock-search.ts';
import {YourFirstHomeError,yourFirstHomeCollection,yourFirstHomeWorkspace,updateYourFirstHome,campaignDevelopment} from './your-first-home.mjs';
import {randomBytes} from 'node:crypto';
import {validateDevelopment} from './model.mjs';
import {extractListing} from './import.mjs';
import {fetchSource} from './sync.mjs';
import {ConflictError,refreshPortfolio} from './netlify-store.mjs';
import {browserStockImportsToday,staffStockAlertRepository,stockEmailExamples,stockUpdateEmailStatus,websiteStockScanMode} from './stock-updates.mjs';
import {authoriseStockBrowser,browserStockApiPath,browserStockRunSummary,stockBrowserCookie,stockBrowserExpiry,stockBrowserUser} from './browser-stock-access.mjs';
const reviewedDevelopment=(raw,options)=>{try{return validateDevelopment(raw,options);}catch(e){throw new AccessError(e.message);}};
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const consultantRoutes = new Set(['/api/admin/development-reviews','/api/admin/source-review','/api/admin/guide','/api/admin/heartbeat']);
const reportingRoutes = new Set(['/api/admin/development-reviews','/api/admin/source-review','/api/admin/guide','/api/admin/activity']);
function sourceReviewAccess(state,actor,access,{readOnly=false}={}){
 const acting=access.current(state,actor);
 if(acting.role==='development_consultant'){
  return {acting,assigned:new Set((state.developmentReviews??[]).filter(review=>review.assigneeId===acting.id).map(review=>review.developmentId))};
 }
 if(!readOnly||acting.role!=='portfolio_lead')access.stock(acting);
 return {acting,assigned:null};
}
async function bulkDeleteIds(request) {
 const limit = 100_000;
 const error = 'The selection is too large. Delete in smaller groups.';
 if (Number(request.headers.get('content-length') || 0) > limit) throw new AccessError(error, 413);
 const text = await request.text();
 if (Buffer.byteLength(text) > limit) throw new AccessError(error, 413);
 let body;
 try {body = JSON.parse(text);} catch {throw new AccessError('Send valid deletion data.', 400);}
 const ids = body?.ids;
 if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 100)) {
  throw new AccessError('Select the saved items you want to delete.');
 }
 return new Set(ids);
}
async function readBrowserStockUpload(request) {
 const tooLarge='The saved JLL search exceeds 3 MB. Open the full JLL search and save it as HTML only.';
 if(Number(request.headers.get('content-length')||0)>JLL_STOCK_FILE_LIMIT)throw new AccessError(tooLarge,413);
 const text=await request.text();
 if(Buffer.byteLength(text)>JLL_STOCK_FILE_LIMIT)throw new AccessError(tooLarge,413);
 try{return validateJllBrowserSnapshot(JSON.parse(text)).allDevelopments;}
 catch(error){throw new AccessError(error instanceof SyntaxError?'Choose a valid saved JLL search page.':error.message);}
}
export function createNetlifyApi({repository,password,fetchListings=fetchSource,extract=extractListing,network,connections,translations=defaultTranslations,visitorRepository,pendingOptions,brochureFiles,commute=defaultCommute,reviewEmailConfigured=false,stockEmail}){
 const access=accessService(repository,password);
 const brochures=brochureService(repository,brochureFiles||memoryBrochureFiles());
 const pending=pendingInputService(repository,pendingOptions);
 visitorRepository||={readDay:async date=>(await repository.read()).buyerActivityDays?.[date]||{people:{}},updateDay:async(date,change)=>repository.update(s=>{s.buyerActivityDays||={};s.buyerActivityDays[date]||={people:{}};change(s.buyerActivityDays[date]);})};
 const engagement=engagementService(visitorRepository);
 const buyer=(state,request,target)=>buyerContext(state,request,target,access.staffSession(state,request)?.user);
 const campaignWorkspace=(state,actor)=>{
  const user=access.current(state,actor),collection=yourFirstHomeCollection(state);
  return {...yourFirstHomeWorkspace(state),canManage:canManagePortfolioStock(user.role),
   passwordProtected:Boolean(collection._buyerPasswordVersion),
   password:collectionPassword(state,collection)??brokerPortfolioPassword(state,state.users.find(row=>row.id===user.id))};
 };
 return async(request,{ip}={})=>{
  const url=new URL(request.url);const route=url.pathname.replace(/^\/\.netlify\/functions\/api/,'/api');const method=request.method;
  const target={collection:url.searchParams.get('collection'),broker:url.searchParams.get('broker')};
  try{
   if(method==='GET'&&route==='/api/analytics-config')return json({...analyticsConfiguration(await repository.read()),teamTracking:true});
   if(method==='POST'&&route==='/api/activity'){checkOrigin(request);if(!request.headers.get('origin'))throw new AccessError('Use the portfolio to record activity.',403);if(Number(request.headers.get('content-length')||0)>8000)return json({error:'Activity payload is too large.'},413);const text=await request.text();if(Buffer.byteLength(text)>8000)return json({error:'Activity payload is too large.'},413);let body;try{body=JSON.parse(text);}catch{return json({error:'Invalid activity payload.'},400);}const state=await repository.read(),result=await engagement.collect(state,body);if(result.recorded&&!state.activity)await repository.update(s=>initializeActivity(s,Date.parse(result.recordedAt)));return json({ok:true});}
   if(method==='GET'&&route==='/api/health'){await repository.read();return json({ok:true});}
   if(route===browserStockApiPath&&(method==='GET'||method==='POST')){
    const enabled=websiteStockScanMode()==='browser';
    if(method==='POST'){
     if(!request.headers.get('origin'))throw new AccessError('Use the portfolio stock import page.',403);
     checkOrigin(request);
    }
    const state=await repository.read();
    const user=stockBrowserUser(state,request);
    const today=user?browserStockImportsToday(state)[0]:null;
    if(method==='GET')return json({enabled,authorised:Boolean(user),completed:browserStockRunSummary(today)});
    if(!enabled)throw new AccessError('Daily browser stock imports are paused.',409);
    if(!user)throw new AccessError('Authorise this browser in Website stock updates.',401);
    if(today)return json({enabled,authorised:true,completed:browserStockRunSummary(today)});
    if(!request.headers.get('content-type')?.startsWith('application/json'))throw new AccessError('Send valid JLL listing data.',415);
    const listings=await readBrowserStockUpload(request);
    await refreshPortfolio(repository,listings,next=>{
     const acting=stockBrowserUser(next,request);
     if(!acting)throw new AccessError('This browser authorisation has ended.',401);
     if(browserStockImportsToday(next).length)throw new AccessError('A browser import has already completed today.',409);
     recordStaff(next,acting,'stock_sync');
    },'browser');
    const current=await repository.read();
    const authorised=Boolean(stockBrowserUser(current,request));
    return json({enabled,authorised,completed:authorised?browserStockRunSummary(browserStockImportsToday(current)[0]):null});
   }
   if(method==='GET'&&(route==='/api/developments'||route==='/api/buyer/portfolio')){
    const state=await repository.read(),context=buyer(state,request,target);
    const developments=buyerDevelopments(state,context).map(d=>context.collection?.campaign==='your-first-home'?campaignDevelopment(state,publicDevelopment(d)):publicDevelopment(d));
    if(route==='/api/developments')return json(developments);
    const collection=context.collection?await access.publicCollection(context.collection.slug,state,developments,context.broker?.shareSlug):null;
    const broker=collection?collection.broker:context.broker?await access.publicBroker(context.broker.shareSlug,state):null;
    return json({developments,collection,broker,collectionOnly:context.collectionOnly,linkError:context.linkError});
   }
   if(method==='GET'&&route.startsWith('/api/brokers/')){
    const slug=decodeURIComponent(route.slice('/api/brokers/'.length)),state=await repository.read();
    const context=buyer(state,request,{broker:slug});
    if(!context.broker)throw new AccessError('This broker link is unavailable.',404);
    requireBuyerAccess(context);
    return json(await access.publicBroker(slug,state));
   }
   if(method==='GET'&&route.startsWith('/api/collections/')){
    const slug=decodeURIComponent(route.slice('/api/collections/'.length)),state=await repository.read();
    const context=buyer(state,request,{collection:slug,broker:target.broker});
    if(!context.collection)throw new AccessError('This collection is no longer available.',404);
    return json(await access.publicCollection(slug,state,buyerDevelopments(state,context),context.broker?.shareSlug));
   }
   if(method==='POST'&&route==='/api/buyer/unlock'){
    checkOrigin(request);
    if(Number(request.headers.get('content-length')||0)>1000)return json({error:'Password request is too large.'},413);
    const text=await request.text();
    if(Buffer.byteLength(text)>1000)return json({error:'Password request is too large.'},413);
    let body;try{body=JSON.parse(text);}catch{return json({error:'Enter the password for this link.'},400);}
    const cookie=await unlockBuyerLink(repository,{request,target,password:body?.password,ip,staffUser:state=>access.staffSession(state,request)?.user});
    const response=json({ok:true});
    if(cookie)response.headers.set('Set-Cookie',cookie);
    return response;
   }
   if(method==='GET'&&route==='/api/access/status')return json(await access.status());
   if(method==='GET'&&route==='/api/access/me'){const actor=await access.authenticate(request,{allowLegacy:false});return json({user:publicUser(actor),csrf:actor.csrf});}
   if(method==='POST'&&['/api/access/bootstrap','/api/access/login','/api/access/accept','/api/access/reset-password'].includes(route)){
    checkOrigin(request);
    if(Number(request.headers.get('content-length')||0)>10000)return json({error:'Request is too large.'},413);
    const text=await request.text();
    if(Buffer.byteLength(text)>10000)return json({error:'Request is too large.'},413);
    let body;
    try{body=JSON.parse(text);}catch{return json({error:'Request must contain valid JSON.'},400);}
    const action=route.endsWith('/reset-password')?'resetPassword':route.split('/').pop();
    const result=await access[action](body);
    const response=json({user:result.user,csrf:result.csrf});
    response.headers.set('Set-Cookie',sessionCookie(result.token,request));
    return response;
   }
   if(method==='POST'&&route==='/api/access/logout'){const actor=await access.authenticate(request,{allowLegacy:false});access.csrf(request,actor);await access.logout(actor);const response=json({ok:true});response.headers.set('Set-Cookie',sessionCookie('',request,true));return response;}
   if(method==='GET'&&route.startsWith('/api/translations/')){const id=decodeURIComponent(route.slice('/api/translations/'.length)),language=url.searchParams.get('language');const state=await repository.read(),d=buyerDevelopments(state,buyer(state,request,target)).find(x=>x.id===id);if(!d)return json({error:'Development not found.'},404);if(!isListingLanguage(language))return json({error:'Unsupported language.'},422);try{return json(await translations(d,language));}catch(e){console.error('Public listing translation failed:',e.code||e.name,e.message);return json({error:'Automatic translation is unavailable. The original English description is shown.',code:/^provider_http_\d+$/.test(e.code||'')?e.code:'translation_unavailable'},503);}}
   if(method==='POST'&&route==='/api/commute'){
    checkOrigin(request);const raw=await request.text();if(Buffer.byteLength(raw)>6000)return json({error:'Commute request is too large.'},413);
    let body;try{body=JSON.parse(raw);}catch{return json({error:'Enter a valid commute request.'},400);}
    const state=await repository.read(),developments=buyerDevelopments(state,buyer(state,request,target));
    try{return json(await commute(body,developments));}catch(e){if(e instanceof CommuteError)return json({error:e.message},e.status);return json({error:'Commute planning is temporarily unavailable. Please try again.'},503);}
   }
   if(method==='GET'&&route==='/api/transport'){try{return json(await network());}catch{return json({error:'The TfL network is temporarily unavailable.'},503);}}
   if(method==='GET'&&route==='/api/stations'){try{return json((await network()).stations);}catch{return json({error:'The TfL station directory is temporarily unavailable.'},503);}}
   if(method==='GET'&&route.startsWith('/api/connections/')){const id=decodeURIComponent(route.slice('/api/connections/'.length));const state=await repository.read(),d=buyerDevelopments(state,buyer(state,request,target)).find(row=>row.id===id);if(!d)return json({error:'Development not found.'},404);try{return json(await connections(d));}catch{return json({error:'Station routes are temporarily unavailable.'},503);}}
   if(!route.startsWith('/api/admin/'))return json({error:'API endpoint not found.'},404);
   if((await access.status()).setupRequired&&(!password||password.length<12))return json({error:'Administrator access is not configured for this deployment.'},503);
   const actor=await access.authenticate(request);
   if(actor.role==='development_consultant'&&!consultantRoutes.has(route)){
    throw new AccessError('This workspace section is unavailable to Development consultants.',403);
   }
   if(actor.role==='portfolio_lead'&&!(method==='GET'&&reportingRoutes.has(route))&&!(method==='POST'&&route==='/api/admin/heartbeat')){
    throw new AccessError('Portfolio lead access is read-only.',403);
   }
   if(!['GET','HEAD'].includes(method))access.csrf(request,actor);
   const stockRepository=staffStockAlertRepository(repository,stockEmail,state=>access.current(state,actor));
   if(route==='/api/admin/stock-browser'&&(method==='POST'||method==='DELETE')){
    if(actor.legacy)throw new AccessError('Sign in with your staff account.',401);
    access.admin(actor);
    if(method==='POST'&&websiteStockScanMode()!=='browser')throw new AccessError('Switch to browser stock imports before authorising a browser.',409);
    const token=await repository.update(state=>{
     const acting=access.current(state,actor);
     access.admin(acting);
     if(method==='POST')return authoriseStockBrowser(state,acting);
     delete state.stockBrowserGrant;
     return '';
    });
    const response=json({ok:true});
    response.headers.set('Set-Cookie',stockBrowserCookie(token,request));
    return response;
   }
   if(method==='POST'&&route==='/api/admin/stock-email/examples'){
    if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);
    access.admin(access.current(await repository.read(),actor));
    if(!stockEmail?.sendExamples)throw new AccessError('Stock email delivery is awaiting configuration.',503);
    const text=await request.text();
    if(Buffer.byteLength(text)>1024)throw new AccessError('Example email request is too large.',413);
    let body;try{body=JSON.parse(text);}catch{throw new AccessError('Send valid example email details.');}
    const extra=body?.additionalEmail;
    if(typeof extra!=='string'||extra.length>254||(extra.trim()&&!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(extra.trim())))throw new AccessError('Enter a valid additional email address.');
    if(typeof body?.requestId!=='string'||!/^[0-9a-f-]{36}$/i.test(body.requestId))throw new AccessError('Reload the stock updates page and try again.');
    const messages=stockEmailExamples(stockEmail,extra.trim().toLowerCase());
    try{return json({sent:await stockEmail.sendExamples(body.requestId,messages)});}
    catch(error){console.error('Stock email examples failed:',error.message);throw new AccessError('The email provider could not confirm the examples. Try again shortly.',502);}
   }
   if (route === '/api/admin/collections/bulk-delete' || route === '/api/admin/brochures/bulk-delete' ||
       route === '/api/admin/brochures/manage' || route === '/api/admin/brochures/retry-file-cleanup') {
    const checkAdmin = state => {
     const user = access.current(state, actor);
     if (user.legacy) throw new AccessError('Sign in with a staff account.', 401);
     access.admin(user);
    };
    if (method === 'GET' && route === '/api/admin/brochures/manage') return json(await brochures.listForAdmin(checkAdmin));
    if (method === 'POST' && route === '/api/admin/brochures/retry-file-cleanup') return json(await brochures.retryFileCleanup(checkAdmin));
    if (method === 'POST' && route.endsWith('/bulk-delete')) {
     access.admin(actor);
     if (actor.legacy) throw new AccessError('Sign in with a staff account.', 401);
     const ids = await bulkDeleteIds(request);
     return json(route === '/api/admin/collections/bulk-delete' ? await access.deleteCollections(actor, ids) : await brochures.removeMany(ids, checkAdmin));
    }
    return json({error: 'Saved item action not found.'}, 404);
   }
   if(method==='GET'&&route==='/api/admin/your-first-home'){
    if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);
    return json(campaignWorkspace(await repository.read(),actor));
   }
   if(method==='POST'&&route==='/api/admin/your-first-home/share'){
    if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);
    return json(await repository.update(state=>{const user=access.current(state,actor),collection=yourFirstHomeCollection(state);recordStaff(state,user,'collection_link_copy',{id:collection.id,label:collection.title});return {ok:true};}));
   }
   if(method==='GET'&&route==='/api/admin/buyer-access/mine'){
    if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);
    const state=await repository.read(),user=access.current(state,actor);
    return json({password:brokerPortfolioPassword(state,state.users.find(row=>row.id===user.id))});
   }
   if(method==='GET'&&route==='/api/admin/buyer-access'){
    if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);
    const state=await repository.read();
    access.admin(access.current(state,actor));
    return json(portfolioProtectionSettings(state));
   }
   if(route==='/api/admin/development-reviews'){
    if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);
    if(method==='GET'){
     const state=await repository.read();
     return json(developmentReviewWorkspace(state,access.current(state,actor),reviewEmailConfigured));
    }
    if(['PUT','POST','PATCH'].includes(method)){
     const text=await request.text();
     if(Buffer.byteLength(text)>4000)throw new AccessError('Development review request is too large.',413);
     let body;try{body=JSON.parse(text);}catch{throw new AccessError('Send valid development review data.');}
     if(!body||typeof body!=='object'||Array.isArray(body))throw new AccessError('Send valid development review data.');
     // POST supports hosts that only forward GET and POST. Keep the original methods for existing clients.
     const action=method==='PATCH'?'save-prices':method==='PUT'?'assign':body.action===undefined?'confirm':body.action;
     if(!['confirm','save-prices','assign'].includes(action))throw new AccessError('Development review action not found.',404);
     const writer=action==='save-prices'?stockRepository:repository;
     return json(await writer.update(state=>{
      const acting=access.current(state,actor);
      if(action==='confirm')return confirmDevelopmentReview(state,acting,body);
      if(action==='save-prices')return saveDevelopmentReviewPrices(state,acting,body);
      access.admin(acting);
      return assignDevelopmentReview(state,body);
     }));
    }
    return json({error:'Development review action not found.'},404);
   }
   if(route==='/api/admin/brochures'||route.startsWith('/api/admin/brochures/')||route==='/api/admin/brochure-cover'){
    const check=state=>{const user=access.current(state,actor);if(user.legacy)throw new AccessError('Sign in with a staff account.',401);return user;};check(await repository.read());
    if(route==='/api/admin/brochure-cover'&&method==='GET'){const file=await brochures.cover(check);return file?new Response(file.bytes,{headers:{'Content-Type':file.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}}):new Response(null,{status:204});}
    const parts=route.slice('/api/admin/brochures'.length).split('/').filter(Boolean),id=parts[0];
    if(route==='/api/admin/brochures'&&method==='GET')return json(await brochures.list(check));
    if(method==='GET'&&id==='translation'&&parts.length===2){
     const language=url.searchParams.get('language');
     if(!isListingLanguage(language))throw new AccessError('Choose a supported translation language.');
     const state=await repository.read();
     check(state);
     const development=state.developments.find(row=>row.id===decodeURIComponent(parts[1]));
     if(!development)throw new AccessError('Development not found.',404);
     try{return json(await translations(development,language));}
     catch{return json({error:'Listing translation is temporarily unavailable.'},503);}
    }
    if(id&&parts[1]==='pdf'&&method==='GET'){const file=await brochures.pdf(id,check);return new Response(file.bytes,{headers:{'Content-Type':'application/pdf','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Disposition':'inline; filename="'+file.filename+'"'}});}
    if(id&&parts.length===1&&method==='DELETE')return json(await brochures.remove(id,check));
    if(method==='POST'&&(route==='/api/admin/brochures'||route==='/api/admin/brochure-cover')){const text=await request.text();if(Buffer.byteLength(text)>5000000)throw new AccessError('The saved brochure request is too large.',413);let body;try{body=JSON.parse(text);}catch{throw new AccessError('Send valid brochure data.');}return json(route==='/api/admin/brochure-cover'?await brochures.saveCover(body.photo,check):await brochures.save(body,check));}
    throw new AccessError('Brochure action not found.',404);
   }
   if(method==='POST'&&route==='/api/admin/login')return json({ok:true});
   if(route==='/api/admin/pending-input'||route.startsWith('/api/admin/pending-input/')){
    const check=state=>access.stock(access.current(state,actor));check(await repository.read());
    if(actor.legacy)throw new AccessError('Create a staff account to use Pending input.',409);
    const parts=route.slice('/api/admin/pending-input'.length).split('/').filter(Boolean),id=parts[0],action=parts[1];
    if(method==='GET'&&!id)return json(await pending.list(check));
    if(method==='GET'&&id&&!action)return json(await pending.get(id,check));
    if(!['POST','PUT'].includes(method))throw new AccessError('Pending input action not found.',404);
    const text=await request.text();if(Buffer.byteLength(text)>100000)throw new AccessError('Pending input exceeds the 100KB limit.',413);
    let body;try{body=JSON.parse(text);}catch{throw new AccessError('Send valid pending input data.');}
    if(method==='PUT'&&id&&!action)return json(await pending.save(id,body,check,actor));
    if(method==='POST'&&id&&action==='publish'){
     const publisher=stockRepository===repository?pending:pendingInputService(stockRepository,pendingOptions);
     return json(await publisher.publish(id,body,check,actor));
    }
    if(method==='POST'&&id&&['extract','archive'].includes(action))return json(await pending[action](id,body,check,actor));
    throw new AccessError('Pending input action not found.',404);
   }

   if(method==='GET'&&route==='/api/admin/activity'){
    const state=await repository.read();
    const acting=access.current(state,actor);
    if(!canViewTeamActivity(acting.role))throw new AccessError('Team reporting access is required.',403);
    const view=url.searchParams.get('view');
    if((view==='people'||view==='overview')&&acting.legacy)throw new AccessError('Sign in with a staff account.',401);
    if(view==='people')return json((state.users??[]).map(staffReportingIdentity));
    if(view==='overview')return json(await activityOverview(state,visitorRepository,url.searchParams));
    return json(await activityReport(state,visitorRepository,url.searchParams,{includeAccountDetails:acting.role==='admin'}));
   }
   if(method==='POST'&&route==='/api/admin/heartbeat'){if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);const s=await repository.read();const last=s.activity?.people?.[actor.id]?.lastActivityAt;if(!last||Date.now()-Date.parse(last)>=5*60000)await repository.update(state=>touchStaff(state,access.current(state,actor)));return json({ok:true});}
   if(method==='GET'&&route==='/api/admin/guide')return json(staffGuide(actor.role));
   if(method==='GET'&&route==='/api/admin/analytics'){access.admin(actor);return json(analyticsConfiguration(await repository.read(),{privateView:true}));}
   if(route==='/api/admin/drafts'){access.stock(actor);if(method==='GET')return json(((await repository.read()).drafts||[]).filter(d=>actor.role==='admin'||d.ownerId===actor.id));}
   if(method==='DELETE'&&route.startsWith('/api/admin/drafts/')){access.stock(actor);return json(await repository.update(s=>{const acting=access.current(s,actor);access.stock(acting);const id=route.slice('/api/admin/drafts/'.length),d=(s.drafts||[]).find(d=>d.id===id);if(!d)throw new AccessError('Draft not found.',404);if(acting.role!=='admin'&&d.ownerId!==actor.id)throw new AccessError('You can only remove your own drafts.',403);s.drafts=s.drafts.filter(d=>d.id!==id);recordStaff(s,acting,'draft_remove',{id,label:d.name});return {ok:true};}));}
   if(method==='GET'&&route==='/api/admin/invites')return json(await access.invites(actor));
   if(method==='DELETE'&&route.startsWith('/api/admin/invites/'))return json(await access.revokeInvite(actor,decodeURIComponent(route.slice('/api/admin/invites/'.length))));
   if(method==='GET'&&route==='/api/admin/users')return json(await access.users(actor));
   if(method==='GET'&&route==='/api/admin/collections')return json(await access.collections(actor));
   if(method==='GET'&&route==='/api/admin/developments'){const state=await repository.read(),acting=access.current(state,actor);return json(state.developments.map(d=>({...((acting.role==='broker')?publicDevelopment(d):d),canEdit:access.canEdit(acting,d)})));}
   if(method==='DELETE'&&route.startsWith('/api/admin/collections/'))return json(await access.deleteCollection(actor,decodeURIComponent(route.slice('/api/admin/collections/'.length))));
   if(method==='GET'&&route==='/api/admin/sync')return json((await repository.read()).lastSync||{syncedAt:null});
   if(method==='POST'&&(route==='/api/admin/sync'||route==='/api/admin/sync/browser')){
    access.stock(actor);
    const fromBrowser=route==='/api/admin/sync/browser';
    if(!fromBrowser&&websiteStockScanMode()==='browser')throw new AccessError('Import a saved JLL search page from Website stock updates.',409);
    const listings=fromBrowser?await readBrowserStockUpload(request):fetchListings;
    return json(await refreshPortfolio(fromBrowser?repository:stockRepository,listings,state=>{
     const acting=access.current(state,actor);
     access.stock(acting);
     recordStaff(state,acting,'stock_sync');
    },fromBrowser?'browser':'manual'));
   }
   if(method==='DELETE'&&route.startsWith('/api/admin/developments/')){
    const id=decodeURIComponent(route.slice('/api/admin/developments/'.length));
    const found=await stockRepository.update(state=>{const acting=access.current(state,actor);access.stock(acting);const target=state.developments.find(d=>d.id===id);if(target&&!access.canEdit(acting,target))throw new AccessError('You can only remove your own developments.',403);const before=state.developments.length;state.developments=state.developments.filter(d=>d.id!==id);if(target&&state.developmentReviews)state.developmentReviews=state.developmentReviews.filter(review=>review.developmentId!==id);if(target)recordStaff(state,acting,'stock_remove',{id,label:target.name});return before!==state.developments.length;});return json(found?{ok:true}:{error:'Development not found.'},found?200:404);
   }
   if(method==='GET'&&route==='/api/admin/source-review'){
    const state=await repository.read();
    const {acting,assigned}=sourceReviewAccess(state,actor,access,{readOnly:true});
    const changes=state.developments.flatMap(development=>{
     if(development.sample||(assigned&&!assigned.has(development.id)))return [];
     const fields=Object.values(development._refreshConflicts??{});
     return fields.length?[{id:development.id,name:development.name,fields}]:[];
    });
    const runs=(state.stockRefreshRuns??[]).map(run=>{
     const {at,trigger,status,changes,note,imported,skipped}=run;
     if(assigned)return {at,trigger,status,changes:changes.filter(change=>assigned.has(change.id))};
     const emailDelivery=acting.role==='admin'?stockUpdateEmailStatus(run):undefined;
     return {at,trigger,status,changes,note,imported,skipped,emailDelivery};
    });
    return json({changes,runs,...(canManagePortfolioStock(acting.role)&&{scanMode:websiteStockScanMode()}),
     ...(acting.role==='admin'&&{emailConfigured:Boolean(stockEmail?.sendExamples),stockBrowserExpiresAt:stockBrowserExpiry(state)})});
   }
   if(!['POST','PUT','PATCH'].includes(method))return json({error:'API endpoint not found.'},404);
   if(Number(request.headers.get('content-length')||0)>2_000_000)return json({error:'Import exceeds the 2MB limit.'},413);
   const text=await request.text();if(Buffer.byteLength(text)>2_000_000)return json({error:'Import exceeds the 2MB limit.'},413);
   let body;try{body=JSON.parse(text);}catch{return json({error:'Request must contain valid JSON.'},400);}
   if(method==='PUT'&&route==='/api/admin/your-first-home'){
    if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);
    return json(await repository.update(state=>{
     const user=access.current(state,actor);access.stock(user);
     const settings=updateYourFirstHome(state,body);
     updateCollectionPassword(state,settings,body.passwordAction);
     recordStaff(state,user,'collection_update',{id:settings.id,label:'Your First Home'});
     return campaignWorkspace(state,user);
    }));
   }
   if(method==='POST'&&route==='/api/admin/activity'){if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);if(!['personal_link_copy','personal_whatsapp_click','personal_email_click','collection_link_copy','collection_whatsapp_click','collection_email_click'].includes(body?.event))throw new AccessError('Unsupported staff activity.');return json(await repository.update(state=>{const acting=access.current(state,actor);let c;if(body.event.startsWith('collection_')){c=(state.collections||[]).find(c=>c.id===body.collectionId);if(!c)throw new AccessError('Collection not found.',404);if(acting.role!=='admin'&&c.ownerId!==acting.id)throw new AccessError('This collection belongs to another broker.',403);}else if(!acting.whatsapp||!acting.shareSlug)throw new AccessError('Add your WhatsApp number first.');recordStaff(state,acting,body.event,{id:c?.id||'',label:c?.title||''});return {ok:true};}));}
   if(method==='PUT'&&route==='/api/admin/analytics'){access.admin(actor);let settings;try{settings=validateAnalyticsConfiguration(body);}catch(e){throw new AccessError(e.message);}return json(await repository.update(state=>{access.admin(access.current(state,actor));state.analytics=settings;return analyticsConfiguration(state,{privateView:true});}));}
   if(method==='PUT'&&route==='/api/admin/buyer-access'){
    if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);
    return json(await repository.update(state=>{
     access.admin(access.current(state,actor));
     updateBuyerAccessSettings(state,body);
     return portfolioProtectionSettings(state);
    }));
   }
   if(method==='POST'&&route==='/api/admin/buyer-access/rotate'){
    if(actor.legacy)throw new AccessError('Sign in with a staff account.',401);
    return json(await repository.update(state=>{
     access.admin(access.current(state,actor));
     if(!state.buyerAccess?.portfolioVersion)throw new AccessError('Enable portfolio password protection first.',409);
     const broker=state.users.find(user=>user.id===body?.brokerId&&eligibleForBrokerPassword(user));
     if(!broker)throw new AccessError('Choose an active broker.',404);
     issueBrokerPassword(state,broker,true);
     return portfolioProtectionSettings(state);
    }));
   }
   if(method==='POST'&&route==='/api/admin/source-review')return json(await stockRepository.update(state=>{
    const {acting,assigned}=sourceReviewAccess(state,actor,access);
    if(assigned&&!assigned.has(body?.id))throw new AccessError('Only assigned consultants can resolve website differences for this development.',403);
    const index=state.developments.findIndex(d=>d.id===body?.id&&!d.sample);
    if(index<0)throw new AccessError('Development not found.',404);
    let next;
    try{
     next=resolveSourceField(state.developments[index],body.field,body.choice,body.version);
     validateDevelopment(next,{allowUnconfirmedPrice:next.source==='JLL website'});
    }catch(e){throw new AccessError(e.message,409);}
    state.developments[index]=next;
    recordStaff(state,acting,'stock_edit',{id:next.id,label:next.name});
    return {ok:true};
   }));
   if(method==='POST'&&route==='/api/admin/profile')return json(await access.updateProfile(actor,body));
   if(method==='POST'&&route==='/api/admin/drafts'){access.stock(actor);if(!body||typeof body.data!=='object'||!body.data)throw new AccessError('A draft needs development data.');return json(await repository.update(s=>{const acting=access.current(s,actor);access.stock(acting);s.drafts||=[];let d=body.id?s.drafts.find(d=>d.id===body.id):null;if(body.id&&!d)throw new AccessError('Draft no longer exists. Save a new draft.',404);if(d&&acting.role!=='admin'&&d.ownerId!==actor.id)throw new AccessError('You can only edit your own drafts.',403);if(!d){if(s.drafts.length>=200)throw new AccessError('Remove an old draft before adding another.');d={id:randomBytes(12).toString('hex'),ownerId:actor.id};s.drafts.push(d);}d.data=structuredClone(body.data);d.editingId=typeof body.editingId==='string'?body.editingId:null;d.name=String(body.name||'Untitled development').slice(0,100);d.updatedAt=new Date().toISOString();recordStaff(s,acting,'draft_save',{id:d.id,label:d.name});return structuredClone(d);}),201);}
   const invitationOfficeRoute=method==='POST'&&route.match(/^\/api\/admin\/invites\/([^/]+)\/office$/);
   if(invitationOfficeRoute)return json(await access.updateInviteOffice(actor,decodeURIComponent(invitationOfficeRoute[1]),body?.office));
   if(method==='POST'&&route==='/api/admin/users/invite')return json(await access.invite(actor,body),201);
   const passwordResetRoute=method==='POST'&&route.match(/^\/api\/admin\/users\/([^/]+)\/reset-password$/);
   if(passwordResetRoute)return json(await access.issuePasswordReset(actor,decodeURIComponent(passwordResetRoute[1])),201);
   // Use POST in the workspace so the JLL reverse proxy can forward account updates.
   const accountRoute=['POST','PATCH'].includes(method)&&route.match(/^\/api\/admin\/users\/([^/]+)$/);
   if(accountRoute)return json(await access.updateUser(actor,decodeURIComponent(accountRoute[1]),body));
   if(method==='POST'&&route==='/api/admin/collections')return json(await access.saveCollection(actor,body),201);
   if(method==='POST'&&/^\/api\/admin\/collections\/[^/]+$/.test(route))return json(await access.saveCollection(actor,body,decodeURIComponent(route.slice('/api/admin/collections/'.length))));
   if(method==='PUT'&&route.startsWith('/api/admin/collections/'))return json(await access.saveCollection(actor,body,decodeURIComponent(route.slice('/api/admin/collections/'.length))));
   if(method==='POST'&&route==='/api/admin/location'){access.stock(actor);try{return json(await postcodeLocation(body.postcode));}catch(e){return json({error:e.message},422);}}
   if(method==='POST'&&route==='/api/admin/parse-text'){access.stock(actor);try{return json({development:parsePastedListing(body.text,body.url||undefined),warning:'Text loaded as an unpublished draft. Complete missing fields and review all details before publishing.'});}catch(e){return json({error:e.message},422);}}
   if(method==='POST'&&route==='/api/admin/extract'){access.stock(actor);try{return json(await importForReview(body?.url,(await repository.read()).developments,{extract,fetchListings}));}catch(e){return json({error:e.message},422);}}
   if(method==='POST'&&route==='/api/admin/import'){
    access.stock(actor);const rows=body?.developments;if(!Array.isArray(rows)||!rows.length||rows.length>200)throw Error('Import 1–200 developments at a time.');
    const items=rows.map((raw,i)=>{try{return {...reviewedDevelopment(raw),id:randomBytes(12).toString('hex'),createdBy:actor.id};}catch(e){throw new AccessError(`Row ${i+1}: ${e.message}`);}});
    await stockRepository.update(state=>{const acting=access.current(state,actor);access.stock(acting);const checked=[...state.developments];for(const item of items){rejectDuplicate(checked,item);checked.push(item);}state.developments.push(...items);for(const item of items)recordStaff(state,acting,'stock_add',{id:item.id,label:item.name});});return json({created:items.length},201);
   }
   if(method==='PUT'&&route.startsWith('/api/admin/developments/')){
    const id=decodeURIComponent(route.slice('/api/admin/developments/'.length));
    const found=await stockRepository.update(state=>{
     const acting=access.current(state,actor);access.stock(acting);
     const i=state.developments.findIndex(d=>d.id===id);
     if(i<0)return false;
     const existing=state.developments[i];
     if(!access.canEdit(acting,existing))throw new AccessError('You can only edit your own developments.',403);
     const data={...reviewedDevelopment(body,{allowUnconfirmedPrice:existing.priceFrom===0}),id};
     rejectDuplicate(state.developments,data,id);
     state.developments[i]=markManualEdit(existing,data,acting);
     recordStaff(state,acting,'stock_edit',{id,label:data.name});
     return true;
    });return json(found?{ok:true}:{error:'Development not found.'},found?200:404);
   }
   return json({error:'API endpoint not found.'},404);
  }catch(e){if(e.duplicateId)return json({error:e.message,duplicateId:e.duplicateId},409);if(e instanceof BuyerAccessError)return json({error:e.message,...(e.scope?{passwordRequired:e.scope}:{})},e.status);if(e instanceof AccessError||e instanceof YourFirstHomeError)return json({error:e.message},e.status);if(e instanceof ConflictError)return json({error:e.message},409);console.error('Portfolio API request failed:',e.message);return json({error:'Unable to complete the request. Check your data or retry shortly; saved stock has been preserved.'},422);}
 };
}
