import {randomBytes} from 'node:crypto';
import {AccessError,digest,equal} from './access.mjs';

export const browserStockApiPath = '/api/stock-browser';
const cookieName = 'jll_stock_browser';
const lifetime = 90 * 24 * 60 * 60;

function activeGrant(state, now) {
  const grant = state.stockBrowserGrant;
  if (!grant || grant.expiresAt <= now) return null;
  const user = state.users?.find(account => account.id === grant.userId && account.active && account.role === 'admin');
  return user ? {grant, user} : null;
}

export function stockBrowserUser(state, request, now = Date.now()) {
  const current = activeGrant(state, now);
  const token = request.headers.get('cookie')?.match(/(?:^|;\s*)jll_stock_browser=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
  return current && token && equal(current.grant.tokenHash, digest(token)) ? current.user : null;
}

export function stockBrowserExpiry(state, now = Date.now()) {
  return activeGrant(state, now)?.grant.expiresAt ?? null;
}

export function authoriseStockBrowser(state, admin, now = Date.now()) {
  if (activeGrant(state, now)) throw new AccessError('Revoke the existing stock browser authorisation before adding another.', 409);
  const token = randomBytes(32).toString('base64url');
  state.stockBrowserGrant = {userId:admin.id, tokenHash:digest(token), expiresAt:now + lifetime * 1000};
  return token;
}

export function stockBrowserCookie(token, request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=${token}; Path=${browserStockApiPath}; HttpOnly; SameSite=Strict; Max-Age=${token ? lifetime : 0}${secure}`;
}

export function browserStockRunSummary(run) {
  if (!run) return null;
  return {
    at: run.at,
    imported: run.imported,
    skipped: run.skipped,
    applied: run.changes.filter(change => change.kind === 'added' || change.updated?.length).length,
    review: run.changes.reduce((total, change) => total + (change.review?.length ?? 0), 0),
  };
}
