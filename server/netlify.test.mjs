import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';
import {portfolioRepository,ConflictError,refreshPortfolio,applyStockSnapshot} from './netlify-store.mjs';import {createNetlifyApi} from './netlify-api.mjs';import {samples} from './model.mjs';
import {config as stockSchedule} from '../netlify/functions/refresh-stock.mjs';
import {isDailyStockScanTime,sendConfiguredStockExamples,sendStaffStockAlerts,sendStockUpdateDigest,stockUpdateEmailStatus} from './stock-updates.mjs';
import {resendMailer} from './resend.mjs';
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
test('the UTC schedule scans once at 6 a.m. in London across both clock changes',()=>{
 const utcHours=stockSchedule.schedule.split(' ')[1].split(',').map(hour=>hour.padStart(2,'0'));
 const dates={
  '2026-03-28':'06',
  '2026-03-29':'05',
  '2026-10-24':'05',
  '2026-10-25':'06',
 };
 for(const [date,expected] of Object.entries(dates)){
  assert.deepEqual(utcHours.filter(hour=>isDailyStockScanTime(new Date(`${date}T${hour}:00:00Z`))),[expected]);
 }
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
test('daily stock emails confirm unchanged stock and report one failure after repeated attempts',async()=>{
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
 await repo.update(state=>{
  state.stockRefreshRuns.unshift(
   {...failed,at:new Date(tomorrow+6000).toISOString()},
   {...failed,at:new Date(tomorrow).toISOString()}
  );
 });
 assert.equal(await notify(tomorrow+10*60_000),true);
 assert.equal(await notify(tomorrow+15*60_000),false);
 assert.match(messages[1].subject,/stock scan failed/);
 assert.match(messages[1].text,/HTTP 403/);
 assert.match(messages[1].text,/applied no changes/);
 assert.equal(messages.length,2);
});
test('the staff stock alert worker retries with the same delivery ID and removes accepted jobs',async()=>{
 const repo=portfolioRepository(memoryStore()),now=Date.now();
 await repo.update(state=>state.staffStockMail=[
  {id:'queued',queuedAt:now,from:'portfolio@example.test',to:'alerts@example.test',subject:'Stock changed',text:'Example'},
  {id:'expired',queuedAt:now-86400000},
 ]);
 const ids=[];
 const send=async email=>{
  ids.push(email.id);
  if(ids.length===1)throw Error('A temporary delivery problem');
 };
 assert.deepEqual(await sendStaffStockAlerts(repo,{send,now:()=>now}),{sent:0,expired:1,pending:1});
 assert.deepEqual(await sendStaffStockAlerts(repo,{send,now:()=>now+300_000}),{sent:1,expired:0,pending:0});
 assert.deepEqual(ids,['queued','queued']);
 assert.deepEqual((await repo.read()).staffStockMail,[]);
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
