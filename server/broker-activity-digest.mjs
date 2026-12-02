import {activityOverview} from './activity-overview.mjs';
import {staffOfficeLabels} from '../shared/staff-offices.ts';

const timeZone = 'Europe/London';
const londonTime = new Intl.DateTimeFormat('en-GB', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone});
const londonDay = new Intl.DateTimeFormat('sv-SE', {year: 'numeric', month: '2-digit', day: '2-digit', timeZone});
const dateLabel = new Intl.DateTimeFormat('en-GB', {dateStyle: 'long', timeZone: 'UTC'});
const numbers = new Intl.NumberFormat('en-GB');
const workspace = 'https://digitalportfolio.live.jll.com/?staff=activity#admin';
const total = (rows, count) => rows.reduce((sum, row) => sum + count(row), 0);
const quantity = (count, label) => `${numbers.format(count)} ${label}${count === 1 ? '' : 's'}`;
const displayDate = value => dateLabel.format(new Date(value));
const displayName = ({name, office}) => office && Object.hasOwn(staffOfficeLabels, office) ? `${name} (${staffOfficeLabels[office]})` : name;
const tidyName = name => name.replace(/\s+/g, ' ').trim();

export function isBrokerActivityDigestTime(time) {
  const localTime = londonTime.format(time);
  return localTime >= '08:30' && localTime < '13:00';
}

function leaderboard(title, rows, metric, name = displayName, limit = 5) {
  const leaders = rows.map(row => ({name: tidyName(name(row)), count: metric(row)}))
    .filter(row => row.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
  const lines = leaders.map(row => `• ${row.name} · ${numbers.format(row.count)}`);
  return [title, ...(lines.length ? lines : ['No activity recorded.'])].join('\n');
}

async function brokerActivityMessage(state, visitors, day) {
  // The analytics store uses UTC dates. At 8:30 a.m. UK time yesterday's UTC day is complete.
  const through = Date.parse(day) - 1;
  const report = await activityOverview(state, visitors, new URLSearchParams({days: '7'}),
    {now: through, includeDevelopmentEngagement: true});
  const createdAt = new Map((state.users ?? []).map(user => [user.id, Date.parse(user.createdAt)]));
  const staff = report.staff.filter(user => user.active && ['broker', 'broker_admin'].includes(user.role) &&
    (createdAt.get(user.id) || 0) <= through);
  const brokerIds = new Set(staff.map(user => user.id));
  const yesterday = staff.map(user => user.series.at(-1).current);
  const weekStart = Date.parse(report.range.from);
  const quiet = staff.filter(user => user.current.activeDays <= 1 && createdAt.get(user.id) < weekStart)
    .sort((a, b) => a.current.activeDays - b.current.activeDays || (a.lastActivityAt ?? '').localeCompare(b.lastActivityAt ?? '') || a.name.localeCompare(b.name));
  const trackingCoversWeek = Boolean(report.startedAt && Date.parse(report.startedAt) <= weekStart);
  const checkIn = [
    'Brokers to check in with · fewer than 2 active days in the last 7 completed days',
    ...(trackingCoversWeek ? [
      ...quiet.slice(0, 8).map(user => `• ${tidyName(displayName(user))} · ${user.current.activeDays ? '1 active day' : '0 active days'} · ${user.lastActivityAt ? `last active ${displayDate(user.lastActivityAt)}` : 'no activity recorded yet'}`),
      ...(quiet.length > 8 ? [`${quiet.length - 8} more in Team activity.`] : []),
      ...(!quiet.length ? ['None among brokers with an account throughout the reporting period.'] : []),
    ] : ['There is less than a full week of staff tracking for this check.']),
  ].join('\n');

  const included = new Map();
  for (const collection of report.collections) {
    if (!brokerIds.has(collection.ownerId)) continue;
    for (const id of collection.developmentIds) included.set(id, (included.get(id) ?? 0) + 1);
  }
  const activeStock = new Set(state.developments.filter(row => !row.sample).map(row => row.id));
  const picks = report.developments.filter(row => activeStock.has(row.id));
  const engagement = report.developmentEngagement.filter(row => activeStock.has(row.id));
  const reportDate = displayDate(report.range.to);
  const newSavedPdfs = (state.brochures ?? []).filter(row => row.fileKey && brokerIds.has(row.ownerId) && row.generatedAt?.slice(0, 10) === report.range.to).length;
  const weekly = (metric, window = 'current') => total(staff, user => user[window][metric]);
  const weeklySummary = [
    `Last 7 completed days · ${displayDate(report.range.from)} to ${reportDate}`,
    `${quantity(weekly('collectionsCreated'), 'collection')} created · ${quantity(weekly('shares'), 'staff share action')} · ${quantity(weekly('visits'), 'broker link open')}`,
    ...(report.comparisonAvailable ? [`Previous 7 days · ${quantity(weekly('collectionsCreated', 'previous'), 'collection')} created · ${quantity(weekly('visits', 'previous'), 'broker link open')}`] : []),
  ].join('\n');
  const pickName = row => row.name;

  return {
    subject: `JLL portfolio daily activity · ${reportDate}`,
    text: [
      `Yesterday · ${reportDate}`,
      [
        `${numbers.format(yesterday.filter(row => row.activeDays).length)} of ${quantity(staff.length, 'broker')} active`,
        `${quantity(total(yesterday, row => row.collectionsCreated), 'collection')} created`,
        `${quantity(newSavedPdfs, 'saved PDF')} generated`,
        quantity(total(yesterday, row => row.visits), 'broker link open'),
        `${quantity(total(yesterday, row => row.whatsapp), 'WhatsApp click')} on broker links`,
      ].join(' · '),
      weeklySummary,
      leaderboard('Broker leaderboard · collections created', staff, user => user.current.collectionsCreated),
      leaderboard('Broker leaderboard · buyer link opens', staff, user => user.current.visits),
      leaderboard('Broker leaderboard · active days', staff, user => user.current.activeDays),
      checkIn,
      leaderboard('Developments most included · current saved buyer collections', picks, row => included.get(row.id) ?? 0, pickName),
      ...(report.firstTrackedDevelopmentDay ? [
        `Development engagement · recorded from ${displayDate(report.firstTrackedDevelopmentDay)} within this reporting period`,
        leaderboard('Most viewed developments', engagement, row => row.developmentViews, pickName),
        leaderboard('Most saved to favourites', engagement, row => row.favourites, pickName),
        leaderboard('Most WhatsApp clicks from development pages', engagement, row => row.whatsapp, pickName),
      ] : ['Development engagement rankings will appear once the portfolio records views, favourite saves or WhatsApp clicks for individual listings.']),
      'The broker rankings cover active brokers and broker admins. Buyer activity counts use analytics consent. Link opens are visits and can include repeat visits. Dates use UTC.',
      `Open Team activity for the full report. ${workspace}`,
    ].join('\n\n'),
  };
}

export async function sendBrokerActivityDigest(repository, visitors, {send, from, to, now = Date.now}) {
  const time = now();
  if (!isBrokerActivityDigestTime(time)) return false;
  const day = londonDay.format(time);
  const state = await repository.read();
  let digest = state.brokerActivityDigest;
  if (digest?.day !== day) {
    const message = await brokerActivityMessage(state, visitors, day);
    digest = await repository.update(next => {
      if ((next.brokerActivityDigest?.day ?? '') >= day) return next.brokerActivityDigest;
      next.brokerActivityDigest = {day, id: `daily-${day}`, from, to, ...message};
      return next.brokerActivityDigest;
    });
  }
  if (digest.day !== day || digest.sentAt) return false;
  // A retry uses the same recipient, content and provider idempotency key.
  await send(digest);
  await repository.update(next => {
    if (next.brokerActivityDigest?.day === day && !next.brokerActivityDigest.sentAt) {
      next.brokerActivityDigest = {day, sentAt: new Date(now()).toISOString()};
    }
  });
  return true;
}
