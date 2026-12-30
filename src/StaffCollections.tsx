import TransportDefaults, {emptyTransportDefaults} from './TransportDefaults';
import EmailShare from './EmailShare';
import {collectionInvitation,portfolioLink} from '../shared/sharing';
import {buyerLanguage,buyerLanguages,collectionTitles,type BuyerLanguage} from '../shared/buyer-language';
import {shareCopy} from '../shared/share-copy';
import WhatsAppIcon from './WhatsAppIcon';
import WeChatIcon from './WeChatIcon';
import {useEffect, useRef, useState} from 'react';
import {Copy, ExternalLink, FileText, LockKeyhole, Plus, Star, Trash2} from 'lucide-react';
import type {Development} from './types';
import type {BrochureCollection, StaffCollection, StaffRequest, StaffUser} from './staff-types';
import {YourFirstHomeShortcut} from './StaffYourFirstHome';
import AdminSavedItems from './AdminSavedItems';

export default function StaffCollections({items, stockReady, request, user, active = true, onCampaign, onBrochure}: {
  items: Development[]; stockReady: boolean; request: StaffRequest; user: StaffUser; active?: boolean;
  onCampaign: () => void; onBrochure: (collection: BrochureCollection) => void;
}) {
  const [transport, setTransport] = useState(emptyTransportDefaults);
  const [collections, setCollections] = useState<StaffCollection[]>([]);
  const [selection, setSelection] = useState<string[]>([]);
  const [title, setTitle] = useState(collectionTitles.en);
  const [language, setLanguage] = useState<BuyerLanguage>('en');
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [wechatDraft, setWeChatDraft] = useState('');
  const wechatDraftField = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [protectedLink, setProtectedLink] = useState(false);
  const [savedVersion, setSavedVersion] = useState({fields: '', passwordProtected: false});
  const isAdmin = user.role === 'admin';
  const saved = collections.find(collection => collection.id === editing);
  // Keep unavailable picks in the editor until the broker confirms their removal.
  const selected = selection.filter(id => items.some(d => d.id === id));
  const unavailable = saved?.developmentIds.filter(id => selection.includes(id) && !selected.includes(id)) ?? [];
  const warning = !unavailable.length ? '' : unavailable.length === 1
    ? '1 saved development is unavailable. Saving will remove it from this collection.'
    : `${unavailable.length} saved developments are unavailable. Saving will remove them from this collection.`;
  const fields = {title, developmentIds: selected, transportDefaults: transport, language};
  const dirty = Boolean(link && (savedVersion.fields !== JSON.stringify(fields) || savedVersion.passwordProtected !== protectedLink));
  const choices = items.filter(d => `${d.name} ${d.area} ${d.postcode}`.toLowerCase().includes(query.toLowerCase()));
  const buyerLink = (collection: StaffCollection) => portfolioLink(location.origin, collection.slug, undefined, collection.language);
  const canStartBrochure = (collection: StaffCollection) =>
    collection.ownerId === user.id && collection.developmentIds.some(id => items.some(item => item.id === id));

  useEffect(() => {
    if (!active) return;
    let current = true;
    void request('collections', undefined, 'GET').then(data => {
      if (current) setCollections(data);
    }).catch(e => {
      if (current) setMessage(e.message);
    });
    return () => {current = false;};
  }, [active, request]);

  useEffect(() => {
    if (wechatDraft) {
      wechatDraftField.current?.focus();
      wechatDraftField.current?.select();
    }
  }, [wechatDraft]);

  async function save(rotate = false) {
    if (warning && !confirm(warning + (rotate ? '\n\nReplace the password and save changes?' : '\n\nSave changes?'))) return;
    setBusy(true);
    setMessage('');
    const passwordAction = rotate ? 'rotate' : protectedLink !== savedVersion.passwordProtected
      ? (protectedLink ? 'protect' : 'remove') : undefined;
    try {
      const collection: StaffCollection = await request(editing ? 'collections/' + editing : 'collections',
        {...fields, passwordAction});
      if (unavailable.length) setSelection(old => old.filter(id => !unavailable.includes(id)));
      setCollections(old => editing ? old.map(row => row.id === collection.id ? collection : row) : [...old, collection]);
      setSavedVersion({fields: JSON.stringify(fields), passwordProtected: collection.passwordProtected});
      setProtectedLink(collection.passwordProtected);
      setEditing(collection.id);
      setLink(buyerLink(collection));
      setMessage(rotate ? 'New collection password generated.' : 'Collection saved. Copy the link to share with your buyer.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to save.');
    } finally {
      setBusy(false);
    }
  }

  function fresh() {
    setEditorOpen(true);
    setQuery('');
    setTransport(emptyTransportDefaults());
    setEditing(null);
    setSelection([]);
    setTitle(collectionTitles.en);
    setLanguage('en');
    setLink('');
    setProtectedLink(false);
    setSavedVersion({fields: '', passwordProtected: false});
    setMessage('');
    setWeChatDraft('');
  }

  function edit(collection: StaffCollection) {
    if (!stockReady) return;
    const ids = collection.developmentIds.filter(id => items.some(d => d.id === id));
    const defaults = collection.transportDefaults ?? emptyTransportDefaults();
    setSavedVersion({
      fields: JSON.stringify({title: collection.title, developmentIds: ids, transportDefaults: defaults, language: buyerLanguage(collection.language)}),
      passwordProtected: collection.passwordProtected,
    });
    setEditorOpen(true);
    setQuery('');
    setTransport(defaults);
    setEditing(collection.id);
    setTitle(collection.title);
    setLanguage(buyerLanguage(collection.language));
    setSelection(collection.developmentIds);
    setLink(buyerLink(collection));
    setProtectedLink(Boolean(collection.passwordProtected));
    setMessage('');
    setWeChatDraft('');
  }

  function shareEvent(event: string, failure: string, collectionId = editing) {
    void request('activity', {event, collectionId}).catch(() => setMessage(failure));
  }

  async function copyForWeChat(collection: StaffCollection) {
    const draft = collectionInvitation(buyerLink(collection));
    setWeChatDraft('');
    try {
      await navigator.clipboard.writeText(draft);
      setMessage('WeChat message copied. Paste it into your conversation.');
      shareEvent('collection_link_copy', 'WeChat message copied. Activity could not be saved.', collection.id);
    } catch {
      setWeChatDraft(draft);
      setMessage('Select and copy the WeChat message below.');
    }
  }

  async function remove(collection: StaffCollection) {
    if (!confirm('Stop sharing this collection? Existing links will no longer open it.')) return;
    setBusy(true);
    try {
      await request('collections/' + collection.id, undefined, 'DELETE');
      forgetCollections([collection.id]);
      setMessage('Collection link removed.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to remove the link.');
    } finally {
      setBusy(false);
    }
  }

  function forgetCollections(ids: string[]) {
    const removed = new Set(ids);
    setWeChatDraft('');
    setCollections(old => old.filter(row => !removed.has(row.id)));
    if (editing && removed.has(editing)) {
      fresh();
      setEditorOpen(false);
    }
  }

  async function bulkDelete(ids: string[]) {
    const result: {removedIds: string[]} = await request('collections/bulk-delete', {ids});
    forgetCollections(ids);
    return result.removedIds.length;
  }

  function collectionActions(collection: StaffCollection) {
    return <>
      {canStartBrochure(collection) && <button className="primary collection-create-brochure" disabled={busy}
        aria-label={'Create brochure from ' + collection.title} onClick={() => onBrochure(collection)}><FileText size={17}/> Create brochure</button>}
      <button type="button" disabled={busy} onClick={() => void copyForWeChat(collection)}>
        <WeChatIcon size={17}/> Copy for WeChat
      </button>
      <a href={buyerLink(collection)} target="_blank" rel="noopener noreferrer">Preview <ExternalLink size={13}/></a>
      <button disabled={busy || !stockReady} onClick={() => edit(collection)}>Edit & share</button>
      {!isAdmin && <button aria-label={'Delete ' + collection.title} onClick={() => void remove(collection)} disabled={busy}><Trash2 size={14}/> Remove</button>}
    </>;
  }

  function collectionDetails(collection: StaffCollection) {
    return <>
      {collection.developmentIds.length} featured {collection.developmentIds.length === 1 ? 'development' : 'developments'}
      {collection.language && collection.language !== 'en' && <> · {buyerLanguages.find(option => option.value === collection.language)?.label}</>}
      {collection.password && <> · {collection.passwordProtected ? 'Password protected' : 'Portfolio password required'}</>}
    </>;
  }

  return <section className="staff-section">
    {!editorOpen&&<YourFirstHomeShortcut user={user} request={request} onOpen={onCampaign} active={active}/>}
    <div className="staff-section-title">
      <div><h1>{isAdmin ? 'Buyer collections' : 'Collections for your buyers'}</h1><p>{isAdmin ? 'Find saved collections by broker.' : 'Choose developments to feature on the buyer’s map.'}</p></div>
      <div className="action-row">
        {editorOpen ? <button disabled={busy} onClick={() => setEditorOpen(false)}>Back to saved collections</button>
          : (editing || selected.length > 0) && <button disabled={busy} onClick={() => setEditorOpen(true)}>Continue editing</button>}
        <button disabled={busy} className="primary" onClick={fresh}><Plus size={15}/> New collection</button>
      </div>
    </div>
    <div className={editorOpen ? 'collection-editor editing' : 'collection-editor'}>
      <section hidden={!editorOpen} className="admin-panel collection-form-panel">
        <h2><Star size={18}/> {editing ? 'Edit collection' : 'Create a featured collection'}</h2>
        <label>Buyer language<select value={language} onChange={event => {
          const next = buyerLanguage(event.target.value);
          if (title === collectionTitles[language]) setTitle(collectionTitles[next]);
          setLanguage(next);
        }}>{buyerLanguages.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label>Collection title<input value={title} maxLength={100} dir="auto" onChange={e => setTitle(e.target.value)}/></label>
        <label>Find developments<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Name, area or postcode"/></label>
        <p>{selected.length} selected · Choose up to 50 developments</p>
        {warning && <p role="alert"><strong>{warning}</strong></p>}
        <div className="collection-choices">
          {stockReady && !choices.length && <p>No developments match this search.</p>}
          {choices.map(d => <label className="collection-choice" key={d.id}>
            <input type="checkbox" checked={selected.includes(d.id)} disabled={!selected.includes(d.id) && selected.length >= 50}
              onChange={() => setSelection(old => old.includes(d.id) ? old.filter(id => id !== d.id) : [...old, d.id])}/>
            <span><strong>{d.name}</strong><small>{d.area} · {d.postcode}</small></span>
          </label>)}
        </div>
        <details className="collection-map-options">
          <summary>Map layers on opening <small>{transport.showLines || transport.showStations ? 'Custom transport settings' : 'Off by default'}</small></summary>
          <TransportDefaults value={transport} onChange={setTransport}/>
        </details>
        <label className="buyer-access-choice">
          <input type="checkbox" checked={protectedLink} disabled={busy} onChange={e => setProtectedLink(e.target.checked)}/>
          <span><strong>Password protect this collection</strong><small>Buyers enter a simple password generated when you save.</small></span>
        </label>
        <button className="primary" disabled={busy || !selected.length || !title.trim()} onClick={() => void save()}>{editing ? 'Save changes' : 'Create buyer link'}</button>
        <p>Use a general title without buyer details.</p>
        {dirty && <p role="status">Save your changes before sharing the buyer link.</p>}
        {link && !dirty && <div className="collection-share">
          <label>Buyer link<input aria-label="Buyer collection link" readOnly value={link} onFocus={e => e.currentTarget.select()}/></label>
          {saved?.password && <div className="buyer-share-password">
            <label>{saved.passwordProtected ? 'Collection password' : 'Portfolio password'}<input readOnly value={saved.password} onFocus={e => e.currentTarget.select()}/></label>
            <p>Share the password separately with your buyer.</p>
            <div className="action-row">
              <button onClick={() => void navigator.clipboard.writeText(saved.password!).then(() => setMessage('Password copied.'))
                .catch(() => setMessage('Select and copy the password manually.'))}><Copy size={15}/> Copy password</button>
              {saved.passwordProtected && <button disabled={busy || !stockReady || !selected.length} onClick={() => void save(true)}>Replace collection password</button>}
            </div>
          </div>}
          <div className="action-row">
            {saved && canStartBrochure(saved) && <button className="primary collection-create-brochure" disabled={busy}
              onClick={() => onBrochure(saved)}><FileText size={17}/> Create brochure</button>}
            <button onClick={() => void navigator.clipboard.writeText(link).then(() => {
              setMessage('Buyer link copied.');
              shareEvent('collection_link_copy', 'Link copied, but the activity count could not be saved.');
            }).catch(() => setMessage('Select the link above and copy it manually.'))}><Copy size={15}/> Copy link</button>
            {saved && <button type="button" onClick={() => void copyForWeChat(saved)}>
              <WeChatIcon size={17}/> Copy for WeChat
            </button>}
            <a className="whatsapp-action" href={'https://wa.me/?text=' + encodeURIComponent(collectionInvitation(link))} target="_blank" rel="noopener noreferrer"
              onClick={() => shareEvent('collection_whatsapp_click', 'WhatsApp opened, but the activity count could not be saved.')}>
              <WhatsAppIcon size={16}/> Share on WhatsApp
            </a>
          </div>
          <EmailShare link={link} contactOptions title={saved?.password ? shareCopy[buyerLanguage(saved.language)].privateSubject : saved?.title}
            items={saved?.password ? [] : (saved?.developmentIds ?? []).flatMap(id => {const d = items.find(item => item.id === id);return d ? [d] : [];})}
            onShare={() => shareEvent('collection_email_click', 'Email prepared, but the activity count could not be saved.')}/>
          <a href={link} target="_blank" rel="noopener noreferrer">Preview collection <ExternalLink size={13}/></a>
        </div>}
      </section>
      {isAdmin ? <div hidden={editorOpen}>
        <AdminSavedItems items={collections} noun="collection" disabled={busy} details={collectionDetails} actions={collectionActions}
          empty="No buyer collections have been saved." consequence="Links to these collections will stop opening." onDelete={bulkDelete}/>
      </div> : <section hidden={editorOpen} className="admin-panel collection-saved-panel">
        <h2>Your saved collections</h2>
        {!collections.length && <p>Create your first collection to highlight homes for a buyer. Your contact details stay attached to the link.</p>}
        {collections.map(collection => <div className="saved-collection" key={collection.id}>
          <strong>{collection.title}</strong>
          <p>{collection.developmentIds.length} featured developments</p>
          {collection.password && <p className="collection-password-status"><LockKeyhole size={14}/> {collection.passwordProtected ? 'Password protected' : 'Portfolio password required'}</p>}
          <div className="saved-collection-actions action-row">{collectionActions(collection)}</div>
        </div>)}
      </section>}
    </div>
    {message && <p role="status" className="admin-message">{message}</p>}
    {wechatDraft && <div className="admin-panel collection-share">
      <label>WeChat message<textarea ref={wechatDraftField} rows={4} readOnly dir="auto" value={wechatDraft}
        onFocus={event => event.currentTarget.select()}/></label>
    </div>}
  </section>;
}
