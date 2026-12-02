// The website Worker's entry. It answers /l/* and the app association files
// under /.well-known/, and hands every other request to the static assets
// unchanged. See README.md for publishing and the share links spec for the
// contract.

import { configFrom, siteOrigin } from './config.mjs';
import { createNamesSource } from './names.mjs';
import { renderList, renderStatus } from './page.mjs';
import { createRules } from './rules.mjs';
import { getShare } from './share-api.mjs';
import { appleAppSiteAssociation, assetLinks } from './well-known.mjs';

// _headers rules don't apply to Worker responses, so every response here sets these.
export const securityHeaders = Object.freeze({
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
});

const routePattern = /^\/l\/([1-9A-HJ-NP-Za-km-z]{8})(\.lode)?$/;
const html = 'text/html; charset=utf-8';
const caching = {
  missing: 'public, max-age=60',
  wellKnown: 'public, max-age=3600',
  never: 'no-store',
};
// A delete or takedown must reach every viewer within 5 minutes: at most 240
// seconds in the edge cache, then at most 60 in the browser. A found page is
// also never kept past its link's expiry.
const edgeSeconds = { found: 240, gone: 240, missing: 60 };
const browserSeconds = 60;
// Kept on the edge copy only, and removed before a response leaves the Worker.
const expiresHeader = 'X-Lodestar-Share-Expires';
const goneStatuses = new Set(['expired', 'deleted', 'removed']);

function respond(request, body, { status = 200, type = html, cacheControl, headers = {} }) {
  const all = new Headers({ ...securityHeaders, 'Content-Type': type, 'Cache-Control': cacheControl, ...headers });
  return new Response(request.method === 'HEAD' ? null : body, { status, headers: all });
}

function wellKnown(request, path, config, env) {
  if (path === '/.well-known/apple-app-site-association') {
    return respond(request, JSON.stringify(appleAppSiteAssociation()), { type: 'application/json', cacheControl: caching.wellKnown });
  }
  if (path === '/.well-known/assetlinks.json') {
    const links = assetLinks(config.androidFingerprints);
    return links
      ? respond(request, JSON.stringify(links), { type: 'application/json', cacheControl: caching.wellKnown })
      : respond(request, renderStatus('not_found'), { status: 404, cacheControl: caching.missing });
  }
  return env.ASSETS
    ? env.ASSETS.fetch(request)
    : respond(request, renderStatus('not_found'), { status: 404, cacheControl: caching.missing });
}

// Seconds until expiresAt, or undefined when it isn't a date.
function secondsUntil(expiresAt, now) {
  const time = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
  return Number.isNaN(time) ? undefined : Math.floor((time - now) / 1000);
}

// The response, and how long the edge may keep it (0: not at all). Its
// Cache-Control is set for the browser by forBrowser().
async function shareResponse(request, code, download, android, config, deps, ctx) {
  // Names load alongside the share, so the waits overlap rather than add up.
  const names = download ? undefined : deps.names(config).load();
  if (names && ctx?.waitUntil) ctx.waitUntil(names);
  const share = await getShare(code, config, deps.fetch);
  if (share.status === 'unavailable') {
    return { edge: 0, response: respond(request, renderStatus('unavailable'), { status: 503, cacheControl: caching.never, headers: { 'Retry-After': '60' } }) };
  }
  if (share.status === 'not_found') {
    return { edge: edgeSeconds.missing, response: respond(request, renderStatus('not_found'), { status: 404, cacheControl: caching.missing }) };
  }
  if (goneStatuses.has(share.status)) {
    return { edge: edgeSeconds.gone, response: respond(request, renderStatus(share.status), { status: 410, cacheControl: caching.missing }) };
  }
  const remaining = secondsUntil(share.expiresAt, deps.now());
  const edge = remaining === undefined ? 0 : Math.max(0, Math.min(edgeSeconds.found, remaining));
  const expires = remaining === undefined ? {} : { [expiresHeader]: String(Date.parse(share.expiresAt)) };
  if (download) {
    return {
      edge,
      response: respond(request, JSON.stringify(share.document), {
        type: 'application/vnd.lodestar.list+json',
        cacheControl: edge > 0 ? 'public' : caching.never,
        // From the code, never from the list name.
        headers: { 'Content-Disposition': `attachment; filename="lodestar-${code}.lode"`, ...expires },
      }),
    };
  }
  const loaded = await names;
  // The list's army's rules come from the same release as the names.
  const armyID = share.document?.list?.armyID;
  const rules = loaded === undefined ? undefined : createRules(await deps.names(config).rules(armyID));
  // Without names, or without rules, the page is a fallback: never cache it.
  const cacheable = loaded !== undefined && rules !== undefined && edge > 0;
  return {
    edge: cacheable ? edge : 0,
    response: respond(request, renderList({ code, document: share.document, expiresAt: share.expiresAt, names: loaded, rules, config, android }), {
      cacheControl: cacheable ? 'public' : caching.never, headers: expires,
    }),
  };
}

const androidPattern = /\bAndroid\b/;

// The browser's copy of a fresh or cached response: at most 60 seconds, never
// past the link's expiry, and without the edge-only header.
function forBrowser(request, response, now, vary) {
  const headers = new Headers(response.headers);
  if (vary) headers.set('Vary', vary);
  const expires = Number(headers.get(expiresHeader));
  headers.delete(expiresHeader);
  if (headers.get('Cache-Control') !== caching.never) {
    const seconds = Number.isFinite(expires) && expires > 0
      ? Math.min(browserSeconds, Math.floor((expires - now) / 1000)) : browserSeconds;
    headers.set('Cache-Control', seconds > 0 ? `public, max-age=${seconds}` : caching.never);
  }
  return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers });
}

// deps: fetch (for Supabase and names data) and cache (a Cache API cache;
// null for none). Each worker keeps its own names data between requests.
export function createWorker(deps = {}) {
  const fetchImpl = deps.fetch ?? ((...args) => fetch(...args));
  const cacheFor = () => (deps.cache !== undefined ? deps.cache : globalThis.caches?.default);
  const sources = new Map();
  const names = config => {
    if (!sources.has(config.namesPointerURL)) {
      sources.set(config.namesPointerURL, createNamesSource({
        pointerURL: config.namesPointerURL, siteOrigin, fetchImpl, cache: cacheFor(),
      }));
    }
    return sources.get(config.namesPointerURL);
  };

  return {
    async fetch(request, env = {}, ctx = undefined) {
      const url = new URL(request.url);
      const path = url.pathname;
      const handled = path === '/l' || path.startsWith('/l/') || path.startsWith('/.well-known/');
      if (!handled) {
        return env.ASSETS ? env.ASSETS.fetch(request) : respond(request, renderStatus('not_found'), { status: 404, cacheControl: caching.missing });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return respond(request, 'Method not allowed', {
          status: 405, type: 'text/plain; charset=utf-8', cacheControl: caching.never, headers: { Allow: 'GET, HEAD' },
        });
      }
      const config = configFrom(env);
      if (path.startsWith('/.well-known/')) return wellKnown(request, path, config, env);

      const match = routePattern.exec(path);
      // Anything else under /l/ is answered here, without calling the database.
      if (!match) return respond(request, renderStatus('not_found'), { status: 404, cacheControl: caching.missing });

      const cache = cacheFor();
      const now = deps.now ?? Date.now;
      const download = match[2] === '.lode';
      // The page differs on Android, which gets the button that opens the
      // app. The edge cache keeps one copy for Android and one for the rest;
      // browsers are told the page varies by User-Agent.
      const android = !download && androidPattern.test(request.headers.get('User-Agent') ?? '');
      const vary = download ? undefined : 'User-Agent';
      // One entry per path and device, so query strings can't bypass the cache.
      const key = new Request(`${url.origin}${path}${android ? '?device=android' : ''}`, { method: 'GET' });
      const cached = cache ? await cache.match(key).catch(() => undefined) : undefined;
      if (cached) return forBrowser(request, cached, now(), vary);
      const { edge, response } = await shareResponse(key, match[1], download, android, config, { fetch: fetchImpl, names, now }, ctx);
      if (cache && edge > 0) {
        const stored = new Response(response.clone().body, { status: response.status, headers: response.headers });
        stored.headers.set('Cache-Control', `public, max-age=${edge}`);
        // A failed cache write only costs the next view a database call.
        const put = cache.put(key, stored).catch(() => {});
        if (ctx?.waitUntil) ctx.waitUntil(put); else await put;
      }
      return forBrowser(request, response, now(), vary);
    },
  };
}

export default createWorker();
