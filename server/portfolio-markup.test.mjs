import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {load} from 'cheerio';
import seed from './data/initial-portfolio.json' with {type:'json'};
import {YOUR_FIRST_HOME_SLUG} from '../shared/your-first-home.ts';
// Render-only checks: no browser, network requests, layout or device claims.
test('rendered buyer enquiries preserve attribution and broker screens start with the relevant task',async()=>{
 const previous={location:globalThis.location,window:globalThis.window,document:globalThis.document};
 globalThis.location=new URL('https://portfolio.example/?collection=chosen');
 globalThis.window=new EventTarget();globalThis.document=new EventTarget();
 const server=await createServer({
  configFile:false,plugins:[react()],server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true},
  define:{'import.meta.env.VITE_GOOGLE_MAPS_EMBED_KEY':'undefined'},
 });
 try{
  const Header=(await server.ssrLoadModule('/src/PortfolioHeader.tsx')).default;
  const headerProps={exploring:true,staff:false,view:'split',saved:1,setView(){},openFavourites(){},onNavigate(){}};
  const header=load(renderToStaticMarkup(createElement(Header,headerProps)));
  assert.equal(header('.portfolio-header-buttons>button').length,2);
  assert.equal(header('.portfolio-views>button').length,3);
  assert.equal(header('.portfolio-views button[aria-pressed=true]').attr('aria-label'),'Split');
  assert.equal(header('.portfolio-header .friend-share-trigger,.portfolio-header .preferences-toggle').length,0);
  assert.equal(header('.portfolio-header-title').text(),'London New Homes Portfolio');
  const linkedHeader=load(renderToStaticMarkup(createElement(Header,{...headerProps,broker:{name:'Test Broker',slug:'owner-link',whatsapp:'+447900000001'}})));
  const brokerContact=new URL(linkedHeader('.portfolio-mobile-broker').attr('href'));
  assert.equal(brokerContact.pathname,'/447900000001');assert.ok(brokerContact.searchParams.get('text').includes('collection=chosen'));assert.equal(linkedHeader('.portfolio-mobile-broker').attr('aria-label'),'WhatsApp Test Broker');
  const staffHeader=load(renderToStaticMarkup(createElement(Header,{...headerProps,exploring:false,staff:true})));
  assert.equal(staffHeader('.portfolio-header-buttons>button').length,1);assert.equal(staffHeader('.portfolio-views').length,0);
  const Preferences=(await server.ssrLoadModule('/src/Preferences.tsx')).default;
  const preferences=load(renderToStaticMarkup(createElement(Preferences)));
  assert.equal(preferences('label select').length,2);assert.equal(preferences('.preferences-panel').length,0);
  const CommuteSearch=(await server.ssrLoadModule('/src/CommuteSearch.tsx')).default;
  const commuteItems=seed.developments.slice(0,4);
  const report={
   destination:{postcode:'EC2R 8AH',lat:51.514,lng:-.089},date:'2026-10-29',time:'08:30',mode:'cycle',maxMinutes:30,
   source:'Sample',checkedAt:'2026-10-28T10:00:00Z',
   results:[20,30,null,31].map((durationMinutes,i)=>durationMinutes===null
    ? {id:commuteItems[i].id,status:'unavailable'}
    : {id:commuteItems[i].id,status:'ok',durationMinutes}),
  };
  const commuteCount=applied=>load(renderToStaticMarkup(createElement(CommuteSearch,{
   items:commuteItems,report:applied,resetKey:1,onChange(){},
  })))('.commute-search-trigger small').text();
  assert.equal(commuteCount(report),'2 matches');
  assert.equal(commuteCount({...report,maxMinutes:15}),'0 matches');
  assert.equal(commuteCount(null),'');
  const Activity=(await server.ssrLoadModule('/src/StaffActivity.tsx')).default;
  const activity=load(renderToStaticMarkup(createElement(Activity,{request:async()=>[]})));
  assert.equal(activity('.activity-filters input[type=date]').length,2);
  assert.equal(activity('.activity-filters label').length,7);
  assert.equal(activity('.activity-advanced[open]').length,0);
  assert.equal(activity('.activity-advanced label').length,4);
  assert.equal(activity('select[aria-label="Reporting office"] option[value="uk-apac"]').text(),'UK APAC');
  const Detail=(await server.ssrLoadModule('/src/Detail.tsx')).default;
  const base={d:seed.developments[0],stations:[],network:null,saved:false,toggleFavourite(){},close(){}};
  const broker={name:'Test Broker',slug:'owner-link',whatsapp:'+447900000001',photo:'data:image/jpeg;base64,cGhvdG8='};
  const $=load(renderToStaticMarkup(createElement(Detail,{...base,broker,collection:'chosen'})));
  const links=$('a[href^="https://wa.me/"]');assert.equal(links.length,1);assert.equal(links.closest('.detail-viewing-bar').length,1);
  const enquiry=new URL(links.attr('href'));assert.equal(enquiry.pathname,'/447900000001');
  assert.match(enquiry.searchParams.get('text'),/current availability, pricing and viewing options/);
  assert.match(enquiry.searchParams.get('text'),/collection=chosen/);
  assert.match(links.text(),/Enquire on WhatsApp/);
  assert.equal($('.detail-broker-identity strong').text(),'Test Broker');
  assert.equal($('.detail-broker-avatar img').attr('src'),broker.photo);
  const streetViewDetail=load(renderToStaticMarkup(createElement(Detail,{...base,d:{...base.d,sample:false},broker,collection:'chosen'})));
  const streetViewLink=streetViewDetail('.detail-actions .development-street-view');
  assert.equal(streetViewLink.text().trim(),'Street View');
  assert.equal(streetViewLink.attr('target'),'_blank');
  assert.equal(streetViewLink.attr('rel'),'noopener noreferrer');
  const streetViewUrl=new URL(streetViewLink.attr('href'));
  assert.equal(streetViewUrl.origin,'https://www.google.com');
  assert.equal(streetViewUrl.pathname,'/maps/@');
  assert.deepEqual(Object.fromEntries(streetViewUrl.searchParams),{
   api:'1',map_action:'pano',viewpoint:`${base.d.lat},${base.d.lng}`,
  });
  for(const d of [{...base.d,sample:true},{...base.d,sample:false,lat:91}]){
   const noStreetView=load(renderToStaticMarkup(createElement(Detail,{...base,d})));
   assert.equal(noStreetView('.development-street-view').length,0);
  }
  const personal=load(renderToStaticMarkup(createElement(Detail,{...base,broker:{...broker,photo:undefined}})));
  assert.equal(personal('.detail-broker-avatar').text(),'TB');
  assert.match(new URL(personal('.detail-enquiry-action').attr('href')).searchParams.get('text'),/broker=owner-link/);
  globalThis.location=new URL('https://portfolio.example/?utm_source=qa');
  const publicDetail=load(renderToStaticMarkup(createElement(Detail,base)));
  const publicEnquiry=publicDetail('.detail-viewing-bar a.detail-enquiry-action');
  assert.equal(publicEnquiry.length,1);
  const publicChat=new URL(publicEnquiry.attr('href'));
  assert.equal(publicChat.origin,'https://wa.me');
  assert.equal(publicChat.pathname,'/447711939577');
  const developmentUrl=new URL('https://portfolio.example/');
  developmentUrl.searchParams.set('development',base.d.id);
  assert.equal(publicChat.searchParams.get('text'),`Hi, I’d like to enquire about ${base.d.name}. Could you share more information?\n${developmentUrl.href}`);
  assert.equal(publicDetail('.detail-broker-identity strong').text(),'JLL Residential');
  assert.equal(publicDetail('.detail-broker-role').length,0);
  assert.equal(publicDetail('.detail-broker-help').text(),'Speak to us about availability, pricing or booking a viewing.');
  assert.equal(publicDetail('.detail-broker-avatar img').attr('src'),'/images/jll-logo.svg');
  assert.equal(publicDetail('.viewing-copy').length,0);
  const campaign=await server.ssrLoadModule('/src/YourFirstHome.tsx');
  globalThis.location=new URL('https://portfolio.example/?collection='+YOUR_FIRST_HOME_SLUG+'&broker='+broker.slug);
  const campaignBroker={...broker,campaign:'your-first-home'};
  const campaignBar=load(renderToStaticMarkup(createElement(campaign.YourFirstHomeBar,{broker:campaignBroker,count:2,onExplore(){},onInformation(){},onContact(){}})));
  const calculator=load(renderToStaticMarkup(createElement(campaign.YourFirstHomeInformation,{items:seed.developments.slice(0,2),broker:campaignBroker,close(){}})));
  const campaignDetail=load(renderToStaticMarkup(createElement(Detail,{...base,broker:campaignBroker,collection:YOUR_FIRST_HOME_SLUG})));
  for(const href of [campaignBar('a.yfh-whatsapp').attr('href'),calculator('a.yfh-team-cta').attr('href'),campaignDetail('.detail-enquiry-action').attr('href')]){
   const chat=new URL(href);assert.equal(chat.pathname,'/447900000001');
   assert.match(chat.searchParams.get('text'),/Hi Test Broker/);
   assert.match(chat.searchParams.get('text'),/broker=owner-link/);
   assert.ok(chat.searchParams.get('text').includes('collection='+YOUR_FIRST_HOME_SLUG));
  }
  assert.equal(campaignBar('a.yfh-whatsapp').attr('aria-label'),'WhatsApp Test Broker');
  assert.ok(new URL(campaignDetail('.detail-enquiry-action').attr('href')).searchParams.get('text').includes('development='+base.d.id));
  const publicCampaign={name:'Your First Home team',slug:'your-first-home',whatsapp:'447354821292',campaign:'your-first-home'};
  globalThis.location=new URL('https://portfolio.example/?collection='+YOUR_FIRST_HOME_SLUG);
  const publicCampaignChat=new URL(campaign.yourFirstHomeContact(publicCampaign));
  assert.equal(publicCampaignChat.pathname,'/447354821292');assert.ok(!publicCampaignChat.searchParams.get('text').includes('broker='));
  for(const props of [{preview:true},{preview:true,broker},{brokerLoading:true}]){
   const unavailable=load(renderToStaticMarkup(createElement(Detail,{...base,...props})));
   assert.equal(unavailable('.detail-enquiry-action').length,0);
   assert.equal(unavailable('button[aria-label="Close development"]').length,1);
  }
  const Stock=(await server.ssrLoadModule('/src/Admin.tsx')).default;
  const staff={id:'qa',name:'QA',role:'admin',whatsapp:'+447900000001',shareSlug:'qa'},request=async()=>[];
  const stock=load(renderToStaticMarkup(createElement(Stock,{items:seed.developments,user:staff,request,onChange:async()=>{}})));assert.notEqual(stock('.admin-grid').attr('hidden'),undefined);assert.ok(stock('.admin-row').length>0);
  const pending={id:'pending-demo',name:'Pending demo',version:1,data:seed.developments[0],teamNote:'',assignedTo:null,notes:[],issues:[],sourceUrls:['https://development.example'],attempts:[],status:'needs_input'};
  const pendingEditor=load(renderToStaticMarkup(createElement(Stock,{items:[],user:staff,request,onChange:async()=>{},pending,pendingAssignees:[{id:'qa',name:'QA',role:'admin'},{id:'manager',name:'Stock Manager',role:'broker_admin'}]})));
  assert.equal(pendingEditor('.pending-assignment-panel form button[type=submit]').text().trim(),'Save assignment & notes');
  assert.equal(pendingEditor('.pending-assignment-panel select option').length,3);
  assert.ok(pendingEditor('.admin-page').html().indexOf('pending-assignment-panel')<pendingEditor('.admin-page').html().indexOf('pending-review-panel'));
  assert.ok(pendingEditor('.draft-actions button').first().text().includes('Save development draft'));
  const Collections=(await server.ssrLoadModule('/src/StaffCollections.tsx')).default;
  const collections=load(renderToStaticMarkup(createElement(Collections,{items:seed.developments,request,user:staff})));assert.notEqual(collections('.collection-form-panel').attr('hidden'),undefined);assert.equal(collections('.collection-saved-panel').attr('hidden'),undefined);
  const Shortcut=(await server.ssrLoadModule('/src/StaffYourFirstHome.tsx')).YourFirstHomeShortcut;
  const missingPhone=load(renderToStaticMarkup(createElement(Shortcut,{request,user:{...staff,whatsapp:''},onOpen(){}})));
  assert.equal(missingPhone('.yfh-shortcut-actions button[disabled]').length,1);
  const Home=(await server.ssrLoadModule('/src/StaffHome.tsx')).default;
  const home=load(renderToStaticMarkup(createElement(Home,{user:staff,request,navigate(){}})));
  assert.deepEqual(home('.workspace-task strong').map((_,node)=>home(node).text()).get(),['Buyer collections','PDF brochures']);
  assert.equal(home('.workspace-link-actions a').attr('href'),'https://portfolio.example/?broker=qa');
  assert.match(home('.workspace-link-actions button').text(),/Copy portfolio link/);
  assert.equal(home('.workspace-insights h2').text(),'Portfolio activity');
  const missingWhatsApp=load(renderToStaticMarkup(createElement(Home,{user:{...staff,role:'broker',whatsapp:''},request,navigate(){}})));
  assert.equal(missingWhatsApp('.workspace-link-actions a').length,0);
  assert.equal(missingWhatsApp('.workspace-review-summary').length,0);
  assert.match(missingWhatsApp('.workspace-link-actions button').text(),/Set up my profile/);
  assert.doesNotMatch(missingWhatsApp('.workspace-aside-card').text(),/Manage buyer access/);
  assert.equal(missingWhatsApp('.workspace-insights').length,0);
  const managerHome=load(renderToStaticMarkup(createElement(Home,{user:{...staff,role:'broker_admin'},request,navigate(){}})));
  assert.deepEqual(managerHome('.workspace-work > section > header > h2').map((_,node)=>managerHome(node).text()).get(),['Buyer materials','Development reviews']);
  assert.equal(managerHome('.workspace-insights').length,0);
  const consultantHome=load(renderToStaticMarkup(createElement(Home,{user:{...staff,role:'development_consultant'},request,navigate(){}})));
  assert.deepEqual(consultantHome('.workspace-work > section > header > h2').map((_,node)=>consultantHome(node).text()).get(),['Development reviews']);
  assert.equal(consultantHome('.workspace-home-aside, .workspace-task').length,0);
 }finally{await server.close();for(const [key,value] of Object.entries(previous)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}}
});
