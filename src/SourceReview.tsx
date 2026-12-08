import {useEffect, useRef, useState} from 'react';
import {sourceFieldName as fieldName} from '../shared/source-review';
import {JLL_NEW_HOMES_URL, JLL_STOCK_FILE_LIMIT, readSavedJllSearch} from '../shared/jll-stock-search';
import type {StaffRequest} from './staff-types';

type Difference = {field: string; current: unknown; website: unknown; version: string};
type ScanChange = {id: string; name: string} & (
  {kind: 'added' | 'missing'} | {kind: 'matched'; updated: string[]; review: string[]; keptPhotos: boolean}
);
type Scan = {
  at: string; trigger: 'browser' | 'manual' | 'scheduled'; status: 'completed' | 'failed' | 'superseded';
  imported?: number; skipped?: number; note?: string; changes: ScanChange[];
  emailDelivery?: 'sent' | 'pending' | 'unconfirmed';
};
type Report = {
  changes: {id: string; name: string; fields: Difference[]}[];
  runs: Scan[];
  scanMode?: 'browser' | 'website';
  emailConfigured?: boolean;
  stockBrowserExpiresAt?: number | null;
};
const deliveryLabels = {
  sent: 'Update email submitted for delivery.',
  pending: 'Update email pending.',
  unconfirmed: 'Update email delivery unconfirmed.',
};
const scanDate = new Intl.DateTimeFormat('en-GB', {dateStyle:'medium', timeStyle:'short', timeZone:'Europe/London'});
const display = (value: unknown) => Array.isArray(value) ? value.join('\n') || 'Not supplied' :
  value && typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value ?? 'Not supplied');

function ScanResult({change}: {change: ScanChange}) {
  return <li><strong>{change.name}</strong>{change.kind === 'added' ? ' — Added from a new website listing.' :
    change.kind === 'missing' ? ' — Kept in portfolio stock because it was absent from the website scan.' : 'updated' in change && <ul>
      {change.updated.length > 0 && <li>Updated {change.updated.map(fieldName).join(', ')} from the website.</li>}
      {change.review.length > 0 && <li>Kept manual values for {change.review.map(fieldName).join(', ')}. A reviewer can decide which values to keep.</li>}
      {change.keptPhotos && <li>Kept existing photography because the website supplied no images.</li>}
    </ul>}</li>;
}

export default function SourceReview({refreshKey,request,onChange,canResolve=true,canImport=false}: {
  refreshKey: unknown; request: StaffRequest; onChange: () => Promise<void>; canResolve?: boolean; canImport?: boolean;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [additionalEmail, setAdditionalEmail] = useState('');
  const [sendingExamples, setSendingExamples] = useState(false);
  const [exampleMessage, setExampleMessage] = useState('');
  const exampleRequest = useRef<{email: string; id: string} | null>(null);

  useEffect(() => {
    let current = true;
    request('source-review', undefined, 'GET')
      .then(value => {if (current) setReport(value);})
      .catch(error => {if (current) setMessage(error.message);});
    return () => {current = false;};
  }, [request, refreshKey]);

  async function updateStock(savedPage?: File) {
    setBusy(true);
    setMessage('');
    try {
      if (savedPage && savedPage.size > JLL_STOCK_FILE_LIMIT) {
        throw Error('Save the JLL search as Web Page, HTML Only and choose a file under 3 MB.');
      }
      const snapshot = savedPage ? readSavedJllSearch(await savedPage.text()) : undefined;
      const result = await request(snapshot ? 'sync/browser' : 'sync', snapshot);
      setMessage(result.status === 'superseded' ? result.note :
        `${result.imported} listings checked · ${result.skipped.length} skipped · ${result.conflicts ?? 0} field differences awaiting review.`);
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      setReport(await request('source-review', undefined, 'GET'));
      await onChange();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The stock update could not complete.');
    } finally { setBusy(false); }
  }

  async function changeBrowserAuthorisation(method: 'POST' | 'DELETE') {
    setBusy(true);
    setMessage('');
    try {
      await request('stock-browser', undefined, method);
      setReport(await request('source-review', undefined, 'GET'));
      setMessage(method === 'POST' ? 'Browser authorised for daily JLL stock imports.' : 'Daily browser authorisation revoked.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update the browser authorisation.');
    } finally {setBusy(false);}
  }

  async function resolve(id: string, difference: Difference, choice: 'keep' | 'website') {
    setBusy(true);
    setMessage('');
    try {
      await request('source-review', {id, field:difference.field, choice, version:difference.version});
      setReport(await request('source-review', undefined, 'GET'));
      setMessage(choice === 'keep' ? 'Manual value kept. The same website value stays resolved.' : 'Website value accepted.');
      await onChange();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to save the review.');
    } finally {setBusy(false);}
  }

  async function sendExamples() {
    const email = additionalEmail.trim();
    if (exampleRequest.current?.email !== email) exampleRequest.current = {email, id: crypto.randomUUID()};
    setSendingExamples(true);
    setExampleMessage('');
    try {
      const {sent} = await request('stock-email/examples', {additionalEmail:email, requestId:exampleRequest.current.id});
      setExampleMessage(`${sent} example emails submitted for delivery.`);
      exampleRequest.current = null;
    } catch (error) {
      setExampleMessage(error instanceof Error ? error.message : 'Could not send the example emails.');
    } finally {setSendingExamples(false);}
  }

  const awaitingReview = report?.changes ?? [];
  return <section className="admin-panel source-review">
    <h2>Website stock updates</h2>
    <p>Compare website changes with the live portfolio. Manual values stay live until a reviewer accepts the website value.</p>
    {canImport && <form onSubmit={event => {event.preventDefault(); if (file) void updateStock(file);}}>
      <p>{report?.scanMode === 'browser' ? 'Stock updates use a fresh copy of the JLL search saved in your browser.' :
        'Use a saved browser copy if the website scan fails.'}</p>
      <p><a href={JLL_NEW_HOMES_URL} target="_blank" rel="noopener noreferrer">Open JLL new homes search</a>
        {' · Save the page as Web Page, HTML Only, then choose the HTML file.'}</p>
      <label>Saved JLL search page <input ref={fileInput} type="file" accept=".html,.htm,text/html" disabled={busy}
        onChange={event => setFile(event.target.files?.[0] ?? null)}/></label>
      <div className="action-row">
        <button className="primary" type="submit" disabled={!file || busy}>{busy ? 'Checking stock…' : 'Import website stock'}</button>
        {report?.scanMode === 'website' && <button type="button" disabled={busy} onClick={() => void updateStock()}>Scan website now</button>}
      </div>
    </form>}
    {message && <p role="status">{message}</p>}
    {canImport && report && report.stockBrowserExpiresAt !== undefined && <details>
      <summary>Daily browser stock import</summary>
      {report.stockBrowserExpiresAt ? <>
        <p>A browser is authorised until {scanDate.format(new Date(report.stockBrowserExpiresAt))} UK time.</p>
        <div className="action-row">
          <a href="/stock-import" target="_blank" rel="noopener">Open daily stock import</a>
          <button type="button" disabled={busy} onClick={() => void changeBrowserAuthorisation('DELETE')}>Revoke browser authorisation</button>
        </div>
      </> : report.scanMode === 'browser' ? <>
        <p>Give this browser 90 days of access to the JLL stock import. You can revoke it here.</p>
        <button type="button" className="primary" disabled={busy} onClick={() => void changeBrowserAuthorisation('POST')}>Authorise this browser</button>
      </> : <p>Switch to browser stock imports to authorise this browser.</p>}
    </details>}
    {report?.emailConfigured !== undefined && <details>
      <summary>Send example stock emails</summary>
      {report.emailConfigured ? <form onSubmit={event => {event.preventDefault(); void sendExamples();}}>
        <p>Send example website scan and staff stock digest emails to the stock alert address.</p>
        <label>Additional recipient <input type="email" value={additionalEmail} maxLength={254}
          onChange={event => setAdditionalEmail(event.target.value)}/></label>
        <button type="submit" disabled={sendingExamples}>{sendingExamples ? 'Sending…' : 'Send example emails'}</button>
        {exampleMessage && <p role="status">{exampleMessage}</p>}
      </form> : <p>Stock email delivery is awaiting configuration.</p>}
    </details>}
    {report && <>
      <h3>Needs review ({awaitingReview.length})</h3>
      {!awaitingReview.length && <p>No website differences awaiting review.</p>}
      {awaitingReview.map(development => <details key={development.id}>
        <summary>{development.name} · {development.fields.length} {development.fields.length === 1 ? 'difference' : 'differences'}</summary>
        {development.fields.map(change => <section className="source-difference" key={change.field}>
          <h4>{fieldName(change.field)}</h4>
          <div className="source-value-grid">
            <div><strong>Live manual value</strong><pre>{display(change.current)}</pre></div>
            <div><strong>Latest website value</strong><pre>{display(change.website)}</pre></div>
          </div>
          {change.field === 'bedrooms' && <p>Using the website options also clears prices for any bedroom types it removes.</p>}
          {canResolve && <div className="action-row">
            <button type="button" disabled={busy} className="primary" onClick={() => void resolve(development.id, change, 'keep')}>Keep manual value</button>
            <button type="button" disabled={busy} onClick={() => void resolve(development.id, change, 'website')}>Use website value</button>
          </div>}
        </section>)}
      </details>)}
      <details>
        <summary>Website scan history{report.runs.length > 0 && ' · Last scan ' + scanDate.format(new Date(report.runs[0].at))}</summary>
        {!report.runs.length && <p>Scan results will appear after the next refresh.</p>}
        {report.runs.map((run, index) => <details key={run.at + index} className="source-scan">
          <summary>{scanDate.format(new Date(run.at))} · {run.trigger === 'browser' ? 'Browser import' : run.trigger === 'scheduled' ? 'Daily scan' : 'Manual scan'} · {
            run.status === 'completed' ? run.changes.length + (run.changes.length === 1 ? ' development' : ' developments') :
              run.status === 'failed' ? 'Could not read website' : 'Newer scan already applied'
          }</summary>
          {run.status === 'completed' ? <>
            {run.imported !== undefined && <p>{run.imported} website listings checked{run.skipped ? ' · ' + run.skipped + ' skipped by listing checks' : ''}</p>}
            {run.changes.length ? <ul>{run.changes.map(change => <ScanResult key={change.id} change={change}/>)}</ul> :
              <p>The scan found no updates or review items for these developments.</p>}
          </> : <p>{run.note ?? 'The portfolio kept its existing stock.'}</p>}
          {run.emailDelivery && <p>{deliveryLabels[run.emailDelivery]}</p>}
        </details>)}
      </details>
    </>}
  </section>;
}
