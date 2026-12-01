// English names by catalog id, from names.json in the hosted game data
// ({dataVersion, names: {<id>: <name>}}), published by lodestar-data beside
// each release's manifest at <baseURL>names.json. The pointer (sctmg/latest.json)
// names the releases. Parsed names are kept in this isolate, and the file in the
// Cache API keyed by dataVersion, so a cold start costs one cache read and one
// parse. The last names that loaded keep being served if a refresh fails.

const pointerLifetimeMs = 5 * 60_000;
// After a failed refresh, the source waits a minute before trying again.
const retryAfterMs = 60_000;
const namesCacheSeconds = 7 * 24 * 60 * 60;
const maximumBytes = 2_000_000;
// As in fixtures/game-data/pointer.schema.json.
const dataVersionPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isHTTPSDirectory(value) {
  if (typeof value !== 'string' || !value.endsWith('/')) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

// The pointer's usable releases, newest format first: [{ dataVersion, namesURL }].
// Releases whose baseURL isn't an absolute https URL ending in "/", or whose
// dataVersion isn't safe, are dropped, as the pointer contract says.
export function releasesFromPointer(pointer) {
  if (!isObject(pointer) || pointer.pointerVersion !== 1 || !Array.isArray(pointer.releases)) return [];
  return pointer.releases
    .filter(release => isObject(release) && Number.isInteger(release.formatVersion)
      && typeof release.dataVersion === 'string' && dataVersionPattern.test(release.dataVersion)
      && isHTTPSDirectory(release.baseURL))
    .sort((a, b) => b.formatVersion - a.formatVersion)
    .map(release => ({ dataVersion: release.dataVersion, namesURL: `${release.baseURL}names.json` }));
}

// Only own, non-empty string values, so ids like "__proto__" or "constructor"
// never resolve to something that isn't a name.
export function namesFromJSON(json, dataVersion) {
  if (!isObject(json) || json.dataVersion !== dataVersion || !isObject(json.names)) return undefined;
  const names = new Map();
  for (const [id, name] of Object.entries(json.names)) {
    if (typeof name === 'string' && name !== '') names.set(id, name);
  }
  return names;
}

async function readText(response) {
  if (!response?.ok) return undefined;
  const declared = Number(response.headers.get('Content-Length'));
  if (declared > maximumBytes) return undefined;
  const text = await response.text();
  return text.length > maximumBytes ? undefined : text;
}

// options: pointerURL (empty means no source), siteOrigin (for the cache
// key), fetchImpl, cache (a Cache API cache, optional), now.
export function createNamesSource({ pointerURL, siteOrigin, fetchImpl = fetch, cache, now = Date.now }) {
  if (!pointerURL) return { async load() { return undefined; } };
  let good; // { dataVersion, names }: the last names that loaded
  let checkAfter = 0; // when to read the pointer again
  let refreshing;

  async function readReleases() {
    try {
      const text = await readText(await fetchImpl(pointerURL, {
        redirect: 'manual', signal: AbortSignal.timeout(3_000), cf: { cacheTtl: 300, cacheEverything: true },
      }));
      return text === undefined ? [] : releasesFromPointer(JSON.parse(text));
    } catch {
      return [];
    }
  }

  async function namesFor(release) {
    try {
      const key = new Request(`${siteOrigin}/.share-cache/names/${encodeURIComponent(release.dataVersion)}`);
      let text = cache ? await readText(await cache.match(key).catch(() => undefined)) : undefined;
      const cached = text !== undefined;
      if (!cached) {
        text = await readText(await fetchImpl(release.namesURL, { redirect: 'manual', signal: AbortSignal.timeout(4_000) }));
      }
      if (text === undefined) return undefined;
      const names = namesFromJSON(JSON.parse(text), release.dataVersion);
      if (names && cache && !cached) {
        // Not awaited: a slow cache write mustn't hold up the page.
        cache.put(key, new Response(text, {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${namesCacheSeconds}` },
        })).catch(() => {});
      }
      return names;
    } catch {
      return undefined;
    }
  }

  async function refresh() {
    // Newest format first, until one release's names load.
    for (const release of await readReleases()) {
      if (good?.dataVersion === release.dataVersion) {
        checkAfter = now() + pointerLifetimeMs;
        return good.names;
      }
      const names = await namesFor(release);
      if (names) {
        good = { dataVersion: release.dataVersion, names };
        checkAfter = now() + pointerLifetimeMs;
        return names;
      }
    }
    checkAfter = now() + retryAfterMs;
    return good?.names;
  }

  return {
    // A Map of id to English name, or undefined when no names have ever loaded.
    async load() {
      if (now() < checkAfter) return good?.names;
      refreshing ??= refresh().finally(() => { refreshing = undefined; });
      return refreshing;
    },
  };
}
