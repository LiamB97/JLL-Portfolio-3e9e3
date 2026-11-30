import {randomUUID} from 'node:crypto';
import {unitLabel} from '../shared/pricing.ts';
import {sourceFieldName} from '../shared/source-review.ts';
import {sameSourceValue,sourceFields} from './source-review.mjs';

const timeZone = 'Europe/London';
const londonHour = new Intl.DateTimeFormat('en-GB', {hour: '2-digit', hourCycle: 'h23', timeZone});
const londonDate = new Intl.DateTimeFormat('en-GB', {dateStyle: 'long', timeZone});
const retryWindow = 20 * 60 * 60 * 1000;
const workspace = 'https://digitalportfolio.live.jll.com/?staff=developments#admin';
const gbp = new Intl.NumberFormat('en-GB', {style: 'currency', currency: 'GBP', maximumFractionDigits: 0});
const stockFields = [...sourceFields, 'sourceUrl'];
const emptyFields = {images: [], videos: [], amenities: [], translations: {}, sourceUrl: ''};
const price = value => value ? gbp.format(value) : 'Unconfirmed';
const getEmailSetting = name => globalThis.Netlify?.env?.get(name) ?? process.env[name];

export const isDailyStockScanTime = date => londonHour.format(date) === '06';

export function stockUpdateEmailSettings() {
  return {
    apiKey: getEmailSetting('STOCK_UPDATE_RESEND_API_KEY'),
    from: getEmailSetting('STOCK_UPDATE_FROM'),
    to: getEmailSetting('STOCK_UPDATE_TO'),
  };
}

export function queueStockUpdateEmail(run, email) {
  if (email?.from && email?.to && run.changes.some(change => change.kind === 'added' || change.updated?.length)) {
    run.email = {id: randomUUID(), from: email.from, to: email.to};
  }
}

export function stockUpdateEmailStatus(run, now = Date.now()) {
  if (!run.email) return undefined;
  if (run.email.sentAt) return 'sent';
  return now - Date.parse(run.at) < retryWindow ? 'pending' : 'unconfirmed';
}

function stockUpdateMessage(run) {
  const added = run.changes.filter(change => change.kind === 'added');
  const changed = run.changes.filter(change => change.updated?.length);
  const reviewCount = run.changes.filter(change => change.review?.length).length;
  const retainedCount = run.changes.filter(change => change.kind === 'missing' || change.keptPhotos).length;
  const stamp = londonDate.format(new Date(run.at));
  return {
    id: run.email.id, from: run.email.from, to: run.email.to,
    subject: `JLL portfolio stock update · ${stamp}`,
    text: [
      `The ${stamp} JLL website scan checked ${run.imported} listings. It added ${added.length} and updated ${changed.length} in the portfolio.`,
      ...added.map(({name}) => `• ${name} — added from the JLL website.`),
      ...changed.map(({name, updated}) => `• ${name} — ${updated.map(sourceFieldName).join(', ')} updated from the JLL website.`),
      reviewCount ? `Manual values were kept for ${reviewCount} developments with website differences to review.` : '',
      retainedCount ? `Existing photography or listings were kept for ${retainedCount} developments where the corresponding website information was missing.` : '',
      `See Website stock updates for the full scan history and review choices: ${workspace}`,
    ].filter(Boolean).join('\n\n'),
  };
}

export async function sendStockUpdateDigest(repository, {send, now = Date.now}) {
  const time = now();
  const {stockRefreshRuns = []} = await repository.read();
  const run = stockRefreshRuns.find(row => stockUpdateEmailStatus(row, time) === 'pending');
  if (!run) return false;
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

function staffStockMessage({from, to}, staffName, changes, queuedAt = Date.now()) {
  return {
    id: randomUUID(), queuedAt, from, to,
    subject: changes.length === 1 ? `JLL portfolio stock changed · ${changes[0].name}` : `JLL portfolio stock changed · ${changes.length} developments`,
    text: [
      `${staffName} updated published stock in the JLL portfolio.`,
      ...changes.map(({name, details}) => `• ${name}\n  ${details.join('\n  ')}`),
      `Open Developments to check the listing: ${workspace}`,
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
        if (details.length) changes.push({name: development.name, details});
      }
      for (const [id, development] of before) {
        if (!after.has(id)) changes.push({name: development.name, details: ['Removed from the portfolio.']});
      }
      if (changes.length) {
        state.staffStockMail ??= [];
        state.staffStockMail.push(staffStockMessage(email, actor.name, changes));
      }
      return result;
    }),
  };
}

export async function sendStaffStockAlerts(repository, {send, now = Date.now}) {
  const {staffStockMail = []} = await repository.read();
  const cutoff = now() - retryWindow;
  const finished = new Set(staffStockMail.filter(email => email.queuedAt <= cutoff).map(email => email.id));
  const expired = finished.size;
  let sent = 0;
  for (const email of staffStockMail.filter(item => !finished.has(item.id)).slice(0, 4)) {
    try {
      await send(email);
    } catch {
      break;
    }
    finished.add(email.id);
    sent++;
  }
  if (finished.size) {
    await repository.update(state => {
      state.staffStockMail = (state.staffStockMail ?? []).filter(email => !finished.has(email.id));
    });
  }
  return {sent, expired, pending: staffStockMail.length - finished.size};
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
  const staff = staffStockMessage({from, to}, 'Example development consultant', [{
    name: 'Example Gardens',
    details: describeFields({priceFrom: 575000, bedrooms: [1, 2], unitPrices: {1:575000,2:600000}},
      {priceFrom: 575000, bedrooms: [0, 1, 2], unitPrices: {0:325000,1:575000,2:615000}}),
  }]);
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
