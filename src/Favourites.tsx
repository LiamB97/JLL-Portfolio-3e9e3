import WhatsAppIcon from './WhatsAppIcon';
import DevelopmentPhoto from './DevelopmentPhoto';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowUpRight,Check,Copy,Heart,Trash2,X} from 'lucide-react';
import {track} from './analytics';
import {useLocale} from './i18n';
import {whatsappMessage} from './shortlist';
import type {Development,BrokerCard} from './types';
export default function Favourites({items,ids,toggle,persistent,collection,close,open,focusId,broker=null}:{items:Development[];ids:string[];toggle:(id:string)=>void;persistent:boolean;collection?:string;focusId?:string;broker?:BrokerCard|null;close:()=>void;open:(id:string)=>void}){
 const {t,language}=useLocale();
 const panel=useRef<HTMLElement>(null),text=useRef<HTMLTextAreaElement>(null);const [copied,setCopied]=useState(false),[manual,setManual]=useState(false);
 const saved=ids.flatMap(id=>{const d=items.find(x=>x.id===id);return d?[d]:[];});const missing=ids.length-saved.length;const message=whatsappMessage(saved,location.origin,collection,language,broker?.slug);
 const returnTarget = useRef<HTMLButtonElement>(null);
 const targetId = focusId && (saved.find(d => d.id === focusId) ?? saved[0])?.id;
 const exploreButton=useRef<HTMLButtonElement>(null);
 const pendingRemoval=useRef<{button:HTMLButtonElement;index:number}|null>(null);
 function rememberRemoval(button:HTMLButtonElement,index:number){
  pendingRemoval.current=document.activeElement===button?{button,index}:null;
 }
 useLayoutEffect(()=>{
  const pending=pendingRemoval.current;
  if(!pending)return;
  pendingRemoval.current=null;
  if(pending.button.isConnected||document.activeElement!==document.body)return;
  const buttons=panel.current?.querySelectorAll<HTMLButtonElement>('[data-remove-favourite]');
  const target=buttons?.[Math.min(pending.index,buttons.length-1)]??exploreButton.current;
  target?.focus();
 });
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;(returnTarget.current ?? panel.current)?.focus();const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close();if(e.key==='Tab'){const nodes=Array.from(panel.current?.querySelectorAll<HTMLElement>('button,a[href],textarea')||[]);const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel.current)){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};document.addEventListener('keydown',key);return()=>{document.removeEventListener('keydown',key);previous?.focus();};},[]);
 async function copy(){try{await navigator.clipboard.writeText(message);setCopied(true);setManual(false);track('shortlist_copy',{saved_count:saved.length,surface:'shortlist'});}catch{setManual(true);text.current?.focus();text.current?.select();}}
 return <div className="modal-backdrop" onClick={e=>{if(e.target===e.currentTarget)close();}}><section ref={panel} className="favourites-panel" role="dialog" aria-modal="true" aria-labelledby="favourites-title" tabIndex={-1}><div className="favourites-heading"><div><p className="eyebrow">{t("Your London shortlist")}</p><h1 id="favourites-title"><Heart size={22}/> {t("Your favourites")}</h1></div><button aria-label={t("Close favourites")} onClick={close}><X size={21}/></button></div><p className="muted">{t("Save homes as you explore, then send your selection back to the broker who shared this portfolio. No sign-in needed.")}</p><p className="shortlist-storage">{t(persistent?'Saved on this browser and device.':'Browser storage is unavailable. Your favourites will only last for this visit.')}</p>{saved.length?<><div className="shortlist-homes">{saved.map((d,index)=><div className="shortlist-home" key={d.id}><button className="shortlist-home-link" ref={d.id === targetId ? returnTarget : undefined} onClick={()=>open(d.id)}><DevelopmentPhoto development={d} loading="lazy" decorative/><span><strong>{d.name}</strong><small>{d.area} · {d.postcode}</small></span></button><button data-remove-favourite aria-label={'Remove '+d.name+' from favourites'} onClick={e=>{rememberRemoval(e.currentTarget,index);toggle(d.id);setCopied(false);}}><Trash2 size={16}/></button></div>)}</div><h2>{t("Send your shortlist to your broker")}</h2><label className="shortlist-message-label">{t("Your WhatsApp message")}<textarea ref={text} readOnly rows={9} value={message} onFocus={e=>e.currentTarget.select()}/></label><div className="shortlist-actions action-row"><button className="primary whatsapp-action" onClick={()=>void copy()}>{copied?<Check size={16}/>:<Copy size={16}/>} {t(copied?'Copied':'Copy WhatsApp message')}</button>{broker&&<a onClick={()=>track('whatsapp_click',{surface:'shortlist',saved_count:saved.length})} className="whatsapp-open" href={'https://wa.me/'+broker.whatsapp.replace(/\D/g,'')+'?text='+encodeURIComponent(message)} target="_blank" rel="noopener noreferrer"><WhatsAppIcon size={16}/>{t('WhatsApp {name}',{name:broker.name})} <ArrowUpRight size={15}/></a>}</div>{manual&&<p role="status" className="muted">{t("Copying was blocked by your browser. The message is selected above so you can copy it manually.")}</p>}{copied&&<p role="status" className="muted">{t("Copied. Paste it into your existing WhatsApp conversation with your broker.")}</p>}</>:<div className="shortlist-empty"><Heart size={32}/><h2>{t("Your next home starts with a favourite.")}</h2><p>{t("Open a development and tap the heart to save it here.")}</p><button ref={exploreButton} onClick={close}>{t("Explore the map")}</button></div>}{missing>0&&<div className="shortlist-unavailable"><p>{missing} {t("saved development")}{missing===1?' is':'s are'} {t("no longer listed.")} {saved.length?'Only available developments are included in your message.':''}</p><button onClick={e=>{rememberRemoval(e.currentTarget,saved.length);ids.filter(id=>!items.some(d=>d.id===id)).forEach(toggle);}}>{t("Remove unavailable favourites")}</button></div>}</section></div>;
}
