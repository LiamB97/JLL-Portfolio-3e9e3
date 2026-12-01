import {mergeSource,sameSourceValue,sourceFields} from './source-review.mjs';
import {getStore} from '@netlify/blobs';
import seed from './data/initial-portfolio.json' with {type:'json'};
import {convertSource,sourceDevelopmentIds} from './sync.mjs';
export class ConflictError extends Error {}
export function portfolioRepository(store=getStore({name:'jll-london-portfolio',consistency:'strong'})) {
 async function read(){return (await store.getWithMetadata('portfolio',{type:'json',consistency:'strong'}))?.data??structuredClone(seed);}
 async function update(change){
  for(let attempt=0;attempt<5;attempt++){
   const current=await store.getWithMetadata('portfolio',{type:'json',consistency:'strong'});
   const next=structuredClone(current?.data??seed);
   const result=change(next);
   const written=await store.setJSON('portfolio',next,current?{onlyIfMatch:current.etag}:{onlyIfNew:true});
   if(written.modified)return result;
  }
  throw new ConflictError('Another administrator is updating the collection. Please try again.');
 }
 return {read,update};
}
function mergeStock(state,developments,report,changes){
 const merged=new Map(state.developments.filter(d=>!d.sample).map(d=>[d.id,d]));
 const websiteIds=new Set(report.websiteDevelopmentIds);
 const legacyEdits=new Set(state.activity?.timeline?.filter(event=>event.event==='stock_edit').map(event=>event.resourceId));
 if(changes)for(const old of merged.values()){
  if(old.source==='JLL website'&&!websiteIds.has(old.id))changes.push({id:old.id,name:old.name,kind:'missing'});
 }
 for(const d of developments){
  const old=merged.get(d.id);
  const next=mergeSource(old,d,{legacyEdited:legacyEdits.has(d.id)});
  merged.set(d.id,next);
  if(!changes)continue;
  if(!old){changes.push({id:d.id,name:d.name,kind:'added'});continue;}
  const updated=sourceFields.filter(field=>!sameSourceValue(old[field],next[field]));
  const review=Object.keys(next._refreshConflicts);
  const keptPhotos=Boolean(old.images?.length&&!d.images?.length&&!review.includes('images'));
  if(updated.length||review.length||keptPhotos)changes.push({id:d.id,name:next.name,kind:'matched',updated,review,keptPhotos});
 }
 state.developments=[...merged.values()];
 const conflicts=state.developments.reduce((count,d)=>count+Object.keys(d._refreshConflicts||{}).length,0);
 state.lastSync={...report,conflicts};
 return state.lastSync;
}
export async function applyStockSnapshot(repository,snapshot=seed){
 const isNewer=state=>snapshot.lastSync.syncedAt>(state.lastSync?.syncedAt??'');
 if(!isNewer(await repository.read()))return null;
 const websiteDevelopmentIds=snapshot.developments.filter(d=>d.source==='JLL website').map(d=>d.id);
 return repository.update(state=>{
  if(!isNewer(state))return null;
  const changes=[];
  const result=mergeStock(state,snapshot.developments,{...snapshot.lastSync,websiteDevelopmentIds},changes);
  recordScan(state,{
   at:new Date().toISOString(),trigger:'manual',status:'completed',
   imported:result.imported,skipped:result.skipped?.length??0,changes,
  });
  return result;
 });
}
function prepareScan(records){
 const ready=[],skipped=[];
 for(const raw of records){try{ready.push(convertSource(raw));}catch(e){skipped.push({name:String(raw?.title||'Unknown listing'),reason:e.message});}}
 if(!ready.length)throw Error('No valid London developments found; existing stock was kept.');
 return {ready,skipped,websiteDevelopmentIds:sourceDevelopmentIds(records)};
}

function recordScan(state,run){
 state.stockRefreshRuns=[run,...(state.stockRefreshRuns??[])].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,30);
}

export async function refreshPortfolio(repository,source,guard,trigger='manual'){
 const startedAt=new Date().toISOString();
 let scan;
 try{scan=prepareScan(typeof source==='function'?await source():source);}
 catch(error){
  await repository.update(state=>{
   guard?.(state);
   recordScan(state,{at:new Date().toISOString(),trigger,status:'failed',note:String(error.message||'Website scan failed.').slice(0,200),changes:[]});
  });
  throw error;
 }
 const {ready,skipped,websiteDevelopmentIds}=scan;
 const syncedAt=new Date().toISOString();
 return repository.update(state=>{
  guard?.(state);
  const changes=[];
  if((state.lastSync?.syncedAt??'')>startedAt){
   const note='A newer scan already updated the portfolio.';
   recordScan(state,{at:syncedAt,trigger,status:'superseded',note,changes});
   return {imported:0,skipped:[],syncedAt,note,status:'superseded'};
  }
  const report={imported:ready.length,skipped,websiteDevelopmentIds,syncedAt,note:'Website changes were applied to fields without manual edits. Conflicting manual values and missing listings were kept.'};
  const result=mergeStock(state,ready,report,changes);
  recordScan(state,{at:syncedAt,trigger,status:'completed',imported:ready.length,skipped:skipped.length,changes});
  return {...result,status:'completed'};
 });
}
