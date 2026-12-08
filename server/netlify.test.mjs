import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';
import {portfolioRepository,ConflictError,refreshPortfolio,applyStockSnapshot} from './netlify-store.mjs';import {createNetlifyApi} from './netlify-api.mjs';import {samples} from './model.mjs';
import {config as stockSchedule} from '../netlify/functions/refresh-stock.mjs';
import {claimScheduledStockScan,isDailyStockScanTime,sendConfiguredStockExamples,sendStaffStockDigest,sendStockUpdateDigest,stockUpdateEmailStatus} from './stock-updates.mjs';
import {resendMailer} from './resend.mjs';
import {JLL_NEW_HOMES_URL,readSavedJllSearch} from '../shared/jll-stock-search.ts';
import {accessService} from './access.mjs';
function memoryStore(){let entry=null,version=0;return{async getWithMetadata(){return entry?{data:structuredClone(entry),etag:String(version)}:null;},async setJSON(key,data,options){if(options.onlyIfNew&&entry||options.onlyIfMatch&&options.onlyIfMatch!==String(version))return{modified:false};entry=structuredClone(data);version++;return{modified:true,etag:String(version)};}};}
test('Netlify storage preserves all concurrent edits using conditional writes',async()=>{const store=memoryStore();const repo=portfolioRepository(store);const initial=(await repo.read()).developments.length;await Promise.all([repo.update(s=>s.developments.push({...samples[0],id:'one'})),repo.update(s=>s.developments.push({...samples[0],id:'two'}))]);const next=await portfolioRepository(store).read();assert.equal(next.developments.length,initial+2);assert.ok(next.developments.some(d=>d.id==='one'));assert.ok(next.developments.some(d=>d.id==='two'));});
test('repeated write conflicts fail without overwriting another administrator',async()=>{const repo=portfolioRepository({getWithMetadata:async()=>null,setJSON:async()=>({modified:false})});await assert.rejects(repo.update(s=>s.developments=[]),ConflictError);});
test('Netlify API enforces auth and supports atomic create, update and delete after cold starts',async()=>{const store=memoryStore();const password=randomBytes(24).toString('hex');const repo=portfolioRepository(store);const api=createNetlifyApi({repository:repo,password});const call=(route,body,auth=true,method='POST')=>api(new Request('https://portfolio.example/api/'+route,{method,headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+password}:{})},...(body?{body:JSON.stringify(body)}:{})}));const initial=(await repo.read()).developments.length;
 assert.equal((await call('admin/login',{},false)).status,401);assert.equal((await call('admin/login',{})).status,200);assert.equal((await call('admin/import',{developments:[samples[0],{...samples[0],lat:90}]})).status,422);assert.equal((await repo.read()).developments.length,initial);
 assert.equal((await call('admin/import',{developments:[{...samples[0],name:'Netlify test',sample:false}]})).status,201);const item=(await portfolioRepository(store).read()).developments.find(d=>d.name==='Netlify test');assert.ok(item);assert.equal((await call('admin/developments/'+item.id,{...item,priceFrom:800000},true,'PUT')).status,200);assert.equal((await repo.read()).developments.find(d=>d.id===item.id).priceFrom,800000);assert.equal((await call('admin/developments/'+item.id,null,true,'DELETE')).status,200);assert.equal((await repo.read()).developments.length,initial);
 const response=await api(new Request('https://portfolio.example/.netlify/functions/api/developments'));assert.equal(response.status,200);assert.equal((await response.json()).length,initial);
 assert.equal((await call('admin/import',{developments:[]},true)).status,422);
});
test('admin is closed if the Netlify secret is not configured',async()=>{const api=createNetlifyApi({repository:portfolioRepository(memoryStore())});assert.equal((await api(new Request('https://portfolio.example/api/admin/login',{method:'POST'}))).status,503);});
test('daily scans record missing photography and failures without removing live photos or stock',async()=>{
 const repo=portfolioRepository(memoryStore());
 const raw={id:'stock-audit',city:'London',tenureType:['sale'],isNewDevelopment:true,title:'Audit home',
  developmentHeadline:'Audit home, Greenwich',postcode:'SE10',lat:51.48,lng:-.01,
  price:{minAmount:600000,currencyCode:'GBP'},rooms:{bedrooms:['1 Bed']},
  description:'London homes',images:['https://example.test/gallery.jpg'],pageUrl:'/sale-development/audit'};
 await refreshPortfolio(repo,[raw],undefined,'scheduled');
 await refreshPortfolio(repo,[{...raw,description:'New sales copy',images:[]}],undefined,'scheduled');
 const beforeFailure=await repo.read();
 const change=beforeFailure.stockRefreshRuns[0].changes.find(item=>item.id==='jll-stock-audit');
 assert.deepEqual(change.updated,['description']);
 assert.equal(change.keptPhotos,true);
 assert.deepEqual(beforeFailure.developments.find(item=>item.id==='jll-stock-audit').images,raw.images);
 await assert.rejects(refreshPortfolio(repo,async()=>{throw Error('Website unavailable');},undefined,'scheduled'),/Website unavailable/);
 const afterFailure=await repo.read();
 assert.equal(afterFailure.stockRefreshRuns[0].status,'failed');
 assert.equal(afterFailure.stockRefreshRuns[0].trigger,'scheduled');
 assert.deepEqual(afterFailure.developments,beforeFailure.developments);
 assert.deepEqual(afterFailure.lastSync,beforeFailure.lastSync);
});
test('saved browser stock checks completeness and uses the ordinary merge without calling JLL',async()=>{
 const repo=portfolioRepository(memoryStore()),password=randomBytes(24).toString('hex');
 const raw={id:'browser-stock',city:'London',tenureType:['sale'],isNewDevelopment:true,title:'Browser home',
  developmentHeadline:'Browser home, Greenwich',postcode:'SE10',lat:51.48,lng:-.01,
  price:{minAmount:600000,currencyCode:'GBP'},rooms:{bedrooms:['1 Bed']},
  description:'Updated copy',images:['https://example.test/gallery.jpg'],pageUrl:'/sale-development/home/london-browser-stock',
  unrelated:'discard this field'};
 const savedPage=pageProps=>'<script id="__NEXT_DATA__" type="application/json">'+JSON.stringify({props:{pageProps}})+'</script>';
 const page={fullUrl:JLL_NEW_HOMES_URL,propertiesTotalResults:1,allDevelopments:[raw]};
 assert.throws(()=>readSavedJllSearch(savedPage({...page,propertiesTotalResults:2})),/complete JLL search/);
 assert.throws(()=>readSavedJllSearch(savedPage({...page,fullUrl:JLL_NEW_HOMES_URL+'&page=2'})),/unfiltered JLL/);
 assert.throws(()=>readSavedJllSearch(savedPage({...page,propertiesTotalResults:2,allDevelopments:[raw,raw]})),/duplicated/);
 const snapshot=readSavedJllSearch(savedPage(page));
 assert.equal(snapshot.allDevelopments[0].unrelated,undefined);
 await repo.update(state=>{state.developments=[];});
 await refreshPortfolio(repo,[{...raw,description:'Previous copy'}]);
 await repo.update(state=>{
  const item=state.developments[0];item.priceFrom=620000;item.unitPrices={1:620000};item._manualFields=['priceFrom'];
 });
 let fetched=false;
 const api=createNetlifyApi({repository:repo,password,fetchListings:()=>{fetched=true;throw Error('Unexpected cloud request');}});
 const call=(body,authorised)=>api(new Request('https://portfolio.example/api/admin/sync/browser',{method:'POST',
  headers:{'Content-Type':'application/json',...(authorised?{Authorization:'Bearer '+password}:{})},body:JSON.stringify(body)}));
 assert.equal((await call(snapshot,false)).status,401);
 assert.equal((await call({...snapshot,propertiesTotalResults:2},true)).status,422);
 const result=await call(snapshot,true);
 assert.equal(result.status,200);
 assert.equal((await result.json()).imported,1);
 assert.equal(fetched,false);
 const state=await repo.read(),item=state.developments[0];
 assert.equal(item.priceFrom,620000);
 assert.deepEqual(item.unitPrices,{1:620000});
 assert.equal(item.description,'Updated copy');
 assert.equal(item._refreshConflicts.priceFrom.website,600000);
 assert.equal(state.stockRefreshRuns[0].trigger,'browser');
});
test('browser mode sends one summary for a successful browser import and ignores cloud failures',async()=>{
 const repo=portfolioRepository(memoryStore()),now=()=>Date.parse('2026-12-08T10:10:00Z');
 const scheduled={at:'2026-12-08T09:01:00Z',trigger:'scheduled',status:'failed',changes:[],note:'JLL returned HTTP 403'};
 const completed={at:'2026-12-08T10:02:00Z',trigger:'browser',status:'completed',imported:72,changes:[]};
 await repo.update(state=>{state.stockRefreshRuns=[scheduled];});
 const sent=[],deliver=()=>sendStockUpdateDigest(repo,{from:'portfolio@example.test',to:'alerts@example.test',
  mode:'browser',now,send:async email=>{sent.push(email);}});
 assert.equal(await deliver(),false);
 await repo.update(state=>{state.stockRefreshRuns.unshift(completed);});
 assert.equal(await deliver(),true);
 await repo.update(state=>{state.stockRefreshRuns.unshift({...completed,at:'2026-12-08T10:09:00Z'});});
 assert.equal(await deliver(),false);
 assert.equal(sent.length,1);
 assert.equal(sent[0].id,'browser-2026-12-08');
 assert.match(sent[0].text,/browser import.*checked 72 listings/);
});
test('a paired browser can import once per UK day without a staff session and loses access on expiry or revocation',async t=>{
 const previousMode=process.env.JLL_STOCK_SCAN_MODE;
 process.env.JLL_STOCK_SCAN_MODE='browser';
 t.after(()=>{
  if(previousMode===undefined)delete process.env.JLL_STOCK_SCAN_MODE;
  else process.env.JLL_STOCK_SCAN_MODE=previousMode;
 });
 const repo=portfolioRepository(memoryStore()),setupSecret=randomBytes(24).toString('hex');
 const access=accessService(repo,setupSecret);
 const admin=await access.bootstrap({setupSecret,email:'admin@example.test',name:'Stock admin',password:'fixture-admin-password'});
 await repo.update(state=>{state.developments=[];});
 const api=createNetlifyApi({repository:repo,password:setupSecret,fetchListings:()=>{throw Error('Unexpected website fetch');}});
 const origin='https://portfolio.example';
 const staff={'Cookie':'jll_session='+admin.token,'X-CSRF-Token':admin.csrf};
 const call=(path,method,headers={},body)=>api(new Request(origin+'/api/'+path,{
  method,headers:{Origin:origin,...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),
 }));
 assert.equal((await call('admin/stock-browser','POST',{'Cookie':staff.Cookie})).status,403);
 const enrolled=await call('admin/stock-browser','POST',staff);
 assert.equal(enrolled.status,200);
 const setCookie=enrolled.headers.get('set-cookie');
 assert.match(setCookie,/Path=\/api\/stock-browser; HttpOnly; SameSite=Strict; Max-Age=7776000; Secure/);
 assert.deepEqual(await enrolled.json(),{ok:true});
 const device={Cookie:setCookie.split(';')[0]};
 assert.equal((await call('admin/stock-browser','POST',staff)).status,409);
 assert.equal((await call('access/me','GET',device)).status,401);
 assert.equal((await call('admin/sync','POST',device)).status,401);
 assert.equal((await call('stock-browser','POST',{...device,Origin:'https://example.test'},{})).status,403);
 assert.equal((await call('stock-browser','POST',{...device,Origin:''},{})).status,403);
 assert.deepEqual(await (await call('stock-browser','GET',device)).json(),{enabled:true,authorised:true,completed:null});

 const raw={id:'paired-stock',city:'London',tenureType:['sale'],isNewDevelopment:true,title:'Paired browser home',
  developmentHeadline:'Paired browser home, Greenwich',postcode:'SE10',lat:51.48,lng:-.01,
  price:{minAmount:600000,currencyCode:'GBP'},rooms:{bedrooms:['1 Bed']},
  description:'Published source facts',images:['https://example.test/gallery.jpg'],pageUrl:'/sale-development/home/london-paired-stock'};
 const snapshot={fullUrl:JLL_NEW_HOMES_URL,propertiesTotalResults:1,allDevelopments:[raw]};
 assert.equal((await call('stock-browser','POST',staff,snapshot)).status,401);
 assert.equal((await call('stock-browser','POST',device,{...snapshot,propertiesTotalResults:2})).status,422);
 const results=await Promise.all([call('stock-browser','POST',device,snapshot),call('stock-browser','POST',device,snapshot)]);
 assert.ok(results.every(response=>[200,409].includes(response.status)));
 const report=await (await call('stock-browser','GET',device)).json();
 assert.equal(report.completed.imported,1);
 assert.equal(report.completed.applied,1);
 const state=await repo.read();
 assert.equal(state.stockRefreshRuns.filter(run=>run.trigger==='browser').length,1);
 assert.equal(state.developments.length,1);
 assert.equal((await call('stock-browser','POST',device,snapshot)).status,200);
 assert.equal((await repo.read()).stockRefreshRuns.length,1);

 await repo.update(state=>{state.stockBrowserGrant.expiresAt=Date.now()-1;});
 assert.equal((await call('stock-browser','POST',device,snapshot)).status,401);
 const reauthorised=await call('admin/stock-browser','POST',staff);
 assert.equal(reauthorised.status,200);
 const newDevice={Cookie:reauthorised.headers.get('set-cookie').split(';')[0]};
 assert.equal((await call('admin/stock-browser','DELETE',staff)).status,200);
 assert.deepEqual(await (await call('stock-browser','GET',newDevice)).json(),{enabled:true,authorised:false,completed:null});
});
test('the UTC schedule covers 6 a.m. and 9 a.m. in London across both clock changes',()=>{
 const utcHours=stockSchedule.schedule.split(' ')[1].split(',').map(hour=>hour.padStart(2,'0'));
 const dates={
  '2026-03-28':['06','09'],
  '2026-03-29':['05','08'],
  '2026-10-24':['05','08'],
  '2026-10-25':['06','09'],
 };
 for(const [date,expected] of Object.entries(dates)){
  assert.deepEqual(utcHours.filter(hour=>isDailyStockScanTime(new Date(`${date}T${hour}:00:00Z`))),expected);
 }
});
test('each stock scan slot is claimed once and a completed morning scan skips the retry',async()=>{
 const repo=portfolioRepository(memoryStore());
 const claim=at=>claimScheduledStockScan(repo,new Date(at));
 const first='2026-12-01T06:01:00Z',retry='2026-12-01T09:01:00Z';
 assert.equal(await claim('2026-12-01T08:01:00Z'),false);
 assert.equal((await Promise.all([claim(first),claim(first)])).filter(Boolean).length,1);
 await repo.update(state=>{state.stockRefreshRuns=[{at:first,trigger:'scheduled',status:'failed'}];});
 assert.equal(await claim(first),false);
 assert.equal((await Promise.all([claim(retry),claim(retry)])).filter(Boolean).length,1);
 await repo.update(state=>{state.stockRefreshRuns.unshift({at:'2026-12-02T06:02:00Z',trigger:'scheduled',status:'completed'});});
 assert.equal(await claim('2026-12-02T09:01:00Z'),false);
 assert.equal(await claim('2026-12-03T09:01:00Z'),true);
});
test('scheduled stock emails describe applied changes and retry with the same message',async()=>{
 const repo=portfolioRepository(memoryStore());
 const raw={id:'digest',city:'London',tenureType:['sale'],isNewDevelopment:true,title:'Digest home',
  developmentHeadline:'Digest home, Greenwich',postcode:'SE10',lat:51.48,lng:-.01,
  price:{minAmount:600000,currencyCode:'GBP'},rooms:{bedrooms:['1 Bed']},
  description:'London homes',images:['https://example.test/gallery.jpg'],pageUrl:'/sale-development/digest'};
 const email={from:'portfolio@example.test',to:'alerts@example.test'};
 const scan=records=>refreshPortfolio(repo,records,undefined,'scheduled');
 await repo.update(state=>state.developments=[]);
 await refreshPortfolio(repo,[raw]);
 const requests=[];
 const send=resendMailer('test-key','stock-update',async (url,options)=>{
  requests.push({url,id:options.headers['Idempotency-Key'],body:JSON.parse(options.body)});
  return new Response(null,{status:requests.length===1?503:200});
 });
 const deliver=()=>sendStockUpdateDigest(repo,{...email,send});
 assert.equal(await deliver(),false);
 await scan([{...raw,price:{...raw.price,minAmount:625000},images:[]}]);
 await assert.rejects(deliver(),/503/);
 assert.equal(stockUpdateEmailStatus((await repo.read()).stockRefreshRuns[0]),'pending');
 assert.equal(await deliver(),true);
 assert.equal(await deliver(),false);
 assert.equal(stockUpdateEmailStatus((await repo.read()).stockRefreshRuns[0]),'sent');
 assert.deepEqual(requests[0],requests[1]);
 assert.deepEqual(requests[1].body.to,['alerts@example.test']);
 assert.match(requests[1].body.text,/Digest home .* Development starting price updated from the JLL website/);
 assert.match(requests[1].body.text,/Existing photography or listings were kept/);
});
test('daily stock emails confirm unchanged stock and wait for a failed morning scan to retry',async()=>{
 const repo=portfolioRepository(memoryStore());
 const day=Date.parse('2026-12-01T06:00:00Z');
 const messages=[];
 const notify=time=>sendStockUpdateDigest(repo,{
  from:'portfolio@example.test',to:'alerts@example.test',now:()=>time,
  send:async message=>{messages.push(message);},
 });
 const unchanged={at:new Date(day).toISOString(),trigger:'scheduled',status:'completed',imported:72,changes:[]};
 await repo.update(state=>{state.stockRefreshRuns=[unchanged];});
 assert.equal(await notify(day+10*60_000),true);
 assert.match(messages[0].text,/checked 72 listings\. No listing changes were applied/);
 const tomorrow=day+86_400_000;
 const failed={trigger:'scheduled',status:'failed',note:'JLL returned HTTP 403; existing stock was kept.',changes:[]};
 await repo.update(state=>{state.stockRefreshRuns.unshift({...failed,at:new Date(tomorrow).toISOString()});});
 assert.equal(await notify(tomorrow+10*60_000),false);
 const retry=tomorrow+3*3_600_000;
 assert.equal(await notify(retry),false);
 await repo.update(state=>{state.stockRefreshRuns.unshift({...failed,at:new Date(retry+60_000).toISOString()});});
 assert.equal(await notify(retry+5*60_000),true);
 assert.equal(await notify(retry+10*60_000),false);
 assert.match(messages[1].subject,/stock scan failed/);
 assert.match(messages[1].text,/9 a\.m\. UK retry/);
 assert.match(messages[1].text,/HTTP 403/);
 assert.match(messages[1].text,/applied no changes/);

 const recovered=tomorrow+86_400_000;
 await repo.update(state=>{state.stockRefreshRuns.unshift(
  {...unchanged,at:new Date(recovered+3*3_600_000+60_000).toISOString()},
  {...failed,at:new Date(recovered).toISOString()},
 );});
 assert.equal(await notify(recovered+3*3_600_000+5*60_000),true);
 assert.match(messages[2].text,/9 a\.m\. UK retry.*checked 72 listings/);

 const missed=tomorrow+2*86_400_000;
 await repo.update(state=>{state.stockRefreshRuns.unshift({...failed,at:new Date(missed).toISOString()});});
 assert.equal(await notify(missed+3*3_600_000+5*60_000),false);
 assert.equal(await notify(missed+3*3_600_000+10*60_000),true);
 assert.match(messages[3].text,/retry did not record a result/);
 assert.equal(messages.length,4);
});
const staffStockEdit = (id, at, staffName, detail) => ({
 id, queuedAt:Date.parse(at), from:'portfolio@example.test', to:'alerts@example.test', staffName,
 changes:[{id:'gardens',name:'Example Gardens',details:[detail]}],
});

test('staff edits produce one grouped digest at each London cutoff and carry earlier queued mail forward',async()=>{
 const repo=portfolioRepository(memoryStore());
 const day='2026-12-01';
 const edit=(id,at,staff,detail)=>staffStockEdit(id,`${day}T${at}:00Z`,staff,detail);
 await repo.update(state=>{state.staffStockMail=[
  edit('pricing','08:48','Georgia','2-bed: £600,000 → £615,000'),
  edit('photos','08:53','Emma','Images updated'),
  {id:'earlier',queuedAt:Date.parse(day+'T08:41:00Z'),from:'portfolio@example.test',to:'alerts@example.test',
   subject:'JLL portfolio stock changed · Riverside',text:'Liam updated Riverside.'},
  edit('morning-cutoff','09:00','Louis','Description updated'),
  edit('noon-cutoff','12:00','Lucy','Availability updated'),
  edit('overnight','17:00','Libby','Videos updated'),
 ];});
 const messages=[];
 const deliver=(at)=>sendStaffStockDigest(repo,{now:()=>Date.parse(at),send:async message=>{messages.push(message);}});
 assert.equal((await deliver(day+'T08:59:00Z')).sent,0);
 assert.equal((await deliver(day+'T09:04:00Z')).sent,1);
 assert.equal((await deliver(day+'T09:09:00Z')).sent,0);
 assert.match(messages[0].subject,/1 December 2026 · 09:00/);
 assert.equal((messages[0].text.match(/^Example Gardens$/gm)??[]).length,1);
 assert.match(messages[0].text,/Georgia[\s\S]*£615,000[\s\S]*Emma[\s\S]*Images updated/);
 assert.match(messages[0].text,/Liam updated Riverside/);
 assert.doesNotMatch(messages[0].text,/Louis|Lucy|Libby/);
 assert.equal((await deliver(day+'T12:00:00Z')).sent,1);
 assert.match(messages[1].text,/Louis/);
 assert.equal((await deliver(day+'T17:00:00Z')).sent,1);
 assert.match(messages[2].text,/Lucy/);
 assert.equal((await deliver(day+'T22:00:00Z')).sent,0);
 assert.equal((await deliver('2026-12-02T09:00:00Z')).sent,1);
 assert.match(messages[3].text,/Libby/);
 assert.equal((await deliver('2026-12-02T12:00:00Z')).sent,0);
 assert.deepEqual((await repo.read()).staffStockMail,[]);
});

test('the staff digest uses London summer time and retries the same message without capturing later edits',async()=>{
 const repo=portfolioRepository(memoryStore());
 const at=Date.parse('2026-03-29T08:00:00Z'); // 9 a.m. BST
 await repo.update(state=>{state.staffStockMail=[staffStockEdit('early','2026-03-29T07:45:00Z','Emma','Images updated')];});
 const requests=[];
 const send=resendMailer('test-key','staff-stock-digest',async (_url, options)=>{
  requests.push({id:options.headers['Idempotency-Key'],body:options.body});
  return new Response(null,{status:requests.length===1?503:200});
 });
 const deliver=time=>sendStaffStockDigest(repo,{send,now:()=>time});
 assert.equal((await deliver(at-300_000)).sent,0);
 assert.deepEqual(await deliver(at),{sent:0,expired:0,pending:1});
 await repo.update(state=>{state.staffStockMail.push(staffStockEdit('later','2026-03-29T08:01:00Z','Libby','Videos updated'));});
 assert.deepEqual(await deliver(at+300_000),{sent:1,expired:0,pending:0});
 assert.deepEqual(requests[0],requests[1]);
 assert.match(JSON.parse(requests[0].body).subject,/09:00/);
 assert.doesNotMatch(requests[0].body,/Libby/);
 assert.equal((await deliver(at+600_000)).sent,0);
 assert.equal((await repo.read()).staffStockMail[0].id,'later');
 assert.equal((await deliver(at+10_800_000)).sent,1);
 assert.match(requests[2].body,/Libby/);
});
test('operator-configured stock examples send once via the verified batch transport',async()=>{
 const repo=portfolioRepository(memoryStore()),requestedAt=Date.now();
 const request=JSON.stringify({id:'00000000-0000-0000-0000-000000000000',additionalEmail:'example@example.test',requestedAt});
 const opts={from:'portfolio@example.test',to:'alerts@example.test',request,now:()=>requestedAt+5000,
  send:async(id,messages)=>{
   assert.equal(id,'00000000-0000-0000-0000-000000000000');
   assert.deepEqual(messages.map(m=>m.to),['alerts@example.test','alerts@example.test','example@example.test','example@example.test']);
   return messages.length;
  }};
 assert.equal(await sendConfiguredStockExamples(repo,opts),4);
 assert.equal(await sendConfiguredStockExamples(repo,opts),0);
});
test('Netlify refresh replaces website data and preserves manual entries',async()=>{const repo=portfolioRepository(memoryStore());await repo.update(s=>s.developments=[{...samples[0],id:'manual',sample:false}]);const raw={id:'website',city:'London',tenureType:['sale'],isNewDevelopment:true,title:'Website home',developmentHeadline:'Website home, Greenwich',postcode:'SE10',lat:51.48,lng:-.01,price:{minAmount:600000,currencyCode:'GBP'},rooms:{bedrooms:['1 Bed']},description:'London homes',images:[],amenities:[],videos:[],pageUrl:'/sale-development/home'};await refreshPortfolio(repo,[raw]);await refreshPortfolio(repo,[{...raw,price:{minAmount:700000,currencyCode:'GBP'}}]);const state=await repo.read();assert.equal(state.developments.length,2);assert.equal(state.developments.find(d=>d.id==='jll-website').priceFrom,700000);assert.equal(state.lastSync.imported,1);});
test('a newer stock snapshot merges into live data once and keeps staff changes',async()=>{
 const repo=portfolioRepository(memoryStore());
 const existing={...samples[0],sample:false,id:'jll-old',source:'JLL website'};
 const added={...samples[1],sample:false,id:'jll-new',source:'JLL website',priceFrom:0};
 const collection={id:'collection',developmentIds:[existing.id]};
 await repo.update(state=>{
  state.developments=[{...existing,priceFrom:650000,unitPrices:{1:700000},_manualFields:['priceFrom']}];
  state.collections=[collection];
  state.lastSync={syncedAt:'2026-10-26T10:00:00.000Z'};
 });
 const pin={lat:51.52594,lng:-0.0102};
 const snapshot={developments:[{...existing,...pin,description:'Updated website description'},added],lastSync:{imported:2,skipped:[],syncedAt:'2026-11-16T10:00:00.000Z'}};
 const report=await applyStockSnapshot(repo,snapshot);
 assert.equal(report.conflicts,1);
 const state=await repo.read();
 assert.deepEqual(state.collections,[collection]);
 assert.equal(state.developments[0].id,existing.id);
 assert.equal(state.developments[0].description,'Updated website description');
 assert.deepEqual({lat:state.developments[0].lat,lng:state.developments[0].lng},pin);
 assert.deepEqual(state.stockRefreshRuns[0].changes.find(change=>change.id===existing.id).updated,['lat','lng','description']);
 assert.equal(state.developments[0].priceFrom,650000);
 assert.deepEqual(state.developments[0].unitPrices,{1:700000});
 assert.equal(state.developments[1].priceFrom,0);
 assert.equal(await applyStockSnapshot(repo,snapshot),null);
 assert.deepEqual(await repo.read(),state);
});
