import {useEffect, useState, type FormEvent} from 'react';
import {JLL_NEW_HOMES_URL, JLL_STOCK_FILE_LIMIT} from '../shared/jll-stock-search';

type ImportStatus = {
  enabled: boolean;
  authorised: boolean;
  completed: {at: string; imported: number; skipped: number; applied: number; review: number} | null;
};

async function requestStockImport(body?: string, signal?: AbortSignal): Promise<ImportStatus> {
  const response = await fetch('/api/stock-browser', {
    cache:'no-store', signal,
    ...(body === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw Error(result?.error ?? 'The portfolio could not complete the stock request.');
  return result;
}

export default function BrowserStockImport() {
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    requestStockImport(undefined, abort.signal).then(setStatus).catch(error => {
      if (!abort.signal.aborted) setError(error.message);
    });
    return () => abort.abort();
  }, []);

  async function importStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget).get('stock');
    if (typeof data !== 'string' || !data.trim()) return;
    setBusy(true);
    setError('');
    try { setStatus(await requestStockImport(data)); }
    catch (error) { setError(error instanceof Error ? error.message : 'The stock import could not complete.'); }
    finally { setBusy(false); }
  }

  return <main className="staff-portal" dir="ltr" lang="en">
    <section className="admin-panel" aria-labelledby="browser-stock-title">
      <h1 id="browser-stock-title">Daily JLL stock import</h1>
      {error && <p role="alert">{error}</p>}
      {!status && !error && <p role="status">Checking this browser’s authorisation…</p>}
      {status && !status.enabled && <p>Daily browser stock imports are paused.</p>}
      {status?.enabled && !status.authorised && <p>Authorise this browser in Website stock updates.</p>}
      {status?.enabled && status.authorised && <>
        <p>This browser is authorised to import JLL stock.</p>
        {status.completed ? <p role="status">
          Today’s stock import is complete. {status.completed.imported} listings checked, {status.completed.skipped} skipped,
          {' '}{status.completed.applied} developments updated, {status.completed.review} field differences awaiting review.
        </p> : <form onSubmit={importStock}>
          <label>JLL search data <textarea name="stock" rows={6} required maxLength={JLL_STOCK_FILE_LIMIT}
            spellCheck={false} autoComplete="off" disabled={busy}/></label>
          <button className="primary" type="submit" disabled={busy}>{busy ? 'Checking stock…' : 'Import verified JLL stock'}</button>
          <p><a href={JLL_NEW_HOMES_URL} target="_blank" rel="noopener noreferrer">Open JLL new homes search</a></p>
        </form>}
      </>}
      <a href="/?staff=developments#admin">Website stock updates</a>
    </section>
  </main>;
}
