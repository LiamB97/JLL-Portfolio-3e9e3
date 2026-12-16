import {useEffect, useRef, useState} from 'react';
import {ExternalLink, Pencil, Trash2, Undo2} from 'lucide-react';
import {reviewRegions, type ReviewRegion} from '../shared/development-review';
import {canReviewDevelopments} from '../shared/staff-roles';
import type {StaffRequest, StaffUser} from './staff-types';
import SourceReview from './SourceReview';

type DevelopmentSummary = {id: string; name: string; area: string; postcode: string; region: ReviewRegion | null};
type Review = {
  development: DevelopmentSummary & {bedrooms: number[]; unitPrices: Record<string, number>};
  assigneeId: string; assigneeName: string; assigneeActive: boolean;
  version: string; nextReminderAt: number; lastConfirmedAt?: number; lastFailureAt?: number;
};
type PriceEditor = {review: Review; values: Record<string, string>; removeBedrooms: number[]; addBedrooms: number[]};
export type ReviewWorkspace = {
  reviews: Review[]; developments: DevelopmentSummary[]; consultants: {id: string; name: string; email: string}[];
  canAssign: boolean; canViewAll: boolean; emailConfigured: boolean;
};

const formatDate = new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeZone: 'Europe/London'}).format;
const regions = [...reviewRegions, null] as const;
const regionLabel = (region: ReviewRegion | null) => region ?? 'No region';
const bedroomOptions = Array.from({length: 11}, (_, beds) => beds);
const bedroomName = (beds: number) => beds === 0 ? 'Studio' : beds === 1 ? '1 bedroom' : beds + ' bedrooms';

function hasPriceChanges({review, values, addBedrooms, removeBedrooms}: PriceEditor) {
  const {bedrooms, unitPrices} = review.development;
  return addBedrooms.length > 0 || removeBedrooms.length > 0 ||
    bedrooms.some(beds => (values[beds] ?? '') !== String(unitPrices[beds] ?? ''));
}

export default function StaffDevelopmentReviews({request, user, onStockChange}: {request: StaffRequest; user: StaffUser; onStockChange: () => Promise<void>}) {
  const [data, setData] = useState<ReviewWorkspace | null>(null);
  const [developmentId, setDevelopmentId] = useState('');
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [region, setRegion] = useState<ReviewRegion | null>(null);
  const [priceEditor, setPriceEditor] = useState<PriceEditor | null>(null);
  const [priceDrafts, setPriceDrafts] = useState(() => new Map<string, PriceEditor>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const developmentSelect = useRef<HTMLSelectElement>(null);

  async function refresh() {
    const next: ReviewWorkspace = await request('development-reviews', undefined, 'GET');
    setData(next);
  }

  useEffect(() => {void refresh().catch(e => setError(e.message));}, [request]);

  function selectDevelopment(id: string) {
    setDevelopmentId(id);
    setAssigneeIds(data?.reviews.filter(review => review.development.id === id).map(review => review.assigneeId) ?? []);
    setRegion(data?.developments.find(development => development.id === id)?.region ?? null);
  }

  async function saveReview(action: 'assign' | 'confirm' | 'save-prices', body: object, success: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await request('development-reviews', {...body, action});
      setMessage(success);
      try {
        await refresh();
        if (action === 'save-prices') await onStockChange();
      } catch {
        setError('The review list could not refresh. Select Refresh list for the latest details.');
      }
      return true;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to save the review.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const assignments = data?.reviews.filter(review => review.development.id === developmentId) ?? [];
  const assignedRegion = data?.developments.find(development => development.id === developmentId)?.region ?? null;
  const changed = assignedRegion !== region || assignments.length !== assigneeIds.length ||
    assignments.some(review => !assigneeIds.includes(review.assigneeId));
  const consultants = [
    ...(data?.consultants ?? []),
    ...assignments.filter(review => !review.assigneeActive).map(review => ({id: review.assigneeId, name: review.assigneeName + ' (reviews paused)'})),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const developments = [...(data?.developments ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const reviews = [...(data?.reviews ?? [])].sort((a, b) => a.nextReminderAt - b.nextReminderAt || a.development.name.localeCompare(b.development.name));

  function openPrices(review: Review) {
    const {id, unitPrices} = review.development;
    const draft = priceDrafts.get(id);
    const previous = priceEditor && hasPriceChanges(priceEditor) ? priceEditor : null;
    setPriceDrafts(current => {
      const next = new Map(current);
      if (previous) next.set(previous.review.development.id, previous);
      next.delete(id);
      return next;
    });
    setPriceEditor(draft ?? {
      review,
      values: Object.fromEntries(Object.entries(unitPrices).map(([beds, price]) => [beds, String(price)])),
      removeBedrooms: [],
      addBedrooms: [],
    });
  }

  async function savePrices(editor: PriceEditor) {
    const {review, values, removeBedrooms, addBedrooms} = editor;
    const unitPrices = Object.fromEntries(Object.entries(values)
      .filter(([key, value]) => {
        const beds = Number(key);
        return value !== '' && !removeBedrooms.includes(beds) &&
          (review.development.bedrooms.includes(beds) || addBedrooms.includes(beds));
      })
      .map(([beds, value]) => [beds, Number(value)]));
    const saved = await saveReview('save-prices', {
      developmentId: review.development.id,
      version: review.version,
      expectedBedrooms: review.development.bedrooms,
      expectedUnitPrices: review.development.unitPrices,
      removeBedrooms,
      addBedrooms,
      unitPrices,
    }, addBedrooms.length || removeBedrooms.length ? 'Bedroom options and prices saved.' : 'Bedroom prices saved.');
    if (saved) setPriceEditor(null);
  }

  return <section className="staff-section development-reviews">
    <h1>{user.role === 'admin' ? 'Review assignments' : 'Development reviews'}</h1>
    <p>{user.role === 'admin'
      ? 'Assign staff to check published details and bedroom prices.'
      : user.role === 'portfolio_lead'
        ? 'See who is reviewing each development, when it was last checked and when it is next due.'
        : 'Check the published description, pricing and availability, then confirm the details. Each confirmation starts a new 14-day review period.'}</p>
    {error && <p role="alert" className="admin-message">{error} <button type="button" disabled={busy} onClick={() => {
      setError('');setPriceEditor(null);void refresh().catch(e => setError(e.message));
    }}>Refresh list</button></p>}
    {message && <p role="status" className="admin-message">{message}</p>}
    {!data && !error && <p role="status">Loading reviews…</p>}
    <SourceReview request={request} refreshKey={data} canResolve={user.role !== 'portfolio_lead'} onChange={async () => {await refresh();await onStockChange();}}/>
    {data?.canAssign && <form className="admin-panel" onSubmit={event => {
      event.preventDefault();
      if (!developmentId || !changed || busy) return;
      void saveReview('assign', {
        developmentId, assigneeIds, expectedAssignments: Object.fromEntries(assignments.map(review => [review.assigneeId, review.version])),
        region, expectedRegion: assignedRegion,
      }, 'Region and review assignment saved.');
    }}>
      <h2>Assign reviews by region</h2>
      <p>{data.emailConfigured ? 'Due developments are grouped into one email per consultant.' : 'Automatic email delivery needs to be configured. You can assign reviews now.'}</p>
      <label>Published development<select ref={developmentSelect} value={developmentId} onChange={event => selectDevelopment(event.target.value)} disabled={busy} required>
        <option value="">Choose a development</option>
        {regions.map(group => {
          const stock = developments.filter(development => development.region === group);
          return stock.length > 0 && <optgroup key={regionLabel(group)} label={regionLabel(group)}>
            {stock.map(development => <option key={development.id} value={development.id}>{development.name} · {development.area}</option>)}
          </optgroup>;
        })}
      </select></label>
      <label>Region<select value={region ?? ''} onChange={event => setRegion(reviewRegions.find(group => group === event.target.value) ?? null)} disabled={busy || !developmentId}>
        <option value="">No region</option>
        {reviewRegions.map(group => <option key={group}>{group}</option>)}
      </select></label>
      <fieldset className="review-consultants" disabled={busy || !developmentId}>
        <legend>Reviewers</legend>
        {consultants.map(consultant => <label key={consultant.id}>
          <input type="checkbox" checked={assigneeIds.includes(consultant.id)} onChange={event => {
            setAssigneeIds(ids => event.target.checked ? [...ids, consultant.id] : ids.filter(id => id !== consultant.id));
          }}/>
          {consultant.name}{'email' in consultant && <> · {consultant.email}</>}
        </label>)}
      </fieldset>
      <button className="primary" disabled={busy || !developmentId || !changed}>Save region and assignment</button>
    </form>}
    {data && <section className="admin-panel">
      <h2>{data.canViewAll ? 'Assigned developments' : 'Your assigned developments'}</h2>
      {data.reviews.length === 0 && <p>No developments are assigned{data.canViewAll ? '.' : ' to you.'}</p>}
      {regions.map(group => {
        const assigned = new Map<string, Review[]>();
        for (const row of reviews) {
          if (row.development.region !== group) continue;
          const id = row.development.id;
          const assignments = assigned.get(id) ?? [];
          assignments.push(row);
          assigned.set(id, assignments);
        }
        if (!assigned.size) return null;
        return <section className="development-review-group" key={regionLabel(group)}>
          <h3>{regionLabel(group)}</h3>
          {[...assigned].map(([id, developmentReviews]) => {
            const ownAssignment = developmentReviews.find(row => row.assigneeId === user.id);
            const review = ownAssignment ?? developmentReviews[0];
            const ownReview = Boolean(ownAssignment && canReviewDevelopments(user.role));
            const canEditPrices = ownReview || data.canAssign;
            const priced = review.development.bedrooms.filter(beds => review.development.unitPrices[beds]).length;
            const editingPrices = priceEditor?.review.development.id === id ? priceEditor : null;
            const hasPriceDraft = priceDrafts.has(id);
            const bedrooms = editingPrices?.review.development.bedrooms ?? review.development.bedrooms;
            const available = [...new Set([...bedrooms, ...(editingPrices?.addBedrooms ?? [])])].sort((a, b) => a - b);
            const availableToAdd = bedroomOptions.filter(beds => !available.includes(beds));
            const removingAll = Boolean(editingPrices?.removeBedrooms.length && editingPrices.removeBedrooms.length === available.length);
            return <article className="development-review-row" key={id}>
              <div>
                <h4>{review.development.name}</h4>
                <p>{review.development.area} · {review.development.postcode}</p>
                {developmentReviews.map(row => <p key={row.assigneeId}>
                  {data.canViewAll && <>{row.assigneeName} · </>}
                  {row.lastConfirmedAt ? `Last confirmed ${formatDate(row.lastConfirmedAt)}` : 'Awaiting first review'} · {row.assigneeActive ? `Next review ${formatDate(row.nextReminderAt)}` : 'Reminders paused'}
                  {data.canAssign && row.lastFailureAt && <> · Previous email delivery unconfirmed</>}
                </p>)}
                {(ownReview || data.canViewAll) && <p>{priced} of {review.development.bedrooms.length} bedroom prices entered</p>}
                {hasPriceDraft && <p>Unsaved bedroom changes</p>}
              </div>
              <div className="action-row">
                <a className="back-link" href={'/?development=' + encodeURIComponent(id)} target="_blank" rel="noopener noreferrer">View development <ExternalLink size={14}/></a>
                {canEditPrices && !editingPrices && <button type="button" disabled={busy} onClick={() => openPrices(review)}>
                  <Pencil size={14}/> {hasPriceDraft ? 'Resume bedroom changes' : 'Bedroom prices'}
                </button>}
                {ownReview && <button type="button" className="primary" disabled={busy || Boolean(editingPrices) || hasPriceDraft} onClick={() => void saveReview('confirm', {developmentId: id, version: review.version}, 'Details confirmed. The next review is due in 14 days.')}>Confirm details</button>}
                {data.canAssign && <button type="button" disabled={busy} onClick={() => {
                  selectDevelopment(id);
                  developmentSelect.current?.focus();
                }}>Change assignment</button>}
              </div>
              {editingPrices && <form className="development-review-pricing" onSubmit={event => {
                event.preventDefault();
                if (!busy && !removingAll) void savePrices(editingPrices);
              }}>
                <fieldset className="unit-price-editor" disabled={busy}>
                  <legend>Starting prices by bedroom type</legend>
                  <p>Leave a price blank if it’s unconfirmed. Website refreshes preserve bedroom types you add manually.</p>
                  {availableToAdd.length > 0 && <label className="unit-price-add">Add bedroom type
                    <select value="" onChange={event => {
                      if (event.target.value === '') return;
                      const beds = Number(event.target.value);
                      setPriceEditor(current => current && {...current, addBedrooms: [...current.addBedrooms, beds]});
                    }}>
                      <option value="">Choose a bedroom type</option>
                      {availableToAdd.map(beds => <option key={beds} value={beds}>{bedroomName(beds)}</option>)}
                    </select>
                  </label>}
                  <div className="unit-price-fields">
                    {available.map(beds => {
                      const label = bedroomName(beds);
                      const removed = editingPrices.removeBedrooms.includes(beds);
                      const added = editingPrices.addBedrooms.includes(beds);
                      return <div className="unit-price-option" key={beds} data-removed={removed}>
                        <label>{label} (£)
                          <input type="number" min={1} step={1} disabled={removed} placeholder="Not confirmed"
                            value={editingPrices.values[beds] ?? ''} onChange={event => {
                              const value = event.target.value;
                              setPriceEditor(current => current && {...current, values: {...current.values, [beds]: value}});
                            }}/>
                        </label>
                        <button type="button" aria-label={(removed ? 'Undo removal of ' : 'Remove ') + label}
                          onClick={() => setPriceEditor(current => {
                            if (!current) return null;
                            if (added) {
                              const values = {...current.values};
                              delete values[beds];
                              return {...current, values, addBedrooms: current.addBedrooms.filter(value => value !== beds)};
                            }
                            const removeBedrooms = removed ? current.removeBedrooms.filter(value => value !== beds) : [...current.removeBedrooms, beds];
                            return {...current, removeBedrooms};
                          })}>
                          {removed ? <><Undo2 size={14}/> Undo removal</> : <><Trash2 size={14}/> Remove type</>}
                        </button>
                      </div>;
                    })}
                  </div>
                  {removingAll && <p role="status">Keep at least one bedroom type on the listing to save.</p>}
                  {!removingAll && editingPrices.removeBedrooms.length > 0 && <p role="status">Removed types and their prices will disappear from the published listing when you save.</p>}
                </fieldset>
                <div className="action-row">
                  <button className="primary" disabled={busy || removingAll}>Save bedroom changes</button>
                  <button type="button" disabled={busy} onClick={() => setPriceEditor(null)}>Cancel</button>
                </div>
              </form>}
            </article>;
          })}
        </section>;
      })}
    </section>}
  </section>;
}
