import {profileJpegSize,profilePhoto} from './profile-photo.mjs';
import {isBuyerLanguage} from '../shared/buyer-language.ts';
import {canManagePortfolioStock,canReviewDevelopments,canUseBuyerTools,isStaffRole} from '../shared/staff-roles.ts';
import {isStaffOffice} from '../shared/staff-offices.ts';
import {isYourFirstHomeSlug} from '../shared/your-first-home.ts';
import {publicYourFirstHome} from './your-first-home.mjs';
import transportNetwork from './data/tfl-network.json' with {type:'json'};
import {recordStaff} from './activity.mjs';
import {newDevelopmentReview} from './development-review-record.mjs';
import {issueBrokerPassword,privateCollection,updateCollectionPassword} from './buyer-access.mjs';
import {randomBytes,createHash,timingSafeEqual,scrypt as scryptCallback} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(scryptCallback),SESSION_MS=8*3600000,INVITE_MS=7*24*3600000,RESET_MS=24*3600000,LOCK_MS=15*60000;
export class AccessError extends Error{constructor(message,status=422){super(message);this.status=status;}}
function transportDefaults(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.showLines!=='boolean'||typeof value.showStations!=='boolean')throw new AccessError('Choose valid transport map defaults.');
 const selection=(key,valid,max)=>{const ids=value[key];if(!Array.isArray(ids)||ids.length>max||ids.some(id=>typeof id!=='string'||!valid.has(id)))throw new AccessError('Choose valid transport '+key+'.');return [...new Set(ids)];};
 return {showLines:value.showLines,showStations:value.showStations,lineIds:selection('lineIds',new Set(transportNetwork.lines.map(l=>l.id)),50),stationIds:selection('stationIds',new Set(transportNetwork.stations.map(s=>s.id)),1000)};
}
export const digest=value=>createHash('sha256').update(value).digest('hex');
export const equal=(a,b)=>timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b)));
function email(value){if(typeof value!=='string'||value.length>254||!/^\S+@\S+\.\S+$/.test(value.trim()))throw new AccessError('Enter a valid email address.');return value.trim().toLowerCase();}
function name(value){if(typeof value!=='string'||!value.trim()||value.length>100)throw new AccessError('Enter a name of up to 100 characters.');return value.trim();}
function role(value){if(!isStaffRole(value))throw new AccessError('Choose a valid staff role.');return value;}
function staffOffice(value){if(value!==null&&!isStaffOffice(value))throw new AccessError('Choose a valid reporting office.');return value;}
export function whatsappNumber(value){const number=String(value||'').trim().replace(/[ ()-]/g,'').replace(/^00/,'+');if(!/^\+[1-9]\d{7,14}$/.test(number))throw new AccessError('Enter your WhatsApp number with country code, for example +447900123456.');return number;}
function password(value){if(typeof value!=='string'||value.length<12||value.length>128)throw new AccessError('Use a password of 12–128 characters.');return value;}
async function passwordHash(value){const salt=randomBytes(16).toString('hex');const key=await scrypt(password(value),salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});return `scrypt-v1:${salt}:${key.toString('hex')}`;}
async function verify(value,stored){if(typeof value!=='string'||value.length>128)return false;const [,salt,key]=String(stored||'').split(':');const result=await scrypt(value,salt||'jll-login-padding',64,{N:32768,r:8,p:1,maxmem:64*1024*1024});return Boolean(key)&&equal(result.toString('hex'),key);}
function wechatContact(user) {
 return {...(user.wechatId && {wechatId:user.wechatId}), ...(user.wechatQr && {wechatQr:user.wechatQr})};
}
export function publicUser(u){return {id:u.id,name:u.name,email:u.email,role:u.role,active:u.active,createdAt:u.createdAt,whatsapp:u.whatsapp||'',shareSlug:u.shareSlug||'',photo:u.photo||'',jobTitle:u.jobTitle||'',office:u.office??null,...wechatContact(u)};}
export function publicDevelopment(d){const {createdBy,updatedBy,importSource,...safe}=d;for(const key of Object.keys(safe))if(key.startsWith('_'))delete safe[key];return safe;}
function init(s){for(const key of ['users','sessions','invites','collections','authFailures'])if(!Array.isArray(s[key]))s[key]=[];}
function ownerGuard(s,u,nextRole,nextActive){if(u.role==='admin'&&u.active&&(nextRole!=='admin'||!nextActive)&&s.users.filter(x=>x.active&&x.role==='admin').length<=1)throw new AccessError('Keep at least one active administrator.');}
function activateInvitedReviews(state, invitation, user, now){
 if(!invitation._reviewDevelopments?.length||!canReviewDevelopments(user.role))return;
 const assignments=state.developmentReviews??=[];
 const assigned=new Set(assignments.filter(review=>review.assigneeId===user.id).map(review=>review.developmentId));
 const regions=new Map(state.developments.filter(d=>!d.sample).map(d=>[d.id,d._reviewRegion]));
 for(const {id,region} of invitation._reviewDevelopments){
  if(regions.get(id)!==region||assigned.has(id))continue;
  assignments.push(newDevelopmentReview(id,user.id,now));
  assigned.add(id);
 }
}
function cookies(request){return Object.fromEntries((request.headers.get('cookie')||'').split(';').map(x=>x.trim().split('=')).filter(x=>x.length===2));}
export function sessionCookie(token,request,clear=false){return `jll_session=${clear?'':token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${clear?0:SESSION_MS/1000}${new URL(request.url).protocol==='https:'?'; Secure':''}`;}
export function checkOrigin(request){
 const origin=request.headers.get('origin'),backendOrigin=new URL(request.url).origin;
 // The JLL reverse proxy preserves the browser's Origin while forwarding to
 // this production backend. Trust this exact pair, never client-supplied hosts.
 const publicPortfolio=origin==='https://digitalportfolio.live.jll.com'&&backendOrigin==='https://jll-residential-digital-portfolio.netlify.app';
 if(origin&&origin!==backendOrigin&&!publicPortfolio)throw new AccessError('This request must come from the portfolio.',403);
}
export function accessService(repository,bootstrapSecret,{now=Date.now}={}){
 function addSession(s,user){recordStaff(s,user,'login',{now:now()});const token=randomBytes(32).toString('base64url');s.sessions=s.sessions.filter(x=>x.expiresAt>now());s.sessions.push({tokenHash:digest(token),userId:user.id,createdAt:new Date(now()).toISOString(),expiresAt:now()+SESSION_MS});return {user:publicUser(user),token,csrf:digest('csrf:'+token)};}
 async function status(){const s=await repository.read();return {setupRequired:!(s.users||[]).length,setupConfigured:typeof bootstrapSecret==='string'&&bootstrapSecret.length>=12};}
 function staffSession(s,request){
  const token=cookies(request).jll_session;
  if(!token)return null;
  const hash=digest(token);
  const session=(s.sessions||[]).find(x=>x.expiresAt>now()&&equal(x.tokenHash,hash));
  const user=session&&(s.users||[]).find(x=>x.id===session.userId&&x.active);
  return user?{user,token}:null;
 }
 async function authenticate(request,{allowLegacy=true}={}){
  const s=await repository.read(),signedIn=staffSession(s,request);
  if(signedIn){const {user,token}=signedIn;return {...publicUser(user),csrf:digest('csrf:'+token),token};}
  const supplied=request.headers.get('authorization')?.replace(/^Bearer /,'')||'';
  if(allowLegacy&&!(s.users||[]).length&&bootstrapSecret?.length>=12&&supplied&&equal(supplied,bootstrapSecret))return {id:'bootstrap',name:'Administrator',role:'admin',active:true,legacy:true};
  throw new AccessError('Sign in to manage the portfolio.',401);
 }
 function current(s,actor){if(actor.legacy){if((s.users||[]).length)throw new AccessError('Sign in with your staff account.',401);return actor;}const u=(s.users||[]).find(x=>x.id===actor.id&&x.active),session=(s.sessions||[]).find(x=>x.userId===actor.id&&x.expiresAt>now()&&equal(x.tokenHash,digest(actor.token||'')));if(!u||!session)throw new AccessError('Your session has ended. Sign in again.',401);return {...actor,...publicUser(u)};}
 function csrf(request,actor){checkOrigin(request);if(!actor.legacy&&!equal(request.headers.get('x-csrf-token')||'',actor.csrf||''))throw new AccessError('Your session needs refreshing. Sign in again.',403);}
 function stock(actor){if(!canManagePortfolioStock(actor.role))throw new AccessError('Stock management access is required to change developments.',403);}
 function admin(actor){if(actor.role!=='admin')throw new AccessError('Administrator access is required.',403);}
 async function bootstrap(body){
  if(!bootstrapSecret||bootstrapSecret.length<12)throw new AccessError('First set ADMIN_PASSWORD in Netlify Functions environment variables and redeploy. Then create your owner account here.',503);
  if(typeof body.setupSecret!=='string'||!equal(body.setupSecret,bootstrapSecret))throw new AccessError('The owner setup code is incorrect.',401);
  const address=email(body.email),display=name(body.name),hash=await passwordHash(body.password);
  return repository.update(s=>{init(s);if(s.users.length)throw new AccessError('The owner account is already configured. Sign in instead.',409);const u={id:randomBytes(12).toString('hex'),email:address,name:display,role:'admin',active:true,passwordHash:hash,whatsapp:body.whatsapp?whatsappNumber(body.whatsapp):'',shareSlug:randomBytes(12).toString('base64url'),createdAt:new Date(now()).toISOString()};s.users.push(u);recordStaff(s,u,'personal_link_created',{now:now()});return addSession(s,u);});
 }
 async function login(body){
  let address;try{address=email(body.email);}catch{throw new AccessError('Email or password is incorrect.',401);}
  const state=await repository.read(),key=digest(address),failure=(state.authFailures||[]).find(x=>x.key===key&&x.until>now());
  if(failure?.count>=5)throw new AccessError('Too many attempts. Please try again in 15 minutes.',429);
  const user=(state.users||[]).find(x=>x.email===address),valid=await verify(body.password,user?.passwordHash);
  if(!valid||!user?.active){await repository.update(s=>{init(s);s.authFailures=s.authFailures.filter(x=>x.until>now());let f=s.authFailures.find(x=>x.key===key);if(!f){f={key,count:0,until:now()+LOCK_MS};s.authFailures.push(f);}f.count++;s.authFailures=s.authFailures.slice(-200);});throw new AccessError('Email or password is incorrect.',401);}
  return repository.update(s=>{init(s);const current=s.users.find(x=>x.id===user.id&&x.active&&x.passwordHash===user.passwordHash);if(!current)throw new AccessError('Email or password is incorrect.',401);s.authFailures=s.authFailures.filter(x=>x.key!==key);return addSession(s,current);});
 }
 async function logout(actor){await repository.update(s=>{init(s);const acting=current(s,actor);recordStaff(s,acting,'logout',{now:now()});s.sessions=s.sessions.filter(x=>x.tokenHash!==digest(actor.token||''));});}
 async function users(actor){admin(actor);return (await repository.read()).users?.map(publicUser)||[];}
 async function invite(actor,body){
  if(actor.legacy)throw new AccessError('Create the owner account first.',409);
  const address=email(body.email),display=name(body.name),assigned=role(body.role||'broker');
  const office=body.office===undefined?undefined:staffOffice(body.office);
  const token=randomBytes(32).toString('base64url');
  const data=await repository.update(s=>{
   init(s);
   const acting=current(s,actor),u=s.users.find(x=>x.email===address);
   if(office!==undefined)admin(acting);
   if(acting.role!=='admin'&&(assigned!=='broker'||u||s.invites.some(x=>x.email===address&&x.expiresAt>now())))throw new AccessError('You may invite new regular brokers only. Ask an Admin to change roles or reset an account.',403);
   if(u)ownerGuard(s,u,assigned,true);
   s.invites=s.invites.filter(x=>x.email!==address&&x.expiresAt>now());
   const invitation={id:randomBytes(12).toString('hex'),tokenHash:digest(token),email:address,name:display,role:assigned,expiresAt:now()+INVITE_MS,createdBy:actor.id,...(office!==undefined&&{office})};
   s.invites.push(invitation);
   recordStaff(s,acting,'invite_create',{id:invitation.id,label:display,now:now()});
   return {id:invitation.id,email:address,name:display,role:assigned,expiresAt:invitation.expiresAt,office:office??null};
  });
  return {...data,token};
 }
 async function invites(actor){return ((await repository.read()).invites||[]).filter(x=>x.expiresAt>now()&&(actor.role==='admin'||x.createdBy===actor.id)).map(({tokenHash,_reviewDevelopments,...safe})=>safe);}
 async function revokeInvite(actor,id){return repository.update(s=>{init(s);const acting=current(s,actor);const invite=s.invites.find(x=>x.id===id);if(invite&&acting.role!=='admin'&&invite.createdBy!==actor.id)throw new AccessError('You can only revoke your own invitations.',403);const before=s.invites.length;s.invites=s.invites.filter(x=>x.id!==id);if(before===s.invites.length)throw new AccessError('Invitation not found.',404);recordStaff(s,acting,'invite_revoke',{id,now:now()});return {ok:true};});}
 async function updateInviteOffice(actor,id,value){
  admin(actor);
  const office=staffOffice(value);
  return repository.update(state=>{
   const acting=current(state,actor);
   admin(acting);
   const invitation=(state.invites??[]).find(row=>row.id===id&&row.expiresAt>now());
   if(!invitation)throw new AccessError('Invitation not found.',404);
   invitation.office=office;
   recordStaff(state,acting,'invite_update',{id,label:invitation.name,now:now()});
   return {id,office};
  });
 }
 async function accept(body){
  if(typeof body.token!=='string'||body.token.length>100)throw new AccessError('This invitation is invalid or expired.',410);
  const hash=await passwordHash(body.password);return repository.update(s=>{init(s);const invitation=s.invites.find(x=>x.expiresAt>now()&&equal(x.tokenHash,digest(body.token)));const inviter=invitation&&s.users.find(x=>x.id===invitation.createdBy&&x.active);if(!invitation||!inviter||(inviter.role!=='admin'&&(invitation.role!=='broker'||s.users.some(x=>x.email===invitation.email))))throw new AccessError('This invitation is invalid or expired.',410);
   if(email(body.email)!==invitation.email)throw new AccessError('Use the email address your invitation was sent to.');
   const phone=canUseBuyerTools(invitation.role)?whatsappNumber(body.whatsapp):null;
   let u=s.users.find(x=>x.email===invitation.email);if(u){ownerGuard(s,u,invitation.role,true);u.passwordHash=hash;u.role=invitation.role;u.active=true;u.name=invitation.name;}else{u={id:randomBytes(12).toString('hex'),email:invitation.email,name:invitation.name,role:invitation.role,active:true,passwordHash:hash,createdAt:new Date(now()).toISOString()};s.users.push(u);}
   if(invitation.office!==undefined)u.office=invitation.office;
   if(phone){u.whatsapp=phone;if(!u.shareSlug){u.shareSlug=randomBytes(12).toString('base64url');recordStaff(s,u,'personal_link_created',{now:now()});}}
   delete u._passwordReset;
   issueBrokerPassword(s,u,true);
   activateInvitedReviews(s,invitation,u,now());
   s.invites=s.invites.filter(x=>x.id!==invitation.id);s.sessions=s.sessions.filter(x=>x.userId!==u.id);s.authFailures=s.authFailures.filter(x=>x.key!==digest(u.email));return addSession(s,u);
  });
 }
 async function issuePasswordReset(actor,id){
  admin(actor);
  if(actor.legacy)throw new AccessError('Sign in with your staff account.',401);
  const token=randomBytes(32).toString('base64url');
  return repository.update(state=>{
   const acting=current(state,actor);
   admin(acting);
   const user=state.users.find(user=>user.id===id);
   if(!user)throw new AccessError('User not found.',404);
   if(!user.active)throw new AccessError('Enable this account before resetting its password.',409);
   const expiresAt=now()+RESET_MS;
   user._passwordReset={tokenHash:digest(token),expiresAt,createdBy:acting.id};
   recordStaff(state,acting,'password_reset_issued',{id:user.id,label:user.name,now:now()});
   return {token,expiresAt};
  });
 }
 async function resetPassword(body){
  const address=email(body?.email),token=body?.token;
  const invalid=()=>new AccessError('This password reset link has expired, was already used or does not match this email.',410);
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw invalid();
  const tokenHash=digest(token);
  function target(state){
   const user=(state.users||[]).find(user=>user.active&&user.email===address);
   const reset=user?._passwordReset;
   if(!reset||reset.expiresAt<=now()||!equal(reset.tokenHash,tokenHash)||
      !state.users.some(issuer=>issuer.id===reset.createdBy&&issuer.active&&issuer.role==='admin'))throw invalid();
   return user;
  }
  target(await repository.read());
  const hash=await passwordHash(body.password);
  return repository.update(state=>{
   init(state);
   const user=target(state);
   user.passwordHash=hash;
   delete user._passwordReset;
   if(state.stockBrowserGrant?.userId===user.id)delete state.stockBrowserGrant;
   state.sessions=state.sessions.filter(session=>session.userId!==user.id);
   state.invites=state.invites.filter(invite=>invite.email!==address);
   state.authFailures=state.authFailures.filter(failure=>failure.key!==digest(address));
   recordStaff(state,user,'password_reset_completed',{now:now()});
   return addSession(state,user);
  });
 }
 async function updateProfile(actor,body) {
  if(!body||typeof body!=='object'||Array.isArray(body))throw new AccessError('Enter valid profile details.');
  if(body.transportDefaults!==undefined)throw new AccessError('Set transport defaults in a buyer collection.');
  const changes={};
  if(body.whatsapp!==undefined)changes.whatsapp=whatsappNumber(body.whatsapp);
  if(body.jobTitle!==undefined){if(typeof body.jobTitle!=='string'||body.jobTitle.length>100)throw new AccessError('Enter a job title of up to 100 characters.');changes.jobTitle=body.jobTitle.trim().replace(/\s+/g,' ');}
  if(body.photo!==undefined){try{changes.photo=profilePhoto(body.photo);}catch(e){throw new AccessError(e.message);}}
  if(body.wechatId!==undefined){
   if(typeof body.wechatId!=='string'||!/^[A-Za-z0-9_-]{0,40}$/.test(body.wechatId.trim()))throw new AccessError('Enter your WeChat ID using letters, numbers, hyphens or underscores.');
   changes.wechatId=body.wechatId.trim();
  }
  if(body.wechatQr!==undefined){
   const size=profileJpegSize(body.wechatQr);
   if(body.wechatQr!==''&&(!size||Math.min(size.width,size.height)<96||Math.max(size.width,size.height)>720))throw new AccessError('Choose a legible WeChat QR image.');
   changes.wechatQr=body.wechatQr;
  }
  return repository.update(state=>{
   const acting=current(state,actor);
   const user=state.users.find(user=>user.id===acting.id);
   if(!user)throw new AccessError('Create a staff account first.',409);
   Object.assign(user,changes);
   if(!user.shareSlug){user.shareSlug=randomBytes(12).toString('base64url');recordStaff(state,user,'personal_link_created',{now:now()});}
   recordStaff(state,acting,'profile_update',{now:now()});
   return publicUser(user);
  });
 }
 function brokerCard(u){return u?.active&&u.whatsapp&&u.shareSlug?{name:u.name,whatsapp:u.whatsapp,slug:u.shareSlug,photo:u.photo||'',...wechatContact(u)}:null;}
 async function publicBroker(slug,state){const s=state??await repository.read();const u=(s.users||[]).find(u=>u.shareSlug===slug&&u.active);const card=brokerCard(u);if(!card)throw new AccessError('This broker link is unavailable.',404);return card;}
 async function updateUser(actor,id,body){
  admin(actor);
  if(!body||typeof body!=='object'||Array.isArray(body))throw new AccessError('Enter valid account details.');
  return repository.update(state=>{
   init(state);
   const acting=current(state,actor);
   admin(acting);
   const user=state.users.find(user=>user.id===id);
   if(!user)throw new AccessError('User not found.',404);
   if(body.office!==undefined){
    user.office=staffOffice(body.office);
    if(body.role===undefined&&body.active===undefined){
     recordStaff(state,acting,'user_update',{id,label:user.name,now:now()});
     return publicUser(user);
    }
   }
   const nextRole=body.role===undefined?user.role:role(body.role),active=body.active===undefined?user.active:body.active;
   if(typeof active!=='boolean')throw new AccessError('Choose whether the account is active.');
   ownerGuard(state,user,nextRole,active);
   user.role=nextRole;
   user.active=active;
   if(state.stockBrowserGrant?.userId===id&&(!active||nextRole!=='admin'))delete state.stockBrowserGrant;
   if(active)issueBrokerPassword(state,user);
   else delete user._buyerPasswordVersion;
   state.sessions=state.sessions.filter(session=>session.userId!==id);
   state.invites=state.invites.filter(invite=>invite.email!==user.email&&invite.createdBy!==id);
   for(const account of state.users){
    if(account.id===id||account._passwordReset?.createdBy===id)delete account._passwordReset;
   }
   recordStaff(state,acting,'user_update',{id,label:user.name,now:now()});
   return publicUser(user);
  });
 }
 function canEdit(actor,d){return canManagePortfolioStock(actor.role);}
 async function collections(actor){
  const state=await repository.read(),acting=current(state,actor);
  return (state.collections||[]).filter(c=>!isYourFirstHomeSlug(c.slug)&&(acting.role==='admin'||c.ownerId===acting.id)).map(c=>privateCollection(state,c));
 }
 async function saveCollection(actor,body,id){
  if(actor.legacy)throw new AccessError('Create a staff account first.',409);
  const title=name(body?.title),defaults=body.transportDefaults===undefined?undefined:transportDefaults(body.transportDefaults);
  if(body.language!==undefined&&!isBuyerLanguage(body.language))throw new AccessError('Choose a supported collection language.');
  if(!Array.isArray(body.developmentIds)||!body.developmentIds.length||body.developmentIds.length>50||!body.developmentIds.every(x=>typeof x==='string'))throw new AccessError('Choose 1–50 developments.');
  const ids=[...new Set(body.developmentIds)];
  return repository.update(state=>{
   init(state);
   const acting=current(state,actor);
   if(!acting.whatsapp)throw new AccessError('Add your WhatsApp number in your staff profile before creating buyer links.');
   if(ids.some(id=>!state.developments.some(d=>d.id===id)))throw new AccessError('One of these developments is no longer listed. Refresh your selection.');
   let collection=id?state.collections.find(x=>x.id===id):null;
   if(collection&&isYourFirstHomeSlug(collection.slug))throw new AccessError('Manage this shared collection in Your First Home.',409);
   if(id&&!collection)throw new AccessError('Collection not found.',404);
   if(collection&&acting.role!=='admin'&&collection.ownerId!==acting.id)throw new AccessError('You can only edit your own collections.',403);
   if(!collection){
    collection={id:randomBytes(12).toString('hex'),slug:randomBytes(12).toString('base64url'),ownerId:acting.id,createdAt:new Date(now()).toISOString()};
    state.collections.push(collection);
   }
   collection.title=title;
   collection.developmentIds=ids;
   if(body.language!==undefined)collection.language=body.language;
   if(defaults!==undefined)collection.transportDefaults=defaults;
   updateCollectionPassword(state,collection,body.passwordAction);
   collection.updatedAt=new Date(now()).toISOString();
   recordStaff(state,acting,id?'collection_update':'collection_create',{id:collection.id,label:collection.title,now:now()});
   return privateCollection(state,collection);
  });
 }
 async function deleteCollection(actor,id){return repository.update(s=>{init(s);const acting=current(s,actor);const c=s.collections.find(x=>x.id===id);if(!c)throw new AccessError('Collection not found.',404);if(isYourFirstHomeSlug(c.slug))throw new AccessError('Manage this shared collection in Your First Home.',409);if(acting.role!=='admin'&&c.ownerId!==acting.id)throw new AccessError('You can only remove your own collections.',403);s.collections=s.collections.filter(x=>x.id!==id);recordStaff(s,acting,'collection_delete',{id:c.id,label:c.title,now:now()});return {ok:true};});}
 async function deleteCollections(actor, ids) {
  return repository.update(state => {
   const acting = current(state, actor);
   if (acting.legacy) throw new AccessError('Sign in with a staff account.', 401);
   admin(acting);
   const collections = state.collections ?? [];
   const removed = collections.filter(row => ids.has(row.id));
   if (removed.some(row => isYourFirstHomeSlug(row.slug))) {
    throw new AccessError('Manage this shared collection in Your First Home.', 409);
   }
   state.collections = collections.filter(row => !ids.has(row.id));
   for (const row of removed) recordStaff(state, acting, 'collection_delete', {id: row.id, label: row.title, now: now()});
   return {removedIds: removed.map(row => row.id)};
  });
 }
 async function publicCollection(slug,state,visible,brokerSlug){
  const s=state??await repository.read();
  if(isYourFirstHomeSlug(slug))return publicYourFirstHome(s,visible??s.developments,brokerSlug?await publicBroker(brokerSlug,s):undefined);
  const c=(s.collections||[]).find(x=>x.slug===slug),owner=c&&(s.users||[]).find(u=>u.id===c.ownerId&&u.active);
  if(!c||!owner)throw new AccessError('This collection is no longer available.',404);
  const ids=new Set((visible??s.developments).map(d=>d.id));
  return {slug:c.slug,title:c.title,transportDefaults:c.transportDefaults,brokerName:owner.name,broker:brokerCard(owner),
   ...(isBuyerLanguage(c.language)&&{language:c.language}),developmentIds:c.developmentIds.filter(id=>ids.has(id))};
 }
 return {status,authenticate,current,staffSession,csrf,admin,stock,bootstrap,login,logout,users,invite,invites,revokeInvite,updateInviteOffice,accept,issuePasswordReset,resetPassword,updateUser,updateProfile,publicBroker,canEdit,collections,saveCollection,deleteCollection,deleteCollections,publicCollection};
}
