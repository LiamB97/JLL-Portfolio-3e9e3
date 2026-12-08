import {randomUUID} from 'node:crypto';
import {unitLabel} from '../shared/pricing.ts';
import {sourceFieldName} from '../shared/source-review.ts';
import {sameSourceValue,sourceFields} from './source-review.mjs';

const timeZone = 'Europe/London';
const londonTime = new Intl.DateTimeFormat('en-GB', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone});
const londonDate = new Intl.DateTimeFormat('en-GB', {dateStyle: 'long', timeZone});
const londonDay = new Intl.DateTimeFormat('sv-SE', {year: 'numeric', month: '2-digit', day: '2-digit', timeZone});
const firstScanHour = '06';
const retryScanHour = '09';
const missingRetryReportTime = '09:10';
const staffStockDigestTimes = ['09:00', '12:00', '17:00'];
const retryWindow = 20 * 60 * 60 * 1000;
const workspace = 'https://digitalportfolio.live.jll.com/?staff=developments#admin';
const gbp = new Intl.NumberFormat('en-GB', {style: 'currency', currency: 'GBP', maximumFractionDigits: 0});
const stockFields = [...sourceFields, 'sourceUrl'];
const emptyFields = {images: [], videos: [], amenities: [], translations: {}, sourceUrl: ''};
const price = value => value ? gbp.format(value) : 'Unconfirmed';
const setting = name => globalThis.Netlify?.env?.get(name) ?? process.env[name];

const londonHour = date => londonTime.format(date).slice(0, 2);
export const isDailyStockScanTime = date => [firstScanHour, retryScanHour].includes(londonHour(date));
export const websiteStockScanMode = () => setting('JLL_STOCK_SCAN_MODE') === 'browser' ? 'browser' : 'website';

export function stockUpdateEmailSettings() {
  return {
    apiKey: setting('STOCK_UPDATE_RESEND_API_KEY'),
    from: setting('STOCK_UPDATE_FROM'),
    to: setting('STOCK_UPDATE_TO'),
  };
}

function scheduledScansToday(state, now) {
  const day = londonDay.format(now);
  return (state.stockRefreshRuns ?? []).filter(run =>
    run.trigger === 'scheduled' && londonDay.format(new Date(run.at)) === day);
}

export async function claimScheduledStockScan(repository, now) {
  if (!isDailyStockScanTime(now)) return false;
  const slot = now.toISOString().slice(0, 13);
  const hour = londonHour(now);
  const canScan = state => state.lastStockScanSlot !== slot && !scheduledScansToday(state, now).some(run =>
    run.status === 'completed' || londonHour(new Date(run.at)) === hour);
  if (!canScan(await repository.read())) return false;
  return repository.update(state => {
    if (!canScan(state)) return false;
    state.lastStockScanSlot = slot;
    return true;
  });
}

const isRetryScan = run => run.trigger === 'scheduled' && londonHour(new Date(run.at)) >= retryScanHour;

export function browserStockImportsToday(state, now = Date.now()) {
  const day = londonDay.format(now);
  return (state.stockRefreshRuns ?? []).filter(run =>
    run.trigger === 'browser' && run.status === 'completed' && londonDay.format(new Date(run.at)) === day);
}

function dailyStockScan(state, now, mode) {
  if (mode === 'browser') {
    const imports = browserStockImportsToday(state, now);
    return imports.find(run => run.email) ?? imports[0];
  }
  const runs = scheduledScansToday(state, now).filter(run => run.status !== 'superseded');
  // Give the scheduled retry time to record an outcome before reporting a missing result.
  return runs.find(run => run.email) ?? runs.find(run => run.status === 'completed')
    ?? runs.find(isRetryScan) ?? (londonTime.format(now) >= missingRetryReportTime ? runs[0] : undefined);
}

export function stockUpdateEmailStatus(run, now = Date.now()) {
  if (!run?.email) return undefined;
  if (run.email.sentAt) return 'sent';
  return now - Date.parse(run.at) < retryWindow ? 'pending' : 'unconfirmed';
}

function stockUpdateMessage(run) {
  const stamp = londonDate.format(new Date(run.at));
  const delivery = {id: run.email.id, from: run.email.from, to: run.email.to};
  const scan = run.trigger === 'browser' ? 'The browser import of the JLL new homes search' :
    isRetryScan(run) ? 'The 9 a.m. UK retry of the JLL website scan' : 'The scheduled JLL website scan';
  if (run.status === 'failed') {
    const reason = run.note?.replace(/; existing stock was kept\.?$/i, '.') ?? 'The website stock could not be read.';
    return {
      ...delivery,
      subject: `JLL portfolio stock scan failed · ${stamp}`,
      text: [
        `${scan} on ${stamp} could not complete.`,
        reason,
        ...(run.email.retryMissing ? ['The 9 a.m. UK retry did not record a result.'] : []),
        'This scan applied no changes to the portfolio.',
        `Open Website stock updates for the scan history. ${workspace}`,
      ].join('\n\n'),
    };
  }
  const added = run.changes.filter(change => change.kind === 'added');
  const changed = run.changes.filter(change => change.updated?.length);
  const reviews = run.changes.filter(change => change.review?.length);
  const retainedCount = run.changes.filter(change => change.kind === 'missing' || change.keptPhotos).length;
  const result = added.length || changed.length ? `It added ${added.length} and updated ${changed.length} in the portfolio.` :
    'No listing changes were applied.';
  return {
    ...delivery,
    subject: `JLL portfolio stock scan · ${stamp}`,
    text: [
      `${scan} on ${stamp} checked ${run.imported} listings. ${result}`,
      ...added.map(({name}) => `• ${name} — added from the JLL website.`),
      ...changed.map(({name, updated}) => `• ${name} — ${updated.map(sourceFieldName).join(', ')} updated from the JLL website.`),
      ...reviews.map(({name, review}) => `• ${name} — kept manual values for ${review.map(sourceFieldName).join(', ')}. These differences are ready to review.`),
      run.skipped ? `${run.skipped} listings could not be imported.` : '',
      retainedCount ? `Existing photography or listings were kept for ${retainedCount} developments where the corresponding website information was missing.` : '',
      `See Website stock updates for the full scan history and review choices: ${workspace}`,
    ].filter(Boolean).join('\n\n'),
  };
}

export async function sendStockUpdateDigest(repository, {from, to, send, state, now = Date.now, mode = websiteStockScanMode()}) {
  const time = now();
  const candidate = dailyStockScan(state ?? await repository.read(), time, mode);
  if (!candidate || time - Date.parse(candidate.at) >= retryWindow) return false;
  const run = candidate.email ? candidate : await repository.update(next => {
    const current = dailyStockScan(next, time, mode);
    if (!current) return null;
    const prefix = mode === 'browser' ? 'browser' : 'daily';
    current.email ??= {id: `${prefix}-${londonDay.format(time)}`, from, to, retryMissing: current.status === 'failed' && !isRetryScan(current)};
    return current;
  });
  if (stockUpdateEmailStatus(run, time) !== 'pending') return false;
  // Reuse the ID and message within the provider's 24-hour idempotency window.
  await send(stockUpdateMessage(run));
  await repository.update(state => {
    const delivered = state.stockRefreshRuns?.find(row => row.email?.id === run.email.id);
    if (delivered && !delivered.email.sentAt) delivered.email.sentAt = new Date(now()).toISOString();
  });
  return true;
}

function snapshotStock(developments) {
  return new Map(developments.filter(item => !item.sample).map(item => [item.id, structuredClone(
    Object.fromEntries(stockFields.map(field => [field, item[field] ?? emptyFields[field]]))
  )]));
}

function describeFields(before, after) {
  return stockFields.flatMap(field => {
    const previous = before[field], current = after[field];
    if (field === 'unitPrices') {
      const oldPrices = previous ?? {}, newPrices = current ?? {};
      return [...new Set([...Object.keys(oldPrices), ...Object.keys(newPrices)])].flatMap(beds =>
        oldPrices[beds] === newPrices[beds] ? [] : [`${unitLabel(Number(beds))}: ${price(oldPrices[beds])} → ${price(newPrices[beds])}`]);
    }
    if (sameSourceValue(previous, current)) return [];
    if (field === 'priceFrom') return [`Starting price: ${price(previous)} → ${price(current)}`];
    if (field === 'bedrooms') return [`Bedroom options: ${(previous??[]).map(unitLabel).join(', ')} → ${(current??[]).map(unitLabel).join(', ')}`];
    if (field === 'status') return [`Availability: ${previous || 'Unconfirmed'} → ${current || 'Unconfirmed'}`];
    return [`${sourceFieldName(field)} updated`];
  });
}

function staffStockDigestMessage({from, to}, edits, slotLabel) {
  const developments = new Map();
  const earlierEdits = [];
  for (const edit of [...edits].sort((a, b) => a.queuedAt - b.queuedAt)) {
    if (!edit.changes) {
      // An email already queued before the digest rollout still belongs in the next batch.
      earlierEdits.push(edit.text.split('\n\nOpen Developments to check the listing: ')[0]);
      continue;
    }
    const time = `${londonDate.format(edit.queuedAt)} at ${londonTime.format(edit.queuedAt)}`;
    for (const {id, name, details} of edit.changes) {
      const group = developments.get(id) ?? {name, lines: []};
      group.name = name;
      group.lines.push(`${edit.staffName} · ${time}`, ...details.map(detail => `  • ${detail}`));
      developments.set(id, group);
    }
  }
  return {
    id: randomUUID(), from, to,
    subject: `JLL portfolio stock digest · ${slotLabel}`,
    text: [
      `${edits.length} staff ${edits.length === 1 ? 'edit' : 'edits'} to published stock · ${slotLabel} UK time`,
      ...Array.from(developments.values(), ({name, lines}) => [name, ...lines].join('\n')),
      ...earlierEdits,
      `Open Developments to review the updates. ${workspace}`,
    ].join('\n\n'),
  };
}

export function staffStockAlertRepository(repository, email, currentActor) {
  if (!email?.from || !email?.to) return repository;
  return {
    read: repository.read,
    update: change => repository.update(state => {
      const actor = currentActor(state);
      const before = snapshotStock(state.developments);
      const result = change(state);
      const after = snapshotStock(state.developments);
      const changes = [];
      for (const [id, development] of after) {
        const saved = before.get(id);
        const details = saved ? describeFields(saved, development) : ['Added to the portfolio.'];
        if (details.length) changes.push({id, name: development.name, details});
      }
      for (const [id, development] of before) {
        if (!after.has(id)) changes.push({id, name: development.name, details: ['Removed from the portfolio.']});
      }
      if (changes.length) {
        state.staffStockMail ??= [];
        state.staffStockMail.push({id: randomUUID(), queuedAt: Date.now(), from: email.from, to: email.to, staffName: actor.name, changes});
      }
      return result;
    }),
  };
}

function dueStaffStockEdits(state, slot) {
  if (!slot || (state.lastStaffStockDigestSlot ?? '') >= slot.key) return [];
  // Edits on or after the scheduled time belong to the next digest, even if the job starts late.
  return (state.staffStockMail ?? []).filter(edit =>
    `${londonDay.format(edit.queuedAt)}T${londonTime.format(edit.queuedAt)}` < slot.key);
}

export async function sendStaffStockDigest(repository, {send, state, now = Date.now}) {
  const time = now();
  const localTime = londonTime.format(time);
  const cutoff = staffStockDigestTimes.findLast(hour => hour <= localTime);
  const slot = cutoff && {key: `${londonDay.format(time)}T${cutoff}`, label: `${londonDate.format(time)} · ${cutoff}`};
  const snapshot = state ?? await repository.read();
  let digest = snapshot.staffStockDigest;
  if (!digest && dueStaffStockEdits(snapshot, slot).length) {
    digest = await repository.update(next => {
      if (next.staffStockDigest) return next.staffStockDigest;
      const edits = dueStaffStockEdits(next, slot);
      if (!edits.length) return null;
      const byRecipient = new Map();
      for (const edit of edits) {
        const key = JSON.stringify([edit.from, edit.to]);
        if (!byRecipient.has(key)) byRecipient.set(key, []);
        byRecipient.get(key).push(edit);
      }
      const messages = Array.from(byRecipient.values(), group => staffStockDigestMessage(group[0], group, slot.label));
      const batched = new Set(edits.map(edit => edit.id));
      next.staffStockMail = next.staffStockMail.filter(edit => !batched.has(edit.id));
      next.lastStaffStockDigestSlot = slot.key;
      next.staffStockDigest = {slot: slot.key, preparedAt: time, messages};
      return next.staffStockDigest;
    });
  }
  if (!digest) return {sent: 0, expired: 0, pending: 0};

  const finished = new Set();
  const expired = time - digest.preparedAt >= retryWindow ? digest.messages.length : 0;
  if (!expired) {
    // Reuse the reserved payload and ID when delivery is interrupted or two invocations overlap.
    for (const message of digest.messages.slice(0, 4)) {
      try {
        await send(message);
      } catch {
        break;
      }
      finished.add(message.id);
    }
  }
  if (finished.size || expired) {
    await repository.update(next => {
      if (next.staffStockDigest?.slot !== digest.slot) return;
      next.staffStockDigest.messages = next.staffStockDigest.messages.filter(message => !finished.has(message.id));
      if (expired || !next.staffStockDigest.messages.length) delete next.staffStockDigest;
    });
  }
  return {sent: finished.size, expired, pending: digest.messages.length - finished.size - expired};
}

export function stockEmailExamples({from, to}, additionalEmail, now = Date.now()) {
  const stamp = new Date(now).toISOString();
  const website = stockUpdateMessage({
    at: stamp, imported: 72, email: {from, to},
    changes: [
      {kind: 'added', name: 'Example Riverside'},
      {kind: 'matched', name: 'Example Gardens', updated: ['images', 'description'], review: ['bedrooms']},
    ],
  });
  const staff = staffStockDigestMessage({from, to}, [
    {queuedAt: now - 25 * 60_000, staffName: 'Example development consultant', changes: [{
      id: 'example-gardens', name: 'Example Gardens',
      details: describeFields({priceFrom: 575000, bedrooms: [1, 2], unitPrices: {1:575000,2:600000}},
        {priceFrom: 575000, bedrooms: [0, 1, 2], unitPrices: {0:325000,1:575000,2:615000}}),
    }]},
    {queuedAt: now - 12 * 60_000, staffName: 'Example stock manager', changes: [
      {id: 'example-gardens', name: 'Example Gardens', details: ['Images updated']},
      {id: 'example-riverside', name: 'Example Riverside', details: ['Added to the portfolio.']},
    ]},
  ], `${londonDate.format(now)} · ${londonTime.format(now)}`);
  return [...new Set([to, additionalEmail].filter(Boolean))].flatMap(recipient =>
    [website, staff].map(example => ({
      ...example, to: recipient, subject: `[TEST] ${example.subject}`,
      text: `Example only. This message uses sample listing changes.\n\n${example.text}`,
    })));
}

export async function sendConfiguredStockExamples(repository, {from, to, send, request = getEmailSetting('STOCK_UPDATE_TEST_RUN'), now = Date.now}) {
  if (!request) return 0;
  const {id, additionalEmail, requestedAt} = JSON.parse(request);
  const age = now() - requestedAt;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) ||
      typeof additionalEmail !== 'string' || !Number.isFinite(age) || age < 0 || age >= 2 * 60 * 60 * 1000) return 0;
  if ((await repository.read()).lastStockExampleRun === id) return 0;
  const count = await send(id, stockEmailExamples({from, to}, additionalEmail, requestedAt));
  await repository.update(state => {state.lastStockExampleRun = id;});
  return count;
}
