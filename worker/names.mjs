// English names by catalog id, from names.json in the hosted game data
// ({dataVersion, names: {<id>: <name>}}), published by lodestar-data beside
// each release's manifest at <baseURL>names.json. The pointer (sctmg/latest.json)
// names the releases. Parsed names are kept in this isolate, and the file in the
// Cache API keyed by dataVersion, so a cold start costs one cache read and one
// parse. The last names that loaded keep being served if a refresh fails.
//
// The same release's game.json, text/en.json, rules/en.json and
// armies/<army>.json give the page its rules: unit profiles, weapons,
// abilities, card text, and the core rules and glossary that text links to.
// They load only for a list's army, after the names, the same way: once per
// isolate, and through the Cache API keyed by dataVersion and path.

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

// The pointer's usable releases, newest format first: [{ dataVersion, baseURL, namesURL }].
// Releases whose baseURL isn't an absolute https URL ending in "/", or whose
// dataVersion isn't safe, are dropped, as the pointer contract says.
export function releasesFromPointer(pointer) {
  if (!isObject(pointer) || pointer.pointerVersion !== 1 || !Array.isArray(pointer.releases)) return [];
  return pointer.releases
    .filter(release => isObject(release) && Number.isInteger(release.formatVersion)
      && typeof release.dataVersion === 'string' && dataVersionPattern.test(release.dataVersion)
      && isHTTPSDirectory(release.baseURL))
    .sort((a, b) => b.formatVersion - a.formatVersion)
    .map(release => ({ dataVersion: release.dataVersion, baseURL: release.baseURL, namesURL: `${release.baseURL}names.json` }));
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

// Army ids as game.json spells them, safe to put in a path.
const armyIDPattern = /^[a-z0-9][a-z0-9-]{0,39}$/;

// Text by key (`<id>/name`, `<id>/text`), own non-empty strings only.
export function textFromJSON(json) {
  if (!isObject(json)) return undefined;
  const text = new Map();
  for (const [key, value] of Object.entries(json)) {
    if (typeof value === 'string' && value !== '') text.set(key, value);
  }
  return text;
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
  let good; // { release, names }: the last names that loaded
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

  // One file of a release, parsed by parse(json), which returns undefined for
  // a file that doesn't fit. Only a file that parses is put in the Cache API.
  async function fileFor(cacheKey, url, parse) {
    try {
      const key = new Request(`${siteOrigin}/.share-cache/${cacheKey}`);
      let text = cache ? await readText(await cache.match(key).catch(() => undefined)) : undefined;
      const cached = text !== undefined;
      if (!cached) {
        text = await readText(await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(4_000) }));
      }
      if (text === undefined) return undefined;
      const parsed = parse(JSON.parse(text));
      if (parsed !== undefined && cache && !cached) {
        // Not awaited: a slow cache write mustn't hold up the page.
        cache.put(key, new Response(text, {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${namesCacheSeconds}` },
        })).catch(() => {});
      }
      return parsed;
    } catch {
      return undefined;
    }
  }

  function namesFor(release) {
    return fileFor(`names/${encodeURIComponent(release.dataVersion)}`, release.namesURL,
      json => namesFromJSON(json, release.dataVersion));
  }

  // The rules files of the release whose names loaded: { dataVersion, game,
  // text, core, armies: Map of army id to a promise of the army or undefined }.
  let rules;
  function rulesFor(release) {
    if (rules?.dataVersion === release.dataVersion) return rules;
    const version = encodeURIComponent(release.dataVersion);
    const file = path => fileFor(`data/${version}/${path}`, `${release.baseURL}${path}`, json => (isObject(json) ? json : undefined));
    rules = {
      dataVersion: release.dataVersion,
      game: file('game.json'),
      text: fileFor(`data/${version}/text/en.json`, `${release.baseURL}text/en.json`, textFromJSON),
      core: fileFor(`data/${version}/rules/en.json`, `${release.baseURL}rules/en.json`, json => (Array.isArray(json?.sections) ? json : undefined)),
      armies: new Map(),
      army(id) {
        if (!this.armies.has(id)) {
          this.armies.set(id, file(`armies/${id}.json`).then(army => (army?.id === id ? army : undefined)));
        }
        return this.armies.get(id);
      },
    };
    return rules;
  }

  async function refresh() {
    // Newest format first, until one release's names load.
    for (const release of await readReleases()) {
      if (good?.release.dataVersion === release.dataVersion) {
        checkAfter = now() + pointerLifetimeMs;
        return good.names;
      }
      const names = await namesFor(release);
      if (names) {
        good = { release, names };
        checkAfter = now() + pointerLifetimeMs;
        return names;
      }
    }
    checkAfter = now() + retryAfterMs;
    return good?.names;
  }

  async function load() {
    if (now() < checkAfter) return good?.names;
    refreshing ??= refresh().finally(() => { refreshing = undefined; });
    return refreshing;
  }

  return {
    // A Map of id to English name, or undefined when no names have ever loaded.
    load,
    // The rules for one army, from the release whose names loaded:
    // { game, text, core, army }, with army undefined when the release
    // doesn't have it. Undefined when there are no names, or game.json,
    // text/en.json or rules/en.json can't be loaded. A failed load is tried again on the next request.
    async rules(armyID) {
      if (typeof armyID !== 'string' || !armyIDPattern.test(armyID)) return undefined;
      if (!(await load()) || !good) return undefined;
      const files = rulesFor(good.release);
      const [game, text, core, army] = await Promise.all([files.game, files.text, files.core, files.army(armyID)]);
      if (!game || !text || !core) {
        if (rules === files) rules = undefined;
        return undefined;
      }
      if (!army) files.armies.delete(armyID);
      return { game, text, core, army };
    },
  };
}
