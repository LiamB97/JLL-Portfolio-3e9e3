import {buyerLanguages} from './buyer-language.ts';

export const eventNames=['page_view','development_view','favourite_add','favourite_remove','shortlist_open','shortlist_copy','whatsapp_click','portfolio_link_open','collection_open','view_change','filter_apply','search_used','language_change','web_vital'] as const;
export type AnalyticsEvent=typeof eventNames[number];
export type AnalyticsValues=Record<string,unknown>;
const identifiers=['development_id','broker_link_id','collection_id'];
const enums:Record<string,string[]>={surface:['map','list','detail','shortlist','broker_banner','portfolio'],view_mode:['map','split','list'],language:buyerLanguages.map(({value})=>value),link_kind:['general','broker','collection'],filter_kind:['bedrooms','property_type','region','area','budget'],metric_name:['LCP','INP','CLS'],metric_rating:['good','needs-improvement','poor']};
export function eventValues(raw:AnalyticsValues={}){const clean:Record<string,string|number>={};for(const key of identifiers)if(typeof raw[key]==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(raw[key] as string))clean[key]=raw[key] as string;for(const [key,allowed]of Object.entries(enums))if(typeof raw[key]==='string'&&allowed.includes(raw[key] as string))clean[key]=raw[key] as string;for(const key of ['result_count','saved_count'])if(typeof raw[key]==='number'&&Number.isInteger(raw[key])&&(raw[key] as number)>=0&&(raw[key] as number)<=9999)clean[key]=raw[key] as number;if(typeof raw.metric_value==='number'&&Number.isFinite(raw.metric_value)&&raw.metric_value>=0&&raw.metric_value<=3600000)clean.metric_value=Number(raw.metric_value.toFixed(3));return clean;}
export function cleanPageLocation(value:string){try{const u=new URL(value);return u.origin+'/';}catch{return '';}}
export function cleanReferrer(value:string){try{const u=new URL(value);return u.protocol==='https:'||u.protocol==='http:'?u.origin+'/':'';}catch{return '';}}
export function staffLocation(hash:string){return hash==='#admin'||hash.startsWith('#invite=')||hash.startsWith('#reset=');}
