import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';
import {createNetlifyApi} from './netlify-api.mjs';import {accessService,digest} from './access.mjs';import {samples} from './model.mjs';
import {applyRegionalReviewPlan,regionalReviewPlanCoverage} from './regional-review-plan.mjs';
import {mergeSource} from './source-review.mjs';
function environment(config={}){let state={developments:structuredClone(samples),lastSync:null};const secret=randomBytes(24).toString('hex');const repository={read:async()=>structuredClone(state),update:async fn=>{const next=structuredClone(state);const result=fn(next);state=next;return result;}};const api=createNetlifyApi({repository,password:secret,...config});
 async function call(path,{body,method='GET',actor,buyerCookie,ip,origin='https://portfolio.example',csrf=true}={}){
  const headers={'Content-Type':'application/json',Origin:origin};
  const cookie=[actor?.cookie,buyerCookie].filter(Boolean).join('; ');
  if(cookie)headers.Cookie=cookie;
  if(actor&&csrf)headers['X-CSRF-Token']=actor.csrf;
  const r=await api(new Request('https://portfolio.example/api/'+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{})}),{ip});
  const data=await r.json();
  return {status:r.status,data,cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};
 }
 async function owner(){const r=await call('access/bootstrap',{method:'POST',body:{setupSecret:secret,name:'Owner',email:'owner@example.test',whatsapp:'+447900000001',password:randomBytes(18).toString('hex')}});assert.equal(r.status,200);return {cookie:r.cookie,csrf:r.data.csrf,user:r.data.user};}
 async function broker(admin,email='broker@example.test',role='broker'){const invited=await call('admin/users/invite',{method:'POST',actor:admin,body:{name:'Broker',email,role}});assert.equal(invited.status,201);const password=randomBytes(18).toString('hex');const accepted=await call('access/accept',{method:'POST',body:{token:invited.data.token,email,whatsapp:'+447900000002',password,role:'admin'}});assert.equal(accepted.status,200);return {cookie:accepted.cookie,csrf:accepted.data.csrf,user:accepted.data.user,password,email,invited};}
 return {call,owner,broker,repository,secret};}
test('designated reviewers can confirm their own assignments and admins manage assignment access',async()=>{
 const e=environment(),admin=await e.owner(),consultant=await e.broker(admin,'consultant@example.test','development_consultant');
 const other=await e.broker(admin,'other@example.test','development_consultant'),broker=await e.broker(admin);
 const path='admin/development-reviews',developmentId=samples[0].id;
 await e.repository.update(state=>{
  state.developments[0].sample=false;
  state.developments[1].sample=false;
  state.developmentReviews=[{developmentId:samples[1].id,assigneeId:broker.user.id,version:'legacy',nextReminderAt:Date.now()}];
 });
 const body={action:'assign',developmentId,assigneeId:consultant.user.id,version:null};
 assert.equal((await e.call(path)).status,401);
 assert.equal((await e.call(path,{actor:consultant,method:'POST',body})).status,403);
 assert.equal((await e.call(path,{actor:admin,method:'POST',body,csrf:false})).status,403);
 assert.equal((await e.call(path,{actor:admin,method:'POST',body:{...body,assigneeId:broker.user.id}})).status,422);
 assert.equal((await e.call(path,{actor:admin,method:'POST',body:{...body,action:'unknown'}})).status,404);
 const assignmentOverview=(await e.call(path,{actor:admin})).data;
 assert.equal(assignmentOverview.reviews[0].assigneeActive,false);
 assert.ok(assignmentOverview.consultants.some(row=>row.id===consultant.user.id));
 assert.ok(!assignmentOverview.consultants.some(row=>row.id===broker.user.id||row.id===admin.user.id));
 assert.equal((await e.call(path,{actor:broker})).status,403);
 for(const method of ['POST','PATCH']){
  assert.equal((await e.call(path,{actor:broker,method,body:{developmentId:samples[1].id,version:'legacy'}})).status,403);
 }
 assert.equal((await e.call(path,{actor:admin,method:'POST',body})).status,200);
 const assigned=(await e.call(path,{actor:consultant})).data;
 assert.equal(assigned.reviews.length,1);
 assert.equal(assigned.consultants.length,0);
 assert.equal((await e.call(path,{actor:other})).data.reviews.length,0);
 assert.ok(!(await e.call('developments')).data[0].assigneeId);
 const [firstReview]=assigned.reviews;
 const prices={action:'save-prices',developmentId,version:firstReview.version,unitPrices:{1:550000},expectedBedrooms:firstReview.development.bedrooms,expectedUnitPrices:{}};
 assert.equal((await e.call(path,{actor:other,method:'POST',body:prices})).status,403);
 assert.equal((await e.call(path,{actor:admin,method:'POST',body:{...prices,unitPrices:{}}})).status,200);
 assert.equal((await e.call(path,{actor:consultant,method:'POST',body:prices,csrf:false})).status,403);
 assert.equal((await e.call(path,{actor:consultant,method:'POST',body:prices,origin:'https://outside.example'})).status,403);
 assert.equal((await e.call(path,{actor:consultant,method:'POST',body:prices})).status,200);
 assert.equal((await e.call(path,{actor:consultant,method:'POST',body:prices})).status,409);
 const [updated]=(await e.call(path,{actor:consultant})).data.reviews;
 assert.deepEqual(updated.development.unitPrices,{1:550000});
 const confirmation={action:'confirm',developmentId,version:updated.version};
 assert.equal((await e.call(path,{actor:admin,method:'POST',body:confirmation})).status,403);
 assert.equal((await e.call(path,{actor:consultant,method:'POST',body:confirmation})).status,200);
 const [confirmed]=(await e.call(path,{actor:consultant})).data.reviews;
 assert.equal(confirmed.nextReminderAt-confirmed.lastConfirmedAt,14*86400000);
 assert.equal((await e.call(path,{actor:consultant,method:'POST',body:confirmation})).status,409);
 assert.equal((await e.call(path,{actor:admin,method:'PUT',body:{...body,assigneeId:null,version:confirmed.version}})).status,200);
 assert.equal((await e.call(path,{actor:consultant})).data.reviews.length,0);
});
test('Development consultants can activate without a buyer profile and have review-only staff access',async()=>{
 const e=environment(),admin=await e.owner(),broker=await e.broker(admin);
 const email='consultant@example.test',name='Development reviewer',role='development_consultant';
 assert.equal((await e.call('admin/users/invite',{method:'POST',actor:broker,body:{name,email,role}})).status,403);
 const invitation=await e.call('admin/users/invite',{method:'POST',actor:admin,body:{name,email,role}});
 assert.equal(invitation.status,201);
 const password=randomBytes(18).toString('hex');
 const activation=await e.call('access/accept',{method:'POST',body:{email,password,token:invitation.data.token}});
 assert.equal(activation.status,200);
 const actor={cookie:activation.cookie,csrf:activation.data.csrf};
 assert.equal(activation.data.user.role,role);
 assert.equal(activation.data.user.whatsapp,'');
 assert.equal(activation.data.user.shareSlug,'');
 assert.equal((await e.call('admin/development-reviews',{actor})).status,200);
 const guide=(await e.call('admin/guide',{actor})).data;
 assert.deepEqual(guide.chapters.map(chapter=>chapter.id),['reviews','profile']);
 for(const path of ['admin/collections','admin/brochures','admin/developments','admin/your-first-home','admin/buyer-access/mine','admin/invites']){
  assert.equal((await e.call(path,{actor})).status,403,path);
 }
 const protectedPortfolio=await e.call('admin/buyer-access',{actor:admin,method:'PUT',body:{enabled:true}});
 assert.equal(protectedPortfolio.status,200);
 assert.ok(!protectedPortfolio.data.brokers.some(row=>row.id===activation.data.user.id));
 const change=await e.call('admin/users/'+broker.user.id,{method:'PATCH',actor:admin,body:{role}});
 assert.equal(change.status,200);
 assert.equal(change.data.role,role);
 assert.equal((await e.call('access/me',{actor:broker})).status,401);
});
test('regional reviews keep grouping private and let only the assigned stock manager save valid bedroom prices',async()=>{
 const e=environment(),admin=await e.owner();
 const manager=await e.broker(admin,'manager@example.test','broker_admin');
 const other=await e.broker(admin,'other-manager@example.test','broker_admin');
 const developmentId=samples[0].id,path='admin/development-reviews';
 await e.repository.update(state=>{Object.assign(state.developments[0],{sample:false,priceFrom:0,source:'JLL website'});});
 const assignment={developmentId,assigneeId:manager.user.id,version:null,region:'East London',expectedRegion:null};
 assert.equal((await e.call(path,{actor:manager,method:'PUT',body:assignment})).status,403);
 assert.equal((await e.call(path,{actor:admin,method:'PUT',body:{...assignment,region:'North'}})).status,422);
 assert.equal((await e.call(path,{actor:admin,method:'PUT',body:assignment})).status,200);
 const [review]=(await e.call(path,{actor:manager})).data.reviews;
 assert.equal(review.development.region,'East London');
 assert.deepEqual(review.development.bedrooms,samples[0].bedrooms);
 const prices={developmentId,version:review.version,unitPrices:{1:550000},expectedBedrooms:review.development.bedrooms,expectedUnitPrices:{}};
 assert.equal((await e.call(path,{actor:other,method:'PATCH',body:prices})).status,403);
 assert.equal((await e.call(path,{actor:manager,method:'PATCH',body:{...prices,unitPrices:{9:550000}}})).status,422);
 assert.equal((await e.call(path,{actor:manager,method:'PATCH',body:{...prices,expectedUnitPrices:{1:520000}}})).status,409);
 assert.equal((await e.call(path,{actor:manager,method:'PATCH',body:prices})).status,200);
 assert.equal((await e.call(path,{actor:manager,method:'PATCH',body:prices})).status,409);
 const [updated]=(await e.call(path,{actor:manager})).data.reviews;
 assert.equal(updated.nextReminderAt,review.nextReminderAt);
 const publicListing=(await e.call('developments')).data[0];
 assert.deepEqual(publicListing.unitPrices,{1:550000});
 assert.equal(publicListing.priceFrom,0);
 assert.ok(!('region' in publicListing)&&!('_reviewRegion' in publicListing));
});
test('two assigned broker admins can review and edit the same stock without losing each other’s prices',async()=>{
 const e=environment(),admin=await e.owner();
 const first=await e.broker(admin,'first@example.test','broker_admin'),second=await e.broker(admin,'second@example.test','broker_admin');
 const path='admin/development-reviews',developmentId=samples[0].id;
 await e.repository.update(state=>{state.developments[0].sample=false;});
 const saveAssignment=body=>e.call(path,{actor:admin,method:'PUT',body:{developmentId,...body}});
 const reviewFor=async actor=>(await e.call(path,{actor})).data.reviews[0];
 assert.equal((await saveAssignment({assigneeId:first.user.id,version:null})).status,200);
 const previous=await reviewFor(first);
 assert.equal((await saveAssignment({
  assigneeIds:[first.user.id,second.user.id],expectedAssignments:{[first.user.id]:previous.version},region:'East London',expectedRegion:null,
 })).status,200);
 const prices=(actor,review,unitPrices)=>e.call(path,{actor,method:'PATCH',body:{
  developmentId,version:review.version,unitPrices,expectedBedrooms:review.development.bedrooms,expectedUnitPrices:review.development.unitPrices,
 }});
 const [firstReview,secondReview]=await Promise.all([reviewFor(first),reviewFor(second)]);
 assert.equal(firstReview.version,previous.version);
 assert.equal(firstReview.development.id,secondReview.development.id);
 assert.equal((await saveAssignment({assigneeId:null,version:firstReview.version})).status,409);
 assert.equal((await prices(first,firstReview,{1:600000})).status,200);
 assert.equal((await prices(second,secondReview,{2:800000})).status,409);
 const refreshed=await reviewFor(second);
 assert.equal((await prices(second,refreshed,{...refreshed.development.unitPrices,2:800000})).status,200);
 const latest=await reviewFor(second);
 assert.deepEqual(latest.development.unitPrices,{1:600000,2:800000});
 assert.equal((await e.call(path,{actor:second,method:'POST',body:{developmentId,version:latest.version}})).status,200);
 assert.ok((await reviewFor(second)).lastConfirmedAt);
 assert.equal((await reviewFor(first)).lastConfirmedAt,undefined);
});
test('reviewers can remove an unavailable bedroom type without leaving an obsolete price',async()=>{
 const e=environment(),admin=await e.owner();
 const consultant=await e.broker(admin,'consultant@example.test','development_consultant');
 const manager=await e.broker(admin,'manager@example.test','broker_admin');
 const path='admin/development-reviews',developmentId=samples[0].id;
 const oldPrices={1:600000,2:800000,4:500000};
 const source={bedrooms:[1,2,4],unitPrices:oldPrices,priceFrom:500000};
 await e.repository.update(state=>Object.assign(state.developments[0],{...source,sample:false,_sourceSnapshot:source}));
 const assign=await e.call(path,{actor:admin,method:'PUT',body:{
  developmentId,assigneeIds:[consultant.user.id,manager.user.id],expectedAssignments:{},region:'PCL',expectedRegion:null,
 }});
 assert.equal(assign.status,200);
 const reviewFor=async actor=>(await e.call(path,{actor})).data.reviews[0];
 const save=(actor,review,removeBedrooms,unitPrices)=>e.call(path,{actor,method:'POST',body:{
  action:'save-prices',developmentId,version:review.version,expectedBedrooms:review.development.bedrooms,
  expectedUnitPrices:review.development.unitPrices,removeBedrooms,unitPrices,
 }});
 const [first,second]=await Promise.all([reviewFor(consultant),reviewFor(manager)]);
 assert.equal((await save(consultant,first,[4],oldPrices)).status,422);
 assert.equal((await save(consultant,first,[4],{1:600000,2:800000})).status,200);
 assert.equal((await save(manager,second,[1],{2:850000,4:500000})).status,409);
 const refreshed=await reviewFor(manager);
 assert.deepEqual(refreshed.development.bedrooms,[1,2]);
 assert.deepEqual(refreshed.development.unitPrices,{1:600000,2:800000});
 assert.equal(refreshed.nextReminderAt,second.nextReminderAt);
 const afterRemoval=(await e.call('developments')).data.find(row=>row.id===developmentId);
 assert.equal(afterRemoval.priceFrom,600000);
 assert.equal((await save(manager,refreshed,[1],{})).status,200);
 const onlyType=await reviewFor(manager);
 assert.equal((await save(admin,onlyType,[2],{})).status,422);
 const updatedRecord=(await e.repository.read()).developments[0];
 assert.equal(updatedRecord.priceFrom,0);
 const merged=mergeSource(updatedRecord,{...samples[0],...source});
 assert.deepEqual(merged.bedrooms,[2]);
 assert.ok(!Object.hasOwn(merged.unitPrices,'4'));
 assert.equal((await save(admin,onlyType,[],{2:850000})).status,200);
 assert.deepEqual((await reviewFor(consultant)).development.unitPrices,{2:850000});
});
test('assigned consultants can add a studio and resolve a website conflict without seeing other assignments',async()=>{
 const raw=id=>({id,city:'London',tenureType:['sale'],isNewDevelopment:true,title:id,
  developmentHeadline:id+', Angel',postcode:'N1 7AA',lat:51.53,lng:-.1,price:{minAmount:600000,currencyCode:'GBP'},
  rooms:{bedrooms:['1 Bed','2 Bed','3 Bed']},description:'New London homes.',images:['https://example.test/original.jpg'],
  amenities:['Garden'],pageUrl:'/sale-development/'+id});
 const own=raw('Green Residence'),other={...raw('Park Residence'),postcode:'N1 7AB',lat:51.531};
 const e=environment({fetchListings:async()=>[own,other]});
 const admin=await e.owner();
 const consultant=await e.broker(admin,'studio-review@example.test','development_consultant');
 const otherConsultant=await e.broker(admin,'other-review@example.test','development_consultant');
 const reviews='admin/development-reviews',website='admin/source-review',developmentId='jll-'+own.id;
 const scan=()=>e.call('admin/sync',{actor:admin,method:'POST',body:{}});
 assert.equal((await scan()).status,200);
 assert.equal((await e.call(reviews,{actor:admin,method:'PUT',body:{
  developmentId,assigneeId:consultant.user.id,version:null,
 }})).status,200);
 const {data:{reviews:[review]}}=await e.call(reviews,{actor:consultant});
 const prices={action:'save-prices',developmentId,version:review.version,expectedBedrooms:[1,2,3],expectedUnitPrices:{},unitPrices:{0:450000}};
 assert.equal((await e.call(reviews,{actor:consultant,method:'POST',body:{...prices,addBedrooms:[0,2]}})).status,422);
 assert.equal((await e.call(reviews,{actor:consultant,method:'POST',body:{...prices,addBedrooms:[0,4]}})).status,200);
 assert.equal((await e.call(reviews,{actor:consultant,method:'POST',body:{...prices,addBedrooms:[0]}})).status,409);
 own.description='Updated sales copy.';
 own.images=['https://example.test/updated.jpg'];
 const otherRecord=(await e.call('admin/developments',{actor:admin})).data.find(row=>row.id==='jll-'+other.id);
 assert.equal((await e.call('admin/developments/'+otherRecord.id,{actor:admin,method:'PUT',body:{...otherRecord,priceFrom:800000}})).status,200);
 assert.equal((await scan()).status,200);
 let published=(await e.call('developments')).data.find(row=>row.id===developmentId);
 assert.deepEqual(published.bedrooms,[0,1,2,3,4]);
 assert.equal(published.unitPrices['0'],450000);
 assert.equal(published.description,own.description);
 assert.deepEqual(published.images,own.images);
 const {data:scope}=await e.call(website,{actor:consultant});
 assert.deepEqual(scope.changes.map(change=>change.id),[developmentId]);
 const update=scope.runs[0].changes.find(change=>change.id===developmentId);
 assert.ok(update.updated.includes('description')&&update.updated.includes('images'));
 assert.ok(update.review.includes('bedrooms'));
 assert.ok(scope.runs.every(run=>run.changes.every(change=>change.id===developmentId)));
 assert.equal((await e.call(website,{actor:admin})).data.changes.length,2);
 const conflict=scope.changes[0].fields.find(field=>field.field==='bedrooms');
 const decision={id:developmentId,field:'bedrooms',version:conflict.version,choice:'website'};
 assert.equal((await e.call(website,{actor:otherConsultant,method:'POST',body:decision})).status,403);
 assert.equal((await e.call(website,{actor:consultant,method:'POST',body:decision})).status,200);
 published=(await e.call('developments')).data.find(row=>row.id===developmentId);
 assert.deepEqual(published.bedrooms,[1,2,3]);
 assert.deepEqual(published.unitPrices,{});
});

test('office assignments follow staff invitations and reports distinguish APAC from UK APAC',async()=>{
 const e=environment(),admin=await e.owner();
 const manager=await e.broker(admin,'office-manager@example.test','broker_admin');
 const invite=(actor,name,email,office)=>e.call('admin/users/invite',{actor,method:'POST',body:{name,email,role:'broker',office}});
 assert.equal((await invite(manager,'Blocked','blocked-office@example.test','singapore')).status,403);
 assert.equal((await invite(admin,'Invalid','invalid-office@example.test','london')).status,422);
 const sg=await invite(admin,'APAC broker','apac@example.test','singapore');
 const uk=await invite(admin,'UK APAC broker','uk-apac@example.test','uk-apac');
 assert.equal(sg.status,201);
 assert.equal(uk.status,201);
 const pendingOffice='admin/invites/'+sg.data.id+'/office';
 assert.equal((await e.call(pendingOffice,{actor:manager,method:'POST',body:{office:'beijing'}})).status,403);
 assert.equal((await e.call(pendingOffice,{actor:admin,method:'POST',body:{office:'hong-kong'}})).status,200);
 const accept=invitation=>e.call('access/accept',{method:'POST',body:{
  email:invitation.data.email,token:invitation.data.token,password:randomBytes(18).toString('hex'),
  whatsapp:'+447900000029',office:'shanghai',
 }});
 const apac=await accept(sg),london=await accept(uk);
 assert.equal(apac.data.user.office,'hong-kong');
 assert.equal(london.data.user.office,'uk-apac');
 const report=office=>e.call('admin/activity?office='+office,{actor:admin});
 assert.deepEqual((await report('apac')).data.rows.map(row=>row.id),[apac.data.user.id]);
 assert.deepEqual((await report('hong-kong')).data.rows.map(row=>row.id),[apac.data.user.id]);
 assert.deepEqual((await report('uk-apac')).data.rows.map(row=>row.id),[london.data.user.id]);
 await e.call('admin/users/'+manager.user.id,{actor:admin,method:'POST',body:{office:'uk'}});
 assert.deepEqual((await report('uk-all')).data.rows.map(row=>row.id),[manager.user.id,london.data.user.id]);
 assert.deepEqual((await report('apac')).data.rows.map(row=>row.id),[apac.data.user.id]);
 assert.equal((await report('invalid')).status,422);
 const update=await e.call('admin/users/'+apac.data.user.id,{actor:admin,method:'POST',body:{office:'beijing'}});
 assert.equal(update.status,200);
 const me=await e.call('access/me',{actor:{cookie:apac.cookie,csrf:apac.data.csrf}});
 assert.equal(me.data.user.office,'beijing');
 const summary=(await e.call('admin/activity?view=overview',{actor:admin})).data;
 assert.equal(summary.staff.find(user=>user.id===apac.data.user.id).office,'beijing');
});

test('Portfolio lead has full team reporting and read-only review access',async()=>{
 const e=environment(),admin=await e.owner();
 const leader=await e.broker(admin,'team-lead@example.test','portfolio_lead');
 const reviewer=await e.broker(admin,'reviewer@example.test','development_consultant');
 const developmentId=samples[0].id, reviewPath='admin/development-reviews';
 await e.repository.update(state=>{
  state.developments[0].sample=false;
  state.collections=[{id:'private-map',slug:'private-map',title:'Private buyer name',ownerId:admin.user.id,developmentIds:[developmentId]}];
  state.developmentReviews=[{developmentId,assigneeId:reviewer.user.id,version:'assigned',nextReminderAt:Date.now()}];
 });
 const asLeader=(path,opts)=>e.call(path,{actor:leader,...opts});
 assert.equal(leader.user.whatsapp,'');
 assert.equal((await asLeader('admin/source-review')).status,200);
 const reviews=await asLeader(reviewPath);
 assert.equal(reviews.data.canViewAll,true);
 assert.equal(reviews.data.canAssign,false);
 assert.equal(reviews.data.reviews[0].assigneeId,reviewer.user.id);
 assert.equal((await asLeader(reviewPath,{method:'POST',body:{action:'confirm',developmentId,version:'assigned'}})).status,403);
 assert.equal((await asLeader(reviewPath,{method:'POST',body:{action:'assign',developmentId,assigneeId:leader.user.id}})).status,403);
 const overview=await asLeader('admin/activity?view=overview');
 assert.ok(overview.data.staff.some(row=>row.id===reviewer.user.id));
 assert.equal(overview.data.collections[0].title,'Private buyer name');
 const report=await asLeader('admin/activity');
 assert.ok(report.data.rows.some(row=>row.id===admin.user.id&&row.email===admin.user.email&&!('shareSlug' in row)));
 assert.ok(report.data.timeline.some(event=>event.event==='login'));
 assert.equal((await asLeader('admin/activity?export=timeline')).status,200);
 assert.ok((await asLeader('admin/activity?view=people')).data.some(row=>row.id===reviewer.user.id));
 for(const path of ['admin/developments','admin/collections','admin/users','admin/buyer-access','admin/analytics','admin/brochures/manage']){
  assert.equal((await asLeader(path)).status,403,path);
 }
 for(const [path,method] of [['admin/import','POST'],['admin/sync','POST'],['admin/developments/'+developmentId,'PUT'],['admin/developments/'+developmentId,'DELETE'],['admin/source-review','POST']]){
  assert.equal((await asLeader(path,{method,body:{}})).status,403,path);
 }
});

test('stock alerts record meaningful edits and the admin can send both example types',async()=>{
 const fakeDelivery=[];
 const stockEmail={from:'portfolio@example.test',to:'alerts@example.test',sendExamples:async(id,messages)=>{
  fakeDelivery.push({id,messages});
  return messages.length;
 }};
 const e=environment({stockEmail}),admin=await e.owner(),broker=await e.broker(admin,'routine-broker@example.test');
 const consultant=await e.broker(admin,'stock-consultant@example.test','development_consultant');
 const developmentId=samples[0].id, reviewPath='admin/development-reviews';
 await e.repository.update(state=>{
  const d=state.developments[0];
  Object.assign(d,{sample:false,bedrooms:[1,2],unitPrices:{2:600000}});
  state.developmentReviews=[{developmentId,assigneeId:consultant.user.id,version:'assigned',nextReminderAt:Date.now()}];
 });
 const prices={action:'save-prices',developmentId,version:'assigned',expectedBedrooms:[1,2],expectedUnitPrices:{2:600000},addBedrooms:[0],unitPrices:{0:325000,2:615000}};
 assert.equal((await e.call(reviewPath,{actor:consultant,method:'POST',body:prices})).status,200);
 const changed=await e.repository.read();
 const [job]=changed.staffStockMail;
 assert.equal(job.to,'alerts@example.test');
 assert.equal(job.staffName,consultant.user.name);
 assert.equal(job.changes[0].id,developmentId);
 assert.ok(job.changes[0].details.includes('Studio: Unconfirmed → £325,000'));
 assert.ok(job.changes[0].details.includes('2-bed: £600,000 → £615,000'));
 const version=changed.developmentReviews[0].version;
 assert.equal((await e.call(reviewPath,{actor:consultant,method:'POST',body:{...prices,version,addBedrooms:[],expectedBedrooms:[0,1,2],expectedUnitPrices:prices.unitPrices}})).status,200);
 assert.equal((await e.call(reviewPath,{actor:consultant,method:'POST',body:{action:'confirm',version,developmentId}})).status,200);
 assert.equal((await e.call('admin/collections',{actor:broker,method:'POST',body:{title:'Routine collection',developmentIds:[developmentId]}})).status,201);
 assert.equal((await e.repository.read()).staffStockMail.length,1);
 const examplePath='admin/stock-email/examples';
 const body={additionalEmail:'test@example.test',requestId:'12345678-0000-0000-0000-000000000000'};
 assert.equal((await e.call(examplePath,{actor:broker,method:'POST',body})).status,403);
 assert.equal((await e.call(examplePath,{actor:consultant,method:'POST',body})).status,403);
 assert.deepEqual((await e.call(examplePath,{actor:admin,method:'POST',body})).data,{sent:4});
 const [delivery]=fakeDelivery;
 assert.deepEqual(delivery.messages.map(message=>message.to),['alerts@example.test','alerts@example.test','test@example.test','test@example.test']);
 assert.ok(delivery.messages.every(message=>message.subject.startsWith('[TEST] ')&&message.text.startsWith('Example only.')));
 assert.match(delivery.messages[1].subject,/stock digest/);
 assert.match(delivery.messages[1].text,/Example Gardens[\s\S]*Example development consultant[\s\S]*Example stock manager/);
 assert.equal((await e.repository.read()).staffStockMail.length,1);
});

test('regional rollouts add colleagues to current published stock and preserve existing reviews',async()=>{
 const e=environment(),admin=await e.owner(),path='admin/development-reviews';
 const existing=await e.broker(admin,'existing@example.test','broker_admin');
 const colleague=await e.broker(admin,'colleague@example.test','development_consultant');
 const pclIds=samples.slice(0,2).map(item=>item.id);
 await e.repository.update(state=>{
  for(let i=0;i<2;i++) Object.assign(state.developments[i],{sample:false,_reviewRegion:'PCL'});
  Object.assign(state.developments[2],{sample:false,_reviewRegion:'Core'});
  state.developments[3]._reviewRegion='PCL';
 });
 const assign={action:'assign',developmentId:pclIds[0],assigneeIds:[existing.user.id],expectedAssignments:{}};
 assert.equal((await e.call(path,{actor:admin,method:'POST',body:assign})).status,200);
 const previous=(await e.call(path,{actor:existing})).data.reviews[0];
 const plan=(consultants,extraGroups=[])=>JSON.stringify({revision:1,groups:[
  {region:'PCL',allInRegion:true,consultants},
  ...extraGroups,
 ]});
 await assert.rejects(applyRegionalReviewPlan(e.repository,plan(['existing','missing'])),/distinct, active review account/);
 await assert.rejects(applyRegionalReviewPlan(e.repository,plan(['colleague'],[
  {region:'Core',consultants:['colleague'],developmentIds:[pclIds[0]]},
 ])),/distinct sets/);
 assert.equal((await e.call(path,{actor:colleague})).data.reviews.length,0);
 assert.equal((await e.call(path,{actor:existing})).data.reviews.length,1);
 const valid=plan(['existing','colleague']);
 const result=await applyRegionalReviewPlan(e.repository,valid);
 assert.equal(result[0].count,2);
 assert.equal(await applyRegionalReviewPlan(e.repository,valid),null);
 const current=(await e.call(path,{actor:admin})).data.reviews;
 assert.deepEqual([...new Set(current.map(review=>review.development.id))],pclIds);
 assert.equal(current.find(review=>review.assigneeId===existing.user.id&&review.development.id===pclIds[0]).version,previous.version);
 assert.deepEqual(regionalReviewPlanCoverage(await e.repository.read(),valid)[0],{
  region:'PCL',expected:2,grouped:2,consultants:[
   {name:'existing',matched:true,count:2,queued:0},
   {name:'colleague',matched:true,count:2,queued:0},
  ],
 });
});
test('reviews queued for a matching broker-admin invitation appear on account activation',async()=>{
 const e=environment(),admin=await e.owner(),path='admin/development-reviews';
 const developmentId=samples[0].id,email='morgan.river-test@example.test';
 await e.repository.update(state=>{state.developments[0].sample=false;});
 const invitation=await e.call('admin/users/invite',{actor:admin,method:'POST',body:{email,name:'Morgan River Test',role:'broker_admin'}});
 assert.equal(invitation.status,201);
 const other=await e.call('admin/users/invite',{actor:admin,method:'POST',body:{email:'morgan.river-test@other.example.test',name:'Morgan River Test',role:'broker_admin'}});
 assert.equal(other.status,201);
 const plan=JSON.stringify({revision:1,groups:[
  {region:'East London',consultants:[email,'Unmatched'],developmentIds:[developmentId]},
 ]});
 const rollout=await applyRegionalReviewPlan(e.repository,plan);
 assert.deepEqual(rollout[0].pending,[email]);
 assert.deepEqual(rollout[0].unavailable,['Unmatched']);
 assert.equal((await e.repository.read()).invites.find(item=>item.id===other.data.id)._reviewDevelopments,undefined);
 assert.equal(regionalReviewPlanCoverage(await e.repository.read(),plan)[0].consultants[0].queued,1);
 assert.equal((await e.call(path,{actor:admin})).data.reviews.length,0);
 const accepted=await e.call('access/accept',{method:'POST',body:{token:invitation.data.token,email,whatsapp:'+447900000002',password:randomBytes(18).toString('hex')}});
 assert.equal(accepted.status,200);
 const actor={cookie:accepted.cookie,csrf:accepted.data.csrf};
 const [review]=(await e.call(path,{actor})).data.reviews;
 assert.equal(review.development.id,developmentId);
 assert.equal(review.development.region,'East London');
 assert.equal(regionalReviewPlanCoverage(await e.repository.read(),plan)[0].consultants[0].count,1);
});
test('owner setup needs the server secret, is one-time, and shared-secret access stops after setup',async()=>{const e=environment();assert.equal((await e.call('access/bootstrap',{method:'POST',body:{setupSecret:'wrong'}})).status,401);const admin=await e.owner();assert.equal(admin.user.role,'admin');assert.equal((await e.call('access/bootstrap',{method:'POST',body:{setupSecret:e.secret,name:'Other',email:'other@example.test',password:randomBytes(18).toString('hex')}})).status,409);const legacyApi=createNetlifyApi({repository:e.repository,password:e.secret});const r=await legacyApi(new Request('https://portfolio.example/api/admin/users',{headers:{Authorization:'Bearer '+e.secret}}));assert.equal(r.status,401);});
test('staff sessions are HttpOnly, Secure, same-site, CSRF protected and revoked on logout',async()=>{const e=environment();const admin=await e.owner();const status=await e.call('access/me',{actor:admin});assert.equal(status.status,200);assert.equal(status.data.user.email,'owner@example.test');assert.equal('token' in status.data,false);assert.equal((await e.call('admin/collections',{method:'POST',actor:admin,csrf:false,body:{title:'Homes',developmentIds:[samples[0].id]}})).status,403);assert.equal((await e.call('admin/collections',{method:'POST',actor:admin,origin:'https://evil.example',body:{title:'Homes',developmentIds:[samples[0].id]}})).status,403);const logout=await e.call('access/logout',{method:'POST',actor:admin});assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/HttpOnly/);assert.match(logout.headers.get('set-cookie'),/Secure/);assert.match(logout.headers.get('set-cookie'),/SameSite=Strict/);assert.equal((await e.call('access/me',{actor:admin})).status,401);});
test('regular brokers cannot change stock, sync, extract, manage staff or assign elevated roles',async()=>{
 const e=environment(),admin=await e.owner(),broker=await e.broker(admin);assert.equal(broker.user.role,'broker');
 assert.equal((await e.call('admin/users',{actor:broker})).status,403);assert.equal((await e.call('admin/invites',{actor:broker})).status,200);
 for(const [path,body,method]of [['admin/sync',{},'POST'],['admin/extract',{url:'https://example.com/home'},'POST'],['admin/import',{developments:[samples[0]]},'POST'],['admin/developments/'+samples[0].id,samples[0],'PUT'],['admin/developments/'+samples[0].id,undefined,'DELETE'],['admin/users/'+admin.user.id,{role:'admin'},'PATCH']])assert.equal((await e.call(path,{method,actor:broker,body})).status,403);
 assert.ok((await e.call('admin/developments',{actor:broker})).data.every(d=>!d.canEdit));
 for(const role of ['admin','broker_admin'])assert.equal((await e.call('admin/users/invite',{method:'POST',actor:broker,body:{name:'Escalation',email:'elevated@example.test',role}})).status,403);
 assert.equal((await e.call('admin/users/invite',{method:'POST',actor:broker,body:{name:'Reset owner',email:'owner@example.test',role:'broker'}})).status,403);
 const invitation=await e.call('admin/users/invite',{method:'POST',actor:broker,body:{name:'New broker',email:'newbroker@example.test',role:'broker'}});assert.equal(invitation.status,201);
 const accepted=await e.call('access/accept',{method:'POST',body:{token:invitation.data.token,email:'newbroker@example.test',whatsapp:'+447900000003',password:randomBytes(18).toString('hex'),role:'admin'}});assert.equal(accepted.status,200);assert.equal(accepted.data.user.role,'broker');
 assert.ok((await e.call('developments')).data.every(d=>!('createdBy' in d)));
});
test('broker admins manage shared stock but cannot administer accounts or other brokers collections',async()=>{
 const e=environment(),admin=await e.owner(),manager=await e.broker(admin,'manager@example.test','broker_admin'),broker=await e.broker(admin);
 assert.equal(manager.user.role,'broker_admin');assert.ok((await e.call('admin/developments',{actor:manager})).data.every(d=>d.canEdit));
 assert.equal((await e.call('admin/import',{method:'POST',actor:manager,body:{developments:[{...samples[0],name:'New stock'}]}})).status,201);
 assert.equal((await e.call('admin/developments/'+samples[0].id,{method:'PUT',actor:manager,body:{...samples[0],priceFrom:800000}})).status,200);
 assert.equal((await e.call('admin/developments/'+samples[0].id,{method:'DELETE',actor:manager})).status,200);
 assert.equal((await e.call('admin/users',{actor:manager})).status,403);assert.equal((await e.call('admin/users/'+broker.user.id,{method:'PATCH',actor:manager,body:{role:'broker_admin'}})).status,403);
 const collection=await e.call('admin/collections',{method:'POST',actor:broker,body:{title:'Private staff collection',developmentIds:[samples[1].id]}});
 assert.equal((await e.call('admin/collections/'+collection.data.id,{method:'DELETE',actor:manager})).status,403);
});
test('non-admin invitations cannot replace pending invitations and fail when their issuer loses access',async()=>{
 const e=environment(),admin=await e.owner(),a=await e.broker(admin),b=await e.broker(admin,'b@example.test');
 const pending=await e.call('admin/users/invite',{method:'POST',actor:admin,body:{name:'Marketing',email:'marketing@example.test',role:'admin'}});
 assert.equal((await e.call('admin/users/invite',{method:'POST',actor:a,body:{name:'Hijack',email:'marketing@example.test',role:'broker'}})).status,403);
 assert.equal((await e.call('admin/invites/'+pending.data.id,{method:'DELETE',actor:a})).status,403);
 assert.equal((await e.call('admin/invites',{actor:a})).data.length,0);
 const own=await e.call('admin/users/invite',{method:'POST',actor:a,body:{name:'Colleague',email:'colleague@example.test',role:'broker'}});
 assert.equal((await e.call('admin/invites/'+own.data.id,{method:'DELETE',actor:b})).status,403);
 await e.call('admin/users/'+a.user.id,{method:'PATCH',actor:admin,body:{active:false}});
 assert.equal((await e.call('access/accept',{method:'POST',body:{token:own.data.token,password:randomBytes(18).toString('hex')}})).status,410);await e.call('admin/users/'+a.user.id,{method:'PATCH',actor:admin,body:{active:true}});assert.equal((await e.call('access/accept',{method:'POST',body:{token:own.data.token,password:randomBytes(18).toString('hex')}})).status,410);
});
test('collections enforce ownership, validate stock, and expose only buyer-safe metadata',async()=>{const e=environment(),admin=await e.owner(),a=await e.broker(admin),b=await e.broker(admin,'other@example.test');const ids=samples.slice(0,3).map(d=>d.id);const created=await e.call('admin/collections',{method:'POST',actor:a,body:{title:'Three homes',developmentIds:ids,ownerId:admin.user.id}});assert.equal(created.status,201);assert.equal(created.data.ownerId,a.user.id);assert.equal((await e.call('admin/collections/'+created.data.id,{method:'PUT',actor:b,body:{title:'Hijacked',developmentIds:ids}})).status,403);assert.equal((await e.call('admin/collections/'+created.data.id,{method:'DELETE',actor:b})).status,403);assert.equal((await e.call('admin/collections',{method:'POST',actor:a,body:{title:'Missing',developmentIds:['does-not-exist']}})).status,422);const shared=await e.call('collections/'+created.data.slug);assert.equal(shared.status,200);assert.deepEqual(shared.data.developmentIds,ids);assert.equal(shared.data.brokerName,a.user.name);assert.equal('email' in shared.data,false);assert.equal('ownerId' in shared.data,false);assert.equal((await e.call('admin/collections',{actor:b})).data.length,0);await e.call('admin/users/'+a.user.id,{method:'PATCH',actor:admin,body:{active:false}});assert.equal((await e.call('collections/'+created.data.slug)).status,404);assert.equal((await e.call('access/me',{actor:a})).status,401);});
test('admins can bulk-delete across brokers and invalidate the selected collection links', async () => {
 const e = environment(), admin = await e.owner(), broker = await e.broker(admin);
 const brokerAdmin = await e.broker(admin, 'broker-admin@example.test', 'broker_admin');
 const collections = 'admin/collections', route = collections + '/bulk-delete';
 const developmentIds = [samples[0].id];
 async function save(actor, title) {
  const response = await e.call(collections, {actor, method: 'POST', body: {title, developmentIds}});
  assert.equal(response.status, 201);
  return response.data;
 }
 const a = await save(broker, 'Canary Wharf picks');
 const b = await save(brokerAdmin, 'Central London picks');
 const keep = await save(admin, 'Collection to keep');
 await e.repository.update(state => state.collections.push({...a, id: 'campaign', slug: 'your-first-home'}));
 const visible = (await e.call(collections, {actor: admin})).data;
 assert.deepEqual(visible.map(row => [row.ownerId, row.ownerName]), [[broker.user.id, broker.user.name], [brokerAdmin.user.id, brokerAdmin.user.name], [admin.user.id, admin.user.name]]);
 assert.deepEqual((await e.call(collections, {actor: brokerAdmin})).data.map(row => row.id), [b.id]);
 const ids = [a.id, b.id];
 const remove = (actor, selection = ids, more = {}) => e.call(route, {actor, method: 'POST', body: {ids: selection}, ...more});
 assert.equal((await remove(undefined)).status, 401);
 assert.equal((await remove(broker, [a.id])).status, 403);
 assert.equal((await remove(brokerAdmin, [b.id])).status, 403);
 assert.equal((await remove(admin, ids, {csrf: false})).status, 403);
 assert.equal((await remove(admin, ids, {origin: 'https://outside.example'})).status, 403);
 assert.equal((await remove(admin, [])).status, 422);
 assert.equal((await remove(admin, [...ids, 'campaign'])).status, 409);
 assert.equal((await e.call('collections/' + a.slug)).status, 200);
 assert.deepEqual((await remove(admin, [...ids, b.id])).data, {removedIds: ids});
 assert.deepEqual((await remove(admin)).data, {removedIds: []});
 assert.equal((await e.call('collections/' + a.slug)).status, 404);
 assert.equal((await e.call('collections/' + b.slug)).status, 404);
 assert.equal((await e.call('collections/' + keep.slug)).status, 200);
 assert.deepEqual((await e.call(collections, {actor: admin})).data.map(row => row.id), [keep.id]);
 assert.equal((await e.repository.read()).activity.people[admin.user.id].counts.collection_delete, 2);
});
test('admin role changes revoke existing sessions and the last active admin cannot be removed',async()=>{const e=environment(),admin=await e.owner();assert.equal((await e.call('admin/users/'+admin.user.id,{method:'PATCH',actor:admin,body:{role:'broker'}})).status,422);assert.equal((await e.call('admin/users/'+admin.user.id,{method:'PATCH',actor:admin,body:{active:false}})).status,422);const broker=await e.broker(admin);assert.equal((await e.call('admin/users/'+broker.user.id,{method:'PATCH',actor:admin,body:{role:'admin'}})).status,200);assert.equal((await e.call('admin/users',{actor:broker})).status,401);const logged=await e.call('access/login',{method:'POST',body:{email:broker.email,password:broker.password}});assert.equal(logged.status,200);assert.equal(logged.data.user.role,'admin');assert.match(logged.headers.get('set-cookie'),/HttpOnly/);});
test('invitations are single-use, revocable, and never expose hashes or passwords',async()=>{const e=environment(),admin=await e.owner(),broker=await e.broker(admin);assert.equal((await e.call('access/accept',{method:'POST',body:{token:broker.invited.data.token,password:randomBytes(18).toString('hex')}})).status,410);const invitation=await e.call('admin/users/invite',{method:'POST',actor:admin,body:{name:'Pending',email:'pending@example.test',role:'broker'}});const pending=(await e.call('admin/invites',{actor:admin})).data;assert.equal(pending.length,1);assert.equal('tokenHash' in pending[0],false);assert.equal('token' in pending[0],false);await e.call('admin/invites/'+invitation.data.id,{method:'DELETE',actor:admin});assert.equal((await e.call('access/accept',{method:'POST',body:{token:invitation.data.token,password:randomBytes(18).toString('hex')}})).status,410);const users=(await e.call('admin/users',{actor:admin})).data;assert.ok(users.every(u=>!('passwordHash' in u)));const state=await e.repository.read();assert.ok(state.users.every(u=>u.passwordHash.startsWith('scrypt-v1:')));assert.ok(state.sessions.every(s=>typeof s.tokenHash==='string'&&!('token' in s)));});
test('login failures lock the account temporarily and invalid tokens do not grant access',async()=>{const e=environment(),admin=await e.owner(),broker=await e.broker(admin);for(let i=0;i<5;i++)assert.equal((await e.call('access/login',{method:'POST',body:{email:broker.email,password:'wrong'}})).status,401);assert.equal((await e.call('access/login',{method:'POST',body:{email:broker.email,password:broker.password}})).status,429);assert.equal((await e.call('access/me',{actor:{cookie:'jll_session=forged',csrf:'forged'}})).status,401);});
test('expired invitations fail and stale actor permissions are rechecked during writes',async()=>{const e=environment(),admin=await e.owner();let time=Date.now();const access=accessService(e.repository,e.secret,{now:()=>time});const request=new Request('https://portfolio.example/api/admin/users',{headers:{Cookie:admin.cookie}});const actor=await access.authenticate(request);const invited=await access.invite(actor,{name:'Expiry',email:'expires@example.test',role:'broker'});time+=8*24*3600000;await assert.rejects(access.accept({token:invited.token,password:randomBytes(18).toString('hex')}),/invalid or expired/);const s=await e.repository.read();await e.repository.update(state=>{state.sessions=[];});await assert.rejects(access.saveCollection(actor,{title:'Stale',developmentIds:[samples[0].id]}),/session has ended/);assert.equal(s.collections?.length||0,0);});

test('an admin can issue a one-use password reset without changing the account profile or buyer links',async()=>{
 const e=environment(),admin=await e.owner(),broker=await e.broker(admin,'recover@example.test','broker_admin');
 const profile=(await e.call('admin/profile',{method:'POST',actor:broker,body:{wechatId:'test_broker',jobTitle:'Sales consultant'}})).data;
 const collection=(await e.call('admin/collections',{method:'POST',actor:broker,body:{title:'Saved selection',developmentIds:[samples[0].id]}})).data;
 const path='admin/users/'+broker.user.id+'/reset-password';
 const issue=actor=>e.call(path,{method:'POST',actor,body:{}});
 assert.equal((await issue(broker)).status,403);
 assert.equal((await e.call(path,{method:'POST',actor:admin,csrf:false,body:{}})).status,403);
 const previous=await issue(admin);
 const latest=await issue(admin);
 assert.equal(previous.status,201);
 assert.equal(latest.status,201);
 assert.ok(latest.data.expiresAt>Date.now());
 assert.equal((await e.call('access/me',{actor:broker})).status,200);
 const privateUsers=await e.call('admin/users',{actor:admin});
 assert.ok(!JSON.stringify(privateUsers.data).includes(latest.data.token));
 assert.ok(!('_passwordReset' in privateUsers.data.find(user=>user.id===broker.user.id)));
 const password=randomBytes(18).toString('hex');
 const redeem=(token,email=broker.email)=>e.call('access/reset-password',{method:'POST',body:{token,email,password,whatsapp:'+447900000099',role:'admin'}});
 assert.equal((await redeem(previous.data.token)).status,410);
 assert.equal((await redeem(latest.data.token,'other@example.test')).status,410);
 const result=await redeem(latest.data.token);
 assert.equal(result.status,200);
 assert.deepEqual(result.data.user,profile);
 assert.match(result.headers.get('set-cookie'),/HttpOnly.*Secure/);
 assert.equal((await e.call('access/me',{actor:broker})).status,401);
 assert.equal((await redeem(latest.data.token)).status,410);
 assert.equal((await e.call('access/login',{method:'POST',body:{email:broker.email,password:broker.password}})).status,401);
 assert.equal((await e.call('access/login',{method:'POST',body:{email:broker.email,password}})).status,200);
 assert.equal((await e.call('collections/'+collection.slug)).data.broker.slug,broker.user.shareSlug);
});

test('password reset links expire and cannot restore disabled access',async()=>{
 const e=environment(),admin=await e.owner(),broker=await e.broker(admin);
 let time=Date.now();
 const access=accessService(e.repository,e.secret,{now:()=>time});
 const actor=await access.authenticate(new Request('https://portfolio.example/api/admin/users',{headers:{Cookie:admin.cookie}}));
 const expired=await access.issuePasswordReset(actor,broker.user.id);
 time=expired.expiresAt;
 const password=randomBytes(18).toString('hex');
 await assert.rejects(access.resetPassword({token:expired.token,email:broker.email,password}),error=>error.status===410);
 const path='admin/users/'+broker.user.id;
 const reset=await e.call(path+'/reset-password',{method:'POST',actor:admin,body:{}});
 assert.equal((await e.call(path,{method:'POST',actor:admin,body:{active:false}})).status,200);
 assert.equal((await e.call(path+'/reset-password',{method:'POST',actor:admin,body:{}})).status,409);
 assert.equal((await e.call(path,{method:'POST',actor:admin,body:{active:true}})).status,200);
 assert.equal((await e.call('access/reset-password',{method:'POST',body:{token:reset.data.token,email:broker.email,password}})).status,410);
});

test('website extraction creates only a review draft and publishing requires explicit confirmation',async()=>{
 const draft={...samples[0],name:'External reviewed property',_requiresReview:true};const e=environment({extract:async()=>draft}),admin=await e.owner();const before=(await e.call('developments')).data.length;
 const extracted=await e.call('admin/extract',{method:'POST',actor:admin,body:{url:'https://developer.com/home'}});assert.equal(extracted.status,200);assert.equal(extracted.data.development._requiresReview,true);assert.equal((await e.call('developments')).data.length,before);
 assert.equal((await e.call('admin/import',{method:'POST',actor:admin,body:{developments:[extracted.data.development]}})).status,422);assert.equal((await e.call('developments')).data.length,before);
 assert.equal((await e.call('admin/import',{method:'POST',actor:admin,body:{developments:[{...extracted.data.development,_reviewConfirmed:true}]}})).status,201);assert.equal((await e.call('developments')).data.length,before+1);
});
test('activation requires the invited email and international WhatsApp number',async()=>{
 const e=environment(),admin=await e.owner();const invitation=await e.call('admin/users/invite',{method:'POST',actor:admin,body:{name:'Phone test',email:'phone@example.test',role:'broker'}});const body={token:invitation.data.token,email:'phone@example.test',password:randomBytes(18).toString('hex')};
 assert.equal((await e.call('access/accept',{method:'POST',body})).status,422);assert.equal((await e.call('access/accept',{method:'POST',body:{...body,email:'wrong@example.test',whatsapp:'+447900000002'}})).status,422);
 const accepted=await e.call('access/accept',{method:'POST',body:{...body,whatsapp:'+44 7900 000002'}});assert.equal(accepted.status,200);assert.equal(accepted.data.user.whatsapp,'+447900000002');assert.ok(accepted.data.user.shareSlug);
});
test('personal and collection links keep the owning broker, expose no email and revoke disabled users',async()=>{
 const e=environment(),admin=await e.owner(),a=await e.broker(admin),b=await e.broker(admin,'second@example.test');
 const card=await e.call('brokers/'+a.user.shareSlug);assert.equal(card.status,200);assert.equal(card.data.whatsapp,a.user.whatsapp);assert.equal('email' in card.data,false);assert.equal('id' in card.data,false);
 const collection=await e.call('admin/collections',{method:'POST',actor:a,body:{title:'My homes',developmentIds:[samples[0].id]}});
 const shared=await e.call('collections/'+collection.data.slug);assert.equal(shared.data.broker.slug,a.user.shareSlug);assert.notEqual(shared.data.broker.slug,b.user.shareSlug);
 const changed=await e.call('admin/profile',{method:'POST',actor:a,body:{whatsapp:'+447900000009',id:b.user.id,role:'admin'}});assert.equal(changed.status,200);assert.equal(changed.data.role,'broker');assert.equal((await e.call('brokers/'+a.user.shareSlug)).data.whatsapp,'+447900000009');assert.equal((await e.call('access/me',{actor:b})).data.user.whatsapp,b.user.whatsapp);
 await e.call('admin/users/'+a.user.id,{method:'PATCH',actor:admin,body:{active:false}});assert.equal((await e.call('brokers/'+a.user.shareSlug)).status,404);assert.equal((await e.call('collections/'+collection.data.slug)).status,404);assert.equal((await e.call('brokers/unknown')).status,404);
});
test('drafts stay private, survive saves, enforce ownership and never add published stock',async()=>{
 const e=environment(),admin=await e.owner(),manager=await e.broker(admin,'manager@example.test','broker_admin'),broker=await e.broker(admin);
 const before=(await e.call('developments')).data.length;assert.equal((await e.call('admin/drafts',{actor:broker})).status,403);
 const created=await e.call('admin/drafts',{method:'POST',actor:manager,body:{name:'Incomplete',data:{name:'Incomplete',lat:null}}});assert.equal(created.status,201);assert.equal((await e.call('developments')).data.length,before);
 assert.equal((await e.call('admin/drafts',{actor:manager})).data.length,1);assert.equal((await e.call('admin/drafts',{actor:admin})).data.length,1);
 const other=await e.broker(admin,'othermanager@example.test','broker_admin');assert.equal((await e.call('admin/drafts',{actor:other})).data.length,0);assert.equal((await e.call('admin/drafts/'+created.data.id,{method:'DELETE',actor:other})).status,403);
 assert.equal((await e.call('admin/drafts/'+created.data.id,{method:'DELETE',actor:manager})).status,200);
});
test('duplicate names are rejected atomically and reviewed updates keep stable development IDs',async()=>{
 const e=environment(),admin=await e.owner();const before=(await e.call('developments')).data.length;
 const duplicate=await e.call('admin/import',{method:'POST',actor:admin,body:{developments:[{...samples[0],name:'Unique first'},samples[0]]}});assert.equal(duplicate.status,409);assert.equal(duplicate.data.duplicateId,samples[0].id);assert.equal((await e.call('developments')).data.length,before);
 const update=await e.call('admin/developments/'+samples[0].id,{method:'PUT',actor:admin,body:{...samples[0],priceFrom:700000}});assert.equal(update.status,200);assert.equal((await e.call('developments')).data.find(d=>d.id===samples[0].id).priceFrom,700000);
});
test('only admins can configure analytics and public configuration exposes no private state',async()=>{const e=environment(),admin=await e.owner(),broker=await e.broker(admin),manager=await e.broker(admin,'analytics-manager@example.test','broker_admin');assert.deepEqual((await e.call('analytics-config')).data,{enabled:false,measurementId:'',teamTracking:true});for(const actor of [broker,manager]){assert.equal((await e.call('admin/analytics',{actor})).status,403);assert.equal((await e.call('admin/analytics',{method:'PUT',actor,body:{enabled:true,measurementId:'G-TEST123456',manualTrackingConfirmed:true}})).status,403);}assert.equal((await e.call('admin/analytics',{method:'PUT',actor:admin,body:{enabled:true,measurementId:'G-TEST123456',teamTracking:true}})).status,422);const saved=await e.call('admin/analytics',{method:'PUT',actor:admin,body:{enabled:true,measurementId:'G-TEST123456',manualTrackingConfirmed:true}});assert.equal(saved.status,200);assert.deepEqual((await e.call('analytics-config')).data,{enabled:true,measurementId:'G-TEST123456',teamTracking:true});const cold=createNetlifyApi({repository:e.repository,password:e.secret});const read=await cold(new Request('https://portfolio.example/api/analytics-config'));assert.deepEqual(await read.json(),{enabled:true,measurementId:'G-TEST123456',teamTracking:true});await e.call('admin/analytics',{method:'PUT',actor:admin,body:{enabled:false,measurementId:'G-TEST123456',manualTrackingConfirmed:true}});assert.deepEqual((await e.call('analytics-config')).data,{enabled:false,measurementId:'',teamTracking:true});});
test('staff instructions require authentication and respect stock and analytics roles',async()=>{const e=environment();assert.equal((await e.call('admin/guide')).status,401);const admin=await e.owner(),broker=await e.broker(admin),manager=await e.broker(admin,'guide-manager@example.test','broker_admin');const a=(await e.call('admin/guide',{actor:admin})).data,b=(await e.call('admin/guide',{actor:broker})).data,m=(await e.call('admin/guide',{actor:manager})).data;assert.ok(a.chapters.some(x=>x.id==='analytics'));assert.ok(a.chapters.some(x=>x.id==='activity'));assert.ok(a.chapters.some(x=>x.id==='stock'));assert.ok(m.chapters.some(x=>x.id==='stock'));assert.ok(!m.chapters.some(x=>x.id==='analytics'));assert.ok(!m.chapters.some(x=>x.id==='activity'));assert.ok(!b.chapters.some(x=>x.id==='stock'));assert.ok(!b.chapters.some(x=>x.id==='analytics'));assert.ok(!b.chapters.some(x=>x.id==='activity'));assert.ok(b.chapters.some(x=>x.id==='collections'));assert.ok(!JSON.stringify(a).includes(e.secret));});

test('collection passwords gate buyer details, expire on rotation and leave other public links usable',async()=>{
 const e=environment(),admin=await e.owner(),broker=await e.broker(admin),peer=await e.broker(admin,'peer@example.test');
 const selection={title:'Private selection',developmentIds:[samples[0].id]};
 const created=await e.call('admin/collections',{actor:broker,method:'POST',body:{...selection,passwordAction:'protect'}});
 assert.equal(created.status,201);
 const {slug,id,password}=created.data;
 assert.match(password,/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
 assert.equal(created.data.passwordProtected,true);
 assert.equal((await e.call('admin/collections',{actor:broker})).data[0].password,password);
 assert.deepEqual((await e.call('admin/collections',{actor:peer})).data,[]);
 const locked='buyer/portfolio?collection='+slug,open=options=>e.call(locked,options);
 const oldRoute='collections/'+slug;
 const denied=await open();
 assert.equal(denied.status,423);
 assert.equal(denied.data.passwordRequired,'collection');
 assert.equal(denied.headers.get('cache-control'),'no-store');
 assert.equal('collection' in denied.data,false);
 assert.equal('developments' in denied.data,false);
 assert.equal((await e.call(oldRoute)).status,423);
 assert.equal((await open({actor:peer})).status,423);
 assert.equal((await open({actor:broker})).status,200);
 assert.equal((await open({actor:admin})).status,200);
 assert.equal((await e.call('buyer/portfolio')).data.developments.length,samples.length);

 const unlock=(password,options)=>e.call('buyer/unlock?collection='+slug,{method:'POST',body:{password},...options});
 assert.equal((await unlock(password,{origin:'https://other.example'})).status,403);
 for(let i=0;i<6;i++)assert.equal((await unlock('bad password',{ip:'192.0.2.1'})).status,401);
 assert.equal((await unlock(password,{ip:'192.0.2.1'})).status,429);
 const granted=await unlock(password.toLowerCase().replace('-', ' '),{ip:'192.0.2.2'});
 assert.equal(granted.status,200);
 assert.match(granted.headers.get('set-cookie'),/Path=\/api; HttpOnly; SameSite=Lax; Max-Age=86400; Secure/);
 const buyer={buyerCookie:granted.cookie};
 const opened=await open(buyer);
 assert.equal(opened.status,200);
 assert.equal(opened.data.collection.title,selection.title);
 assert.deepEqual(opened.data.collection.developmentIds,selection.developmentIds);
 assert.equal(opened.data.collectionOnly,false);
 assert.equal((await e.call(oldRoute,buyer)).data.password,undefined);

 const another=await e.call('admin/collections',{actor:broker,method:'POST',body:{...selection,passwordAction:'protect'}});
 assert.equal((await e.call('collections/'+another.data.slug,buyer)).status,423);
 const edit=passwordAction=>e.call('admin/collections/'+id,{actor:broker,method:'PUT',body:{...selection,passwordAction}});
 assert.equal((await edit()).data.password,password);
 const rotated=await edit('rotate');
 assert.equal(rotated.data.slug,slug);
 assert.notEqual(rotated.data.password,password);
 assert.equal((await open(buyer)).status,423);
 assert.equal((await unlock(password)).status,401);
 const replacement=await unlock(rotated.data.password);
 assert.equal((await open({buyerCookie:replacement.cookie})).status,200);
 assert.equal((await edit('remove')).data.password,null);
 assert.equal((await open()).status,200);
});

test('full portfolio protection issues attributed broker passwords and limits independently unlocked collections',async()=>{
 const e=environment(),admin=await e.owner(),broker=await e.broker(admin),peer=await e.broker(admin,'peer@example.test');
 const selected=samples[0].id, other=samples[1].id;
 const create=(title,passwordAction)=>e.call('admin/collections',{actor:broker,method:'POST',body:{title,developmentIds:[selected],passwordAction}});
 const privateLink=(await create('Private selection','protect')).data;
 const oldLink=(await create('Public selection')).data;
 const settings='admin/buyer-access';
 const change=(body,actor=admin)=>e.call(settings,{actor,method:'PUT',body});
 assert.deepEqual((await e.call(settings,{actor:admin})).data,{enabled:false,instructedOnly:false,brokers:[]});
 assert.equal((await change({enabled:true},broker)).status,403);
 assert.equal((await e.call(settings,{actor:peer})).status,403);
 assert.equal((await e.call(settings,{actor:admin,method:'PUT',body:{enabled:true},csrf:false})).status,403);
 const turnedOn=await change({enabled:true});
 assert.equal(turnedOn.status,200);
 const passwords=new Map(turnedOn.data.brokers.map(row=>[row.id,row.password]));
 assert.equal(passwords.size,3);
 assert.equal(new Set(passwords.values()).size,3);
 const brokerPassword=passwords.get(broker.user.id),peerPassword=passwords.get(peer.user.id);
 const mine=actor=>e.call(settings+'/mine',{actor});
 assert.deepEqual((await mine(broker)).data,{password:brokerPassword});
 assert.equal((await mine()).status,401);
 assert.equal((await e.call('admin/collections',{actor:broker})).data.find(c=>c.id===oldLink.id).password,brokerPassword);

 const portfolio='buyer/portfolio', personal=portfolio+'?broker='+broker.user.shareSlug;
 const chosen=portfolio+'?collection='+privateLink.slug, older=portfolio+'?collection='+oldLink.slug;
 for(const route of [portfolio,personal,older,'developments','connections/'+selected,'translations/'+selected+'?language=ar','brokers/'+broker.user.shareSlug]){
  const r=await e.call(route);
  assert.equal(r.status,423,route);
  assert.equal(r.data.passwordRequired,'portfolio');
 }
 assert.equal((await e.call('commute',{method:'POST',body:{}})).status,423);
 assert.equal((await e.call('access/status')).status,200);
 assert.equal((await e.call('admin/developments',{actor:broker})).data.length,samples.length);
 const unlock=(scope,password)=>e.call('buyer/unlock'+scope,{method:'POST',body:{password}});
 assert.equal((await unlock('?broker='+broker.user.shareSlug,peerPassword)).status,401);
 const buyer={buyerCookie:(await unlock('',brokerPassword)).cookie};
 assert.equal((await e.call(portfolio,buyer)).data.developments.length,samples.length);
 assert.equal((await e.call(personal,buyer)).data.broker.slug,broker.user.shareSlug);
 assert.equal((await e.call(older,buyer)).data.collection.title,oldLink.title);
 assert.equal((await e.call(portfolio+'?broker='+peer.user.shareSlug,buyer)).status,423);
 assert.equal((await e.call(chosen,buyer)).data.passwordRequired,'collection');

 const collectionBuyer={buyerCookie:(await unlock('?collection='+privateLink.slug,privateLink.password)).cookie};
 const opened=await e.call(chosen,collectionBuyer);
 assert.equal(opened.data.collectionOnly,true);
 assert.deepEqual(opened.data.developments.map(d=>d.id),[selected]);
 assert.equal((await e.call(portfolio,collectionBuyer)).status,423);
 assert.equal((await e.call(older,collectionBuyer)).status,423);
 assert.equal((await e.call('connections/'+other+'?collection='+privateLink.slug,collectionBuyer)).status,404);
 assert.equal((await e.call('translations/'+other+'?collection='+privateLink.slug+'&language=ar',collectionBuyer)).status,404);
 const both={buyerCookie:[buyer.buyerCookie,collectionBuyer.buyerCookie].join('; ')};
 assert.equal((await e.call(chosen,both)).data.collectionOnly,false);

 const late=await e.broker(admin,'joined-later@example.test');
 assert.match((await mine(late)).data.password,/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
 const rotated=await e.call(settings+'/rotate',{actor:admin,method:'POST',body:{brokerId:broker.user.id}});
 const next=rotated.data.brokers.find(row=>row.id===broker.user.id).password;
 assert.notEqual(next,brokerPassword);
 assert.equal((await mine(peer)).data.password,peerPassword);
 assert.equal((await e.call(portfolio,buyer)).status,423);
 assert.equal((await unlock('',brokerPassword)).status,401);
 const renewed={buyerCookie:(await unlock('',next)).cookie};
 assert.equal((await e.call(personal,renewed)).status,200);
 await e.call('admin/users/'+broker.user.id,{actor:admin,method:'PATCH',body:{active:false}});
 assert.equal((await e.call(portfolio,renewed)).status,423);
 assert.equal((await unlock('',next)).status,401);
 await change({enabled:false});
 assert.equal((await e.call(portfolio)).status,200);
 await change({enabled:true});
 assert.equal((await unlock('',peerPassword)).status,401);
});

test('instructed-only view follows verified website refreshes without removing workspace stock or collection selections',async()=>{
 const listing=(id,title)=>({id,title,city:'London',tenureType:['sale'],isNewDevelopment:true,developmentHeadline:title+', Angel',
  postcode:'N1 7AA',lat:51.53,lng:-.1,price:{minAmount:600000,currencyCode:'GBP'},rooms:{bedrooms:['1 Bed']},description:'London homes.',
  images:['https://example.test/photo.jpg'],pageUrl:'/sale-development/'+id});
 const current=listing('current','Current instructed home'),retired=listing('retired','Previous instructed home');
 let feed=[current,retired];
 const e=environment({fetchListings:async()=>feed}),admin=await e.owner(),broker=await e.broker(admin);
 const sync=()=>e.call('admin/sync',{actor:admin,method:'POST',body:{}});
 const options='admin/buyer-access';
 const visibility=instructedOnly=>e.call(options,{actor:admin,method:'PUT',body:{instructedOnly}});
 const manual={...samples[0],name:'Manual home',sample:false};
 await e.repository.update(state=>{state.developments.push({...manual,id:'manual'});});
 assert.deepEqual((await sync()).data.websiteDevelopmentIds,['jll-current','jll-retired']);
 const ids=['jll-current','jll-retired','manual'];
 const c=await e.call('admin/collections',{actor:broker,method:'POST',body:{title:'Three homes',developmentIds:ids}});
 const route='buyer/portfolio?collection='+c.data.slug;
 assert.deepEqual((await e.call(route)).data.collection.developmentIds,ids);
 assert.equal((await visibility(true)).data.instructedOnly,true);
 const before=await e.call(route);
 assert.deepEqual(before.data.collection.developmentIds,['jll-current','jll-retired']);
 assert.equal(before.data.collectionOnly,false);
 feed=[current];
 assert.deepEqual((await sync()).data.websiteDevelopmentIds,['jll-current']);
 const after=await e.call(route);
 assert.deepEqual(after.data.developments.map(d=>d.id),['jll-current']);
 assert.deepEqual(after.data.collection.developmentIds,['jll-current']);
 assert.deepEqual((await e.call('admin/collections',{actor:broker})).data[0].developmentIds,ids);
 assert.deepEqual((await e.call('admin/developments',{actor:broker})).data.map(d=>d.id).sort(),ids.toSorted());
 assert.equal((await e.call('translations/jll-retired?language=ar')).status,404);
 assert.equal((await visibility(false)).data.instructedOnly,false);
 assert.deepEqual((await e.call(route)).data.collection.developmentIds,ids);
});

test('transport defaults belong only to collections, never personal links',async()=>{
 const e=environment(),admin=await e.owner(),a=await e.broker(admin),b=await e.broker(admin,'second@example.test');
 const defaults={showLines:true,showStations:true,lineIds:['jubilee'],stationIds:['940GZZDLABR']};
 const saved=await e.call('admin/profile',{method:'POST',actor:a,body:{transportDefaults:defaults}});
 assert.equal(saved.status,422);
 // Old personal settings must not leak into either public link type.
 await e.repository.update(s=>{s.users.find(u=>u.id===a.user.id).transportDefaults=defaults;});
 assert.equal((await e.call('brokers/'+a.user.shareSlug)).data.transportDefaults,undefined);
 assert.equal((await e.call('access/me',{actor:a})).data.user.transportDefaults,undefined);
 const old=await e.call('admin/collections',{method:'POST',actor:a,body:{title:'Older collection',developmentIds:[samples[0].id]}});
 assert.equal((await e.call('collections/'+old.data.slug)).data.transportDefaults,undefined);
 assert.equal((await e.call('collections/'+old.data.slug)).data.broker.transportDefaults,undefined);
 await e.call('admin/profile',{method:'POST',actor:a,body:{whatsapp:'+447900000099'}});
 assert.equal((await e.call('brokers/'+a.user.shareSlug)).data.whatsapp,'+447900000099');
 const off={showLines:false,showStations:false,lineIds:[],stationIds:[]};
 const c=await e.call('admin/collections',{method:'POST',actor:a,body:{title:'Transport selection',developmentIds:[samples[0].id],transportDefaults:off}});
 assert.equal(c.status,201);assert.deepEqual((await e.call('collections/'+c.data.slug)).data.transportDefaults,off);
 const update={title:'Updated transport',developmentIds:[samples[0].id],transportDefaults:defaults};
 assert.equal((await e.call('admin/collections/'+c.data.id,{method:'PUT',actor:b,body:update})).status,403);
 assert.equal((await e.call('admin/collections/'+c.data.id,{method:'PUT',actor:a,body:update})).status,200);
 assert.deepEqual((await e.call('collections/'+c.data.slug)).data.transportDefaults,defaults);
 for(const invalid of [null,{}, {...defaults,showLines:'yes'},{...defaults,lineIds:['fake-line']},{...defaults,stationIds:['fake-stop']},{...defaults,lineIds:['jubilee',42]}]){
  assert.equal((await e.call('admin/profile',{method:'POST',actor:a,body:{transportDefaults:invalid}})).status,422);
  assert.equal((await e.call('admin/collections/'+c.data.id,{method:'PUT',actor:a,body:{...update,transportDefaults:invalid}})).status,422);
 }
 assert.deepEqual((await e.call('collections/'+c.data.slug)).data.transportDefaults,defaults);
});

test('optional WeChat details and the chosen buyer language follow the collection owner',async()=>{
 const {readFileSync}=await import('node:fs');
 const e=environment(),admin=await e.owner(),broker=await e.broker(admin),other=await e.broker(admin,'separate@example.test');
 const qr='data:image/jpeg;base64,'+readFileSync(new URL('./fixtures/profile-square.jpg',import.meta.url)).toString('base64');
 const profile=await e.call('admin/profile',{actor:broker,method:'POST',body:{wechatId:'jll_example',wechatQr:qr}});
 assert.equal(profile.status,200);
 assert.equal(profile.data.wechatId,'jll_example');
 assert.equal((await e.call('access/me',{actor:other})).data.user.wechatId,undefined);
 assert.equal((await e.call('admin/profile',{actor:broker,method:'POST',body:{wechatQr:'data:image/svg+xml,test'}})).status,422);
 const body={title:'精选住宅',developmentIds:[samples[0].id],language:'zh-CN',passwordAction:'protect'};
 const collection=await e.call('admin/collections',{actor:broker,method:'POST',body});
 assert.equal(collection.status,201);
 assert.equal(collection.data.language,'zh-CN');
 const path='buyer/portfolio?collection='+collection.data.slug+'&broker='+other.user.shareSlug;
 const locked=await e.call(path);
 assert.equal(locked.status,423);
 assert.equal(locked.data.broker,undefined);
 const opened=await e.call('buyer/unlock?collection='+collection.data.slug,{method:'POST',body:{password:collection.data.password}});
 assert.equal(opened.status,200);
 const buyer=(await e.call(path,{buyerCookie:opened.cookie})).data;
 assert.equal(buyer.collection.language,'zh-CN');
 assert.equal(buyer.broker.wechatId,'jll_example');
 assert.equal(buyer.broker.wechatQr,qr);
 assert.equal(buyer.broker.email,undefined);
 assert.equal((await e.call('admin/collections/'+collection.data.id,{actor:broker,method:'POST',body:{...body,language:'invalid'}})).status,422);
 const edited=await e.call('admin/collections/'+collection.data.id,{actor:broker,method:'POST',body:{...body,passwordAction:undefined,language:'zh-HK'}});
 assert.equal(edited.status,200);assert.equal(edited.data.language,'zh-HK');
 assert.equal((await e.call(path,{buyerCookie:opened.cookie})).data.collection.language,'zh-HK');
 assert.equal((await e.call('admin/profile',{actor:broker,method:'POST',body:{wechatId:'',wechatQr:''}})).status,200);
 assert.equal((await e.call(path,{buyerCookie:opened.cookie})).data.broker.wechatId,undefined);
});

test('brokers can save brochure language and translate selected listing data through the staff route',async()=>{
 const calls=[];
 const e=environment({translations:async (item,language)=>{
  calls.push([item.id,language]);
  return {description:language==='zh-HK'?'已審閱的樓盤介紹。':'已审核的项目说明。',amenities:[]};
 }});
 const admin=await e.owner(),broker=await e.broker(admin);
 const input={title:'伦敦新住宅',developmentIds:[samples[0].id],language:'zh-CN'};
 const response=await e.call('admin/brochures',{actor:broker,method:'POST',body:{config:input}});
 assert.equal(response.status,200);
 assert.equal((await e.call('admin/brochures',{actor:broker})).data[0].config.language,'zh-CN');
 assert.equal((await e.call('admin/brochures',{actor:broker,method:'POST',body:{config:{...input,language:'invalid'}}})).status,422);
 const route='admin/brochures/translation/'+samples[0].id+'?language=zh-CN';
 assert.equal((await e.call(route)).status,401);
 assert.equal((await e.call(route,{actor:broker})).data.description,'已审核的项目说明。');
 const saved=await e.call('admin/brochures',{actor:broker,method:'POST',body:{config:{...input,title:'倫敦新盤精選',language:'zh-HK'}}});
 assert.equal(saved.status,200);
 assert.equal(saved.data.config.language,'zh-HK');
 const traditional=`translations/${samples[0].id}?language=zh-HK`;
 const publicTranslation=await e.call(traditional);
 assert.equal(publicTranslation.status,200);
 assert.equal(publicTranslation.data.description,'已審閱的樓盤介紹。');
 const staffTranslation=await e.call(route.replace('zh-CN','zh-HK'),{actor:broker});
 assert.equal(staffTranslation.data.description,'已審閱的樓盤介紹。');
 assert.deepEqual(calls,[[samples[0].id,'zh-CN'],[samples[0].id,'zh-HK'],[samples[0].id,'zh-HK']]);
});

test('broker portraits save only to the signed-in profile, persist and can be removed',async()=>{
 const {readFileSync}=await import('node:fs');const photo='data:image/jpeg;base64,'+readFileSync(new URL('./fixtures/profile-square.jpg',import.meta.url)).toString('base64');
 const e=environment(),admin=await e.owner(),a=await e.broker(admin),b=await e.broker(admin,'another@example.test');
 assert.equal((await e.call('admin/profile',{method:'POST',actor:a,csrf:false,body:{photo}})).status,403);
 const saved=await e.call('admin/profile',{method:'POST',actor:a,body:{photo,userId:b.user.id}});assert.equal(saved.status,200);assert.equal(saved.data.photo,photo);assert.equal(saved.data.whatsapp,a.user.whatsapp);
 assert.equal((await e.call('access/me',{actor:a})).data.user.photo,photo);assert.equal((await e.call('brokers/'+a.user.shareSlug)).data.photo,photo);assert.equal((await e.call('brokers/'+b.user.shareSlug)).data.photo,'');
 const c=await e.call('admin/collections',{method:'POST',actor:a,body:{title:'With portrait',developmentIds:[samples[0].id]}});assert.equal((await e.call('collections/'+c.data.slug)).data.broker.photo,photo);
 await e.call('admin/profile',{method:'POST',actor:a,body:{whatsapp:'+447900000099'}});assert.equal((await e.call('brokers/'+a.user.shareSlug)).data.photo,photo);
 assert.equal((await e.repository.read()).users.find(u=>u.id===a.user.id).photo,photo);
 const cold=accessService(e.repository,e.secret);assert.equal((await cold.publicBroker(a.user.shareSlug)).photo,photo);
 for(const invalid of ['data:image/svg+xml;base64,PHN2Zy8+','https://example.com/photo.jpg','data:image/jpeg;base64,aGVsbG8=',null,'x'.repeat(180001)])assert.equal((await e.call('admin/profile',{method:'POST',actor:a,body:{photo:invalid}})).status,422);
 assert.equal((await e.call('admin/profile',{method:'POST',actor:a,body:{photo:''}})).data.photo,'');assert.equal((await e.call('brokers/'+a.user.shareSlug)).data.photo,'');
});

test('Admin, Broker admin and Broker can all update their own profile photo without changing another account',async()=>{
 const {readFileSync}=await import('node:fs');const photo='data:image/jpeg;base64,'+readFileSync(new URL('./fixtures/profile-square.jpg',import.meta.url)).toString('base64');
 const e=environment(),owner=await e.owner(),broker=await e.broker(owner),manager=await e.broker(owner,'photo-manager@example.test','broker_admin');
 for(const actor of [broker,manager,owner]){
  const result=await e.call('admin/profile',{method:'POST',actor,body:{photo,userId:owner.user.id,role:'admin'}});
  assert.equal(result.status,200);assert.equal(result.data.role,actor.user.role);assert.equal(result.data.whatsapp,actor.user.whatsapp);assert.equal(result.data.photo,photo);
  assert.equal((await e.call('access/me',{actor})).data.user.photo,photo);
 }
 assert.equal((await e.call('admin/profile',{method:'POST',actor:broker,body:{photo:''}})).status,200);
 assert.equal((await e.call('access/me',{actor:owner})).data.user.photo,photo);assert.equal((await e.call('access/me',{actor:manager})).data.user.photo,photo);
});

test('saved brochures are private per broker, versioned and available after a cold API instance',async()=>{
 const {memoryBrochureFiles}=await import('./brochures.mjs'),files=memoryBrochureFiles(),e=environment({brochureFiles:files}),admin=await e.owner(),a=await e.broker(admin),b=await e.broker(admin,'other-brochures@example.test');
 const {jsPDF}=await import('jspdf'),pdf=new jsPDF();pdf.text('Saved brochure fixture',20,20);const bytes=Buffer.from(pdf.output('arraybuffer')),config={title:'My saved London homes',intro:'A personal selection',brokerTitle:'Broker',developmentIds:[samples[0].id],notes:{[samples[0].id]:'Near the river.'},collection:'',cover:{kind:'default'}};
 const body={config,pdfBase64:bytes.toString('base64'),ownerId:b.user.id};assert.equal((await e.call('admin/brochures',{method:'POST',actor:a,body,csrf:false})).status,403);
 const saved=await e.call('admin/brochures',{method:'POST',actor:a,body});assert.equal(saved.status,200);assert.equal(saved.data.hasPdf,true);assert.equal(saved.data.ownerId,a.user.id);assert.equal((await e.call('admin/brochures',{actor:b})).data.length,0);
 assert.equal((await e.call('admin/brochures',{method:'POST',actor:b,body:{...body,id:saved.data.id,version:saved.data.version}})).status,404);
 assert.equal((await e.call('admin/brochures',{method:'POST',actor:a,body:{...body,id:saved.data.id,version:0}})).status,409);
 const cold=createNetlifyApi({repository:e.repository,password:e.secret,brochureFiles:files});const response=await cold(new Request('https://portfolio.example/api/admin/brochures/'+saved.data.id+'/pdf',{headers:{Cookie:a.cookie}}));assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'application/pdf');assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
 assert.equal((await cold(new Request('https://portfolio.example/api/admin/brochures/'+saved.data.id+'/pdf',{headers:{Cookie:b.cookie}}))).status,404);
 const edited=await e.call('admin/brochures',{method:'POST',actor:a,body:{config:{...config,title:'Updated draft'},id:saved.data.id,version:saved.data.version}});assert.equal(edited.status,200);assert.equal(edited.data.hasPdf,false);assert.equal((await e.call('admin/brochures/'+saved.data.id,{method:'DELETE',actor:a})).status,200);assert.equal((await e.call('admin/brochures',{actor:a})).data.length,0);
 assert.equal((await e.call('admin/brochure-cover',{method:'POST',actor:a,body:{photo:'data:image/jpeg;base64,AAAA'}})).status,403);
});

test('manual website edits survive real refreshes and only stock managers can resolve current differences',async()=>{
 let price=600000;const raw=()=>({id:'review-website',city:'London',tenureType:['sale'],isNewDevelopment:true,title:'Refresh protected home',developmentHeadline:'Refresh protected home, Angel',postcode:'N1 7AA',lat:51.53,lng:-.1,price:{minAmount:price,currencyCode:'GBP'},rooms:{bedrooms:['1 Bed','3 Bed']},description:'London homes near transport.',amenities:['Garden'],images:['https://example.test/photo.jpg'],videos:[],pageUrl:'/sale-development/protected'});
 const e=environment({fetchListings:async()=>[raw()]}),owner=await e.owner(),manager=await e.broker(owner,'review-manager@example.test','broker_admin'),broker=await e.broker(owner);await e.call('admin/sync',{method:'POST',actor:owner,body:{}});
 let d=(await e.call('admin/developments',{actor:manager})).data.find(d=>d.id==='jll-review-website');assert.equal((await e.call('admin/developments/'+d.id,{method:'PUT',actor:manager,body:{...d,priceFrom:700000,unitPrices:{'3':1300000}}})).status,200);
 price=800000;const refreshed=await e.call('admin/sync',{method:'POST',actor:owner,body:{}});assert.ok(refreshed.data.conflicts>=1);d=(await e.call('admin/developments',{actor:manager})).data.find(d=>d.id==='jll-review-website');assert.equal(d.priceFrom,700000);assert.equal(d.unitPrices['3'],1300000);const change=d._refreshConflicts.priceFrom;assert.ok(change);
 const publicD=(await e.call('developments')).data.find(row=>row.id==='jll-review-website');assert.ok(Object.keys(publicD).every(k=>!k.startsWith('_')));const brokerView=(await e.call('admin/developments',{actor:broker})).data.find(row=>row.id==='jll-review-website');assert.ok(Object.keys(brokerView).every(k=>!k.startsWith('_')));
 const body={id:d.id,field:'priceFrom',choice:'website',version:change.version};assert.equal((await e.call('admin/source-review',{method:'POST',actor:broker,body})).status,403);assert.equal((await e.call('admin/source-review',{method:'POST',actor:manager,body:{...body,version:'stale'}})).status,409);assert.equal((await e.call('admin/source-review',{method:'POST',actor:manager,body})).status,200);
 d=(await e.call('developments')).data.find(d=>d.id==='jll-review-website');assert.equal(d.priceFrom,800000);assert.equal(d.unitPrices['3'],1300000);
});

test('brochure quotas and revoked accounts reject writes without replacing saved work',async()=>{
 const {memoryBrochureFiles}=await import('./brochures.mjs'),files=memoryBrochureFiles(),e=environment({brochureFiles:files}),admin=await e.owner(),broker=await e.broker(admin);const config={title:'Quota draft',developmentIds:[samples[0].id],notes:{},cover:{kind:'default'}};
 await e.repository.update(s=>{s.brochures=Array.from({length:50},(_,i)=>({id:'quota-'+i,ownerId:broker.user.id,version:1,config,title:'Existing',size:0,updatedAt:'2026-11-01'}));});assert.equal((await e.call('admin/brochures',{method:'POST',actor:broker,body:{config}})).status,422);assert.equal((await e.call('admin/brochures',{actor:broker})).data.length,50);
 await e.repository.update(s=>{s.brochures=[{id:'quota-0',ownerId:broker.user.id,version:1,config,title:'Existing',size:100000000,updatedAt:'2026-11-01'}];});const pdf=Buffer.from('%PDF-1.4\nsmall fixture\n%%EOF').toString('base64');assert.equal((await e.call('admin/brochures',{method:'POST',actor:broker,body:{config,pdfBase64:pdf}})).status,422);assert.equal((await e.call('admin/brochures',{actor:broker})).data.length,1);
 await e.call('admin/users/'+broker.user.id,{method:'PATCH',actor:admin,body:{active:false}});assert.equal((await e.call('admin/brochures',{method:'POST',actor:broker,body:{config}})).status,401);
});

test('profile job titles belong to the signed-in user and override per-brochure title inputs',async()=>{
 const e=environment(),owner=await e.owner(),broker=await e.broker(owner),manager=await e.broker(owner,'titles-manager@example.test','broker_admin');
 for(const actor of [owner,broker,manager]){
  const changed=await e.call('admin/profile',{method:'POST',actor,body:{jobTitle:'  Senior Sales Broker  ',id:owner.user.id,role:'admin'}});assert.equal(changed.status,200);assert.equal(changed.data.jobTitle,'Senior Sales Broker');assert.equal(changed.data.role,actor.user.role);assert.equal((await e.call('access/me',{actor})).data.user.jobTitle,'Senior Sales Broker');
  const saved=await e.call('admin/brochures',{method:'POST',actor,body:{config:{title:'Profile title brochure',brokerTitle:'An unauthoritative title',developmentIds:[samples[0].id],cover:{kind:'default'}}}});assert.equal(saved.status,200);assert.equal(saved.data.config.brokerTitle,'Senior Sales Broker');
 }
 assert.equal((await e.call('admin/profile',{method:'POST',actor:broker,body:{jobTitle:'x'.repeat(101)}})).status,422);
 await e.call('admin/profile',{method:'POST',actor:broker,body:{jobTitle:''}});assert.equal((await e.call('access/me',{actor:broker})).data.user.jobTitle,'');assert.equal((await e.call('access/me',{actor:owner})).data.user.jobTitle,'Senior Sales Broker');
});

test('admins can delete selected brochures across brokers and retry saved PDF removal', async () => {
 const {memoryBrochureFiles} = await import('./brochures.mjs');
 const files = memoryBrochureFiles();
 let failingKey;
 const e = environment({brochureFiles: {...files, remove: async key => {
  if (key === failingKey) throw new Error('Storage unavailable');
  await files.remove(key);
 }}});
 const admin = await e.owner(), broker = await e.broker(admin);
 const brokerAdmin = await e.broker(admin, 'second-owner@example.test', 'broker_admin');
 const path = 'admin/brochures';
 const developmentIds = [samples[0].id];
 const pdfBase64 = Buffer.from('%PDF-1.4\nsmall fixture\n%%EOF').toString('base64');
 const sharedCollection = (await e.call('admin/collections', {actor: broker, method: 'POST', body: {title: 'Linked picks', developmentIds}})).data;
 async function save(actor, title, options = {}) {
  const {collection = '', pdf = false} = options;
  const config = {title, developmentIds, clientName: 'Buyer test', intro: 'Private introduction', collection};
  const response = await e.call(path, {actor, method: 'POST', body: {config, ...(pdf && {pdfBase64})}});
  assert.equal(response.status, 200);
  return response.data;
 }
 const a = await save(broker, 'Riverside brochure', {pdf: true});
 const b = await save(brokerAdmin, 'City brochure', {pdf: true});
 const draft = await save(brokerAdmin, 'Draft brochure');
 const keep = await save(broker, 'Keep this brochure', {pdf: true, collection: sharedCollection.slug});
 const fileKeys = new Map((await e.repository.read()).brochures.map(row => [row.id, row.fileKey]));
 const manage = path + '/manage', cleanup = path + '/retry-file-cleanup';
 const ids = [a.id, b.id, draft.id];
 const remove = (actor, selection = ids, more = {}) => e.call(path + '/bulk-delete', {actor, method: 'POST', body: {ids: selection}, ...more});
 assert.equal((await e.call(manage, {actor: brokerAdmin})).status, 403);
 assert.equal((await remove(broker, [a.id])).status, 403);
 assert.equal((await remove(brokerAdmin, [b.id])).status, 403);
 assert.equal((await remove(admin, ids, {csrf: false})).status, 403);
 assert.equal((await e.call(cleanup, {actor: brokerAdmin, method: 'POST'})).status, 403);
 assert.equal((await e.call(path + '/' + a.id + '/pdf', {actor: admin})).status, 404);
 assert.deepEqual((await e.call(path, {actor: admin})).data, []);
 const overview = (await e.call(manage, {actor: admin})).data;
 assert.deepEqual(overview.brochures[0], {
  id: a.id, ownerId: broker.user.id, ownerName: broker.user.name, title: a.title,
  updatedAt: a.updatedAt, developmentCount: 1, hasPdf: true,
 });
 assert.equal(overview.brochures.length, 4);
 failingKey = fileKeys.get(b.id);
 assert.deepEqual((await remove(admin)).data, {removedIds: ids, pendingFiles: 1});
 assert.equal(await files.get(fileKeys.get(a.id)), null);
 assert.ok(await files.get(failingKey));
 assert.ok(await files.get(fileKeys.get(keep.id)));
 assert.equal((await e.call(path + '/' + b.id + '/pdf', {actor: brokerAdmin})).status, 404);
 assert.deepEqual((await e.call(path, {actor: brokerAdmin})).data, []);
 assert.equal((await e.call(manage, {actor: admin})).data.pendingFiles, 1);
 failingKey = undefined;
 assert.deepEqual((await e.call(cleanup, {actor: admin, method: 'POST'})).data, {pendingFiles: 0});
 assert.equal(await files.get(fileKeys.get(b.id)), null);
 assert.deepEqual((await remove(admin)).data, {removedIds: [], pendingFiles: 0});
 const deleteCollection = await e.call('admin/collections/bulk-delete', {actor: admin, method: 'POST', body: {ids: [sharedCollection.id]}});
 assert.equal(deleteCollection.status, 200);
 const [retained] = (await e.call(path, {actor: broker})).data;
 assert.equal(retained.id, keep.id);
 assert.equal(retained.hasPdf, true);
 assert.equal(retained.config.collection, '');
 assert.equal((await e.call(path, {actor: broker, method: 'POST', body: {
  id: retained.id, version: retained.version, config: retained.config, pdfBase64,
 }})).status, 200);
});

test('brochures save optional client details privately and preserve longer legacy draft copy',async()=>{
 const e=environment(),owner=await e.owner(),broker=await e.broker(owner),developmentId=samples[0].id;
 const config={title:'Mapped selection',clientName:'  Test buyer  ',developmentIds:[developmentId],intro:'A personal selection.',notes:{[developmentId]:'Near the river.'}};
 const created=await e.call('admin/brochures',{method:'POST',actor:broker,body:{config}});
 assert.equal(created.status,200);assert.equal(created.data.config.clientName,'Test buyer');assert.equal(created.data.config.includeMap,true);
 assert.equal((await e.call('admin/brochures',{actor:owner})).data.length,0);
 const longIntro='I'.repeat(900),longNote='N'.repeat(320);
 for(const invalid of [{clientName:'X'.repeat(101)},{intro:longIntro},{notes:{[developmentId]:longNote}},{includeMap:'no'}]){
   assert.equal((await e.call('admin/brochures',{method:'POST',actor:broker,body:{config:{...config,...invalid}}})).status,422);
 }
 await e.repository.update(state=>{
   const legacy=state.brochures.find(row=>row.id===created.data.id);
   legacy.config={...legacy.config,includeMap:false,intro:longIntro,notes:{[developmentId]:longNote}};
   delete legacy.config.clientName;
 });
 const [legacy]=(await e.call('admin/brochures',{actor:broker})).data;
 assert.equal(legacy.config.includeMap,false);
 const updated=await e.call('admin/brochures',{method:'POST',actor:broker,body:{
   id:legacy.id,version:legacy.version,config:{...config,intro:legacy.config.intro,notes:legacy.config.notes}
 }});
 assert.equal(updated.status,200);assert.equal(updated.data.config.intro,longIntro);
 assert.equal(updated.data.config.notes[developmentId],longNote);
 assert.equal(updated.data.config.clientName,'Test buyer');
});
