// Server-rendered HTML for /l/<code>. The list name is the only text from the
// sharer that reaches the page. Every other name comes from Lodestar's own
// names data by catalog id; the snapshot's names are never read here.

import { androidPackage, appScheme, discordURL, rulesSite, siteOrigin } from './config.mjs';

export const missingName = 'Not in current game data';
const maximumGraphemes = 100;
const removedCharacters = /[\p{Cc}\p{Cf}]/gu;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const expiryFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => entities[character]);
}

// Controls and format characters (including bidi overrides) are removed, the
// result is cut to 100 grapheme clusters, and an empty name becomes undefined.
// Escape the result before putting it in HTML.
export function cleanListName(value) {
  if (typeof value !== 'string') return undefined;
  let name = '';
  let count = 0;
  for (const { segment } of graphemes.segment(value.toWellFormed().replace(removedCharacters, ''))) {
    if (count++ === maximumGraphemes) break;
    name += segment;
  }
  name = name.trim();
  return name === '' ? undefined : name;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function own(object, key) {
  return isObject(object) && typeof key === 'string' && Object.hasOwn(object, key) ? object[key] : undefined;
}

function amount(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1_000_000 ? value : undefined;
}

function sum(values) {
  return values.reduce((total, value) => total + (value ?? 0), 0);
}

// What the page shows, from the document's ids and the snapshot's numbers.
// With no names, unit, card and other names are left out.
export function summarize(document, names) {
  const list = isObject(document.list) ? document.list : {};
  const roster = isObject(document.roster) ? document.roster : {};
  const snapshot = isObject(document.snapshot) ? document.snapshot : {};
  const name = id => (typeof id === 'string' && id !== '' ? (names?.get(id) ?? missingName) : undefined);

  const units = (Array.isArray(roster.units) ? roster.units : []).filter(isObject).map(entry => {
    const unit = own(snapshot.units, entry.unitID);
    const composition = (Array.isArray(unit?.compositions) ? unit.compositions : [])
      .find(item => isObject(item) && item.id === entry.compositionID);
    const upgradeIDs = (Array.isArray(entry.upgradeIDs) ? entry.upgradeIDs : []).filter(id => typeof id === 'string');
    const baseMinerals = amount(composition?.minerals);
    const upgradeMinerals = upgradeIDs.map(id => amount(own(own(own(unit?.upgrades, id), 'minerals'), entry.compositionID)));
    return {
      name: name(entry.unitID) ?? missingName,
      upgrades: upgradeIDs.map(name),
      models: amount(composition?.models),
      supply: amount(composition?.supply),
      minerals: baseMinerals === undefined && upgradeMinerals.every(value => value === undefined)
        ? undefined : sum([baseMinerals, ...upgradeMinerals]),
    };
  });
  const cards = (Array.isArray(roster.cards) ? roster.cards : []).filter(isObject).map(entry => ({
    name: name(entry.cardID) ?? missingName,
    gas: amount(own(own(snapshot.cards, entry.cardID), 'gas')),
  }));

  return {
    listName: cleanListName(list.name),
    army: name(list.armyID),
    factionCard: name(list.factionCardID),
    scale: name(list.scaleID),
    mission: name(roster.mission),
    deployment: name(roster.deployment),
    units,
    cards,
    totals: {
      supply: sum(units.map(unit => unit.supply)),
      minerals: sum(units.map(unit => unit.minerals)),
      gas: sum(cards.map(card => card.gas)),
      models: sum(units.map(unit => unit.models)),
      units: units.length,
    },
  };
}

export function expiryText(expiresAt) {
  const date = typeof expiresAt === 'string' ? new Date(expiresAt) : undefined;
  return date && !Number.isNaN(date.getTime()) ? `Expires ${expiryFormat.format(date)}` : undefined;
}

const plural = (count, word) => `${numbers.format(count)} ${word}${count === 1 ? '' : 's'}`;
const shown = value => (value === undefined ? '–' : numbers.format(value));
const nameHTML = value => (value === missingName ? `<span class="missing">${missingName}</span>` : escapeHTML(value));

function head({ title, description, meta = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <meta name="referrer" content="no-referrer">
  <meta name="theme-color" content="#070d22" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f5f7fc" media="(prefers-color-scheme: light)">
  <title>${escapeHTML(title)}</title>
  <meta name="description" content="${escapeHTML(description)}">${meta}
  <link rel="icon" href="/assets/mark-small.svg" type="image/svg+xml" media="(prefers-color-scheme: dark)">
  <link rel="icon" href="/assets/mark-small-light.svg" type="image/svg+xml" media="(prefers-color-scheme: light)">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/share/share.css">
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header wrap">
    <a class="brand" href="/" aria-label="Lodestar home"><picture><source srcset="/assets/mark-small-light.svg" media="(prefers-color-scheme: light)"><img src="/assets/mark-small.svg" width="42" height="42" alt=""></picture><img class="wordmark" src="/assets/wordmark.svg" width="160" height="18" alt="Lodestar"></a>
  </header>`;
}

// The website's standard footer, with absolute links because this page lives under /l/.
function footer(extra = '') {
  return `
  <footer class="wrap">${extra}<div class="footer-top"><a class="brand" href="/" aria-label="Lodestar home"><picture><source srcset="/assets/mark-small-light.svg" media="(prefers-color-scheme: light)"><img src="/assets/mark-small.svg" width="32" height="32" alt=""></picture><span>LODESTAR</span></a><span class="footer-links"><a href="${discordURL}" rel="noopener">Discord</a><a href="/support.html">Support</a><a href="/lodestar-privacy.html">Privacy policy</a></span></div><p>An independent companion for StarCraft: The Miniatures Game. Not affiliated with or endorsed by the game’s creators. Game names and trademarks belong to their respective owners.</p><p class="copyright">© 2026 Stephen Barnes</p></footer>
</body>
</html>
`;
}

function storeLinks(code, config) {
  const fallback = encodeURIComponent(config.playStoreURL);
  const intent = `intent://share/${code}#Intent;scheme=${appScheme};package=${androidPackage};S.browser_fallback_url=${fallback};end`;
  const apple = config.appStoreID
    ? `<a class="share-store" href="https://apps.apple.com/app/id${config.appStoreID}">Download on the App Store</a>`
    : `<a class="share-store" href="/#testing">Get Lodestar for iPhone, iPad and Mac</a>`;
  return `
    <div class="share-actions">
      <a class="button" href="${escapeHTML(intent)}">Open in Lodestar on Android</a>
      ${apple}
      <a class="share-store" href="${escapeHTML(config.playStoreURL)}">Get it on Google Play</a>
      <a class="share-store" href="/l/${code}.lode" download="lodestar-${code}.lode">Download .lode</a>
    </div>`;
}

function unitsSection(summary) {
  const rows = summary.units.map(unit => `
          <tr><th scope="row">${nameHTML(unit.name)}${unit.upgrades.length
            ? `<span class="share-upgrades">${unit.upgrades.map(nameHTML).join(', ')}</span>` : ''}</th><td>${shown(unit.models)}</td><td>${shown(unit.supply)}</td><td>${shown(unit.minerals)}</td></tr>`).join('');
  const cards = summary.cards.map(card => `
        <li>${nameHTML(card.name)}<span>${card.gas === undefined ? '–' : `${numbers.format(card.gas)} gas`}</span></li>`).join('');
  const game = [['Mission', summary.mission], ['Deployment', summary.deployment]]
    .filter(([, value]) => value !== undefined)
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${nameHTML(value)}</dd></div>`).join('');
  return `
    <section class="share-section" aria-labelledby="units-title">
      <h2 id="units-title">Units</h2>${summary.units.length ? `
      <table class="share-units">
        <thead><tr><th scope="col">Unit</th><th scope="col">Models</th><th scope="col">Supply</th><th scope="col">Minerals</th></tr></thead>
        <tbody>${rows}
        </tbody>
      </table>` : `
      <p>No units yet.</p>`}${summary.cards.length ? `
      <h2>Tactical cards</h2>
      <ul class="share-cards">${cards}
      </ul>` : ''}${game ? `
      <dl class="share-game">${game}</dl>` : ''}
      <p class="share-note">Rules are on the <a href="${rulesSite}" rel="noopener">official rules site</a>.</p>
    </section>`;
}

// The page for a share that was found. names is a Map, or undefined for the
// fallback that shows only the list name, totals and buttons.
export function renderList({ code, document, expiresAt, names, config }) {
  const summary = summarize(document, names);
  const listName = summary.listName ?? 'Untitled list';
  const url = `${siteOrigin}/l/${code}`;
  const title = [listName, summary.army, summary.scale].filter(part => part && part !== missingName).join(' · ');
  const description = `${numbers.format(summary.totals.supply)} supply · ${numbers.format(summary.totals.minerals)} minerals · ${plural(summary.totals.units, 'unit')}`;
  const banner = config.appStoreID
    ? `\n  <meta name="apple-itunes-app" content="app-id=${config.appStoreID}, app-argument=${url}">` : '';
  const meta = `${banner}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Lodestar">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="${escapeHTML(title)}">
  <meta property="og:description" content="${escapeHTML(description)}">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="${escapeHTML(title)}">
  <meta name="twitter:description" content="${escapeHTML(description)}">`;
  const details = [summary.army, summary.factionCard, summary.scale].filter(Boolean);
  const totals = [['Supply', summary.totals.supply], ['Minerals', summary.totals.minerals], ['Gas', summary.totals.gas],
    ['Units', summary.totals.units], ['Models', summary.totals.models]]
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${numbers.format(value)}</dd></div>`).join('');
  const expiry = expiryText(expiresAt);
  const report = `mailto:${config.reportEmail}?subject=${encodeURIComponent(`Report shared list ${code}`)}&body=${encodeURIComponent(`Shared list: ${url}\n\nWhat's wrong with it:\n`)}`;
  return `${head({ title: `${listName} · Lodestar`, description, meta })}
  <main id="main" class="wrap share">
    <p class="eyebrow">Shared army list</p>
    <h1>${escapeHTML(listName)}</h1>${names && details.length ? `
    <p class="share-details">${details.map(nameHTML).join(' · ')}</p>` : ''}
    <section class="share-section" aria-labelledby="totals-title">
      <h2 id="totals-title">Costs as shared</h2>
      <dl class="share-totals">${totals}</dl>
      <p class="share-note">From the list when it was shared. Costs may differ after a balance update.</p>
    </section>${storeLinks(code, config)}${names ? unitsSection(summary) : `
    <p class="share-fallback">Open in Lodestar to see the units.</p>`}
  </main>${footer(`
    <p class="share-footer">${expiry ? `${escapeHTML(expiry)} · ` : ''}<a href="${escapeHTML(report)}">Report this list</a></p>`)}`;
}

const statusPages = {
  expired: ['This link has expired', 'Shared lists stay up for 180 days. Ask the person who shared it for a new link.'],
  deleted: ['This link was deleted', 'The person who shared this list deleted the link.'],
  removed: ['This list was removed', 'This shared list is no longer available.'],
  not_found: ['No list at this link', 'Check that the link was copied in full.'],
  unavailable: ['Lodestar can’t load this list right now', 'Try again in a few minutes.'],
};

export function renderStatus(status) {
  const [title, message] = statusPages[status] ?? statusPages.not_found;
  return `${head({ title: `${title} · Lodestar`, description: title })}
  <main id="main" class="wrap share">
    <p class="eyebrow">Shared army list</p>
    <h1>${title}</h1>
    <p>${message}</p>
    <p><a class="button" href="/">Visit the Lodestar website</a></p>
  </main>${footer()}`;
}
