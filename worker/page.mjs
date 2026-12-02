// Server-rendered HTML for /l/<code>. The list name is the only text from the
// sharer that reaches the page. Every other name comes from Lodestar's own
// names data by catalog id; the snapshot's names are never read here.

import { androidPackage, appScheme, discordURL, rulesSite, siteOrigin } from './config.mjs';
import { slotOrder } from './rules.mjs';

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

const ids = value => (Array.isArray(value) ? value : []).filter(id => typeof id === 'string' && id !== '');

// What the page shows, from the document's ids and the snapshot's numbers.
// With no names, unit, card and other names are left out. rules (from
// rules.mjs) adds each unit's and card's rules; without it the page has no
// rules sheets. The snapshot's slot is used only when it's a known slot.
export function summarize(document, names, rules) {
  const list = isObject(document.list) ? document.list : {};
  const roster = isObject(document.roster) ? document.roster : {};
  const snapshot = isObject(document.snapshot) ? document.snapshot : {};
  const name = id => (typeof id === 'string' && id !== '' ? (names?.get(id) ?? missingName) : undefined);
  const armyID = typeof list.armyID === 'string' ? list.armyID : undefined;

  const units = (Array.isArray(roster.units) ? roster.units : []).filter(isObject).map(entry => {
    const unit = own(snapshot.units, entry.unitID);
    const composition = (Array.isArray(unit?.compositions) ? unit.compositions : [])
      .find(item => isObject(item) && item.id === entry.compositionID);
    const upgradeIDs = ids(entry.upgradeIDs);
    const baseMinerals = amount(composition?.minerals);
    const upgradeMinerals = upgradeIDs.map(id => amount(own(own(own(unit?.upgrades, id), 'minerals'), entry.compositionID)));
    const detail = rules?.unit(entry.unitID, upgradeIDs);
    const snapshotSlot = slotOrder.includes(unit?.slot) ? unit.slot : undefined;
    return {
      name: name(entry.unitID) ?? missingName,
      // Units built the same way share one rules sheet.
      sheetKey: detail ? JSON.stringify([entry.unitID, entry.compositionID, [...upgradeIDs].sort()]) : undefined,
      slot: detail ? detail.slot : snapshotSlot,
      unique: detail ? detail.unique : unit?.unique === true,
      upgrades: upgradeIDs.map((id, index) => ({ name: name(id), minerals: upgradeMinerals[index] })),
      models: amount(composition?.models),
      supply: amount(composition?.supply),
      minerals: baseMinerals === undefined && upgradeMinerals.every(value => value === undefined)
        ? undefined : sum([baseMinerals, ...upgradeMinerals]),
      detail,
    };
  });
  const cards = (Array.isArray(roster.cards) ? roster.cards : []).filter(isObject).map(entry => ({
    name: name(entry.cardID) ?? missingName,
    gas: amount(own(own(snapshot.cards, entry.cardID), 'gas')),
    detail: rules?.card(entry.cardID, armyID),
  }));
  const missions = ids(roster.missions).length ? ids(roster.missions) : ids([roster.mission]);
  const deployments = ids(roster.deployments).length ? ids(roster.deployments) : ids([roster.deployment]);

  return {
    listName: cleanListName(list.name),
    army: name(list.armyID),
    armyID: armyID && /^[a-z0-9-]{1,40}$/.test(armyID) ? armyID : undefined,
    factionCard: name(list.factionCardID),
    factionDetail: rules?.card(list.factionCardID, armyID),
    scale: name(list.scaleID),
    limits: rules?.scaleLimits(list.scaleID) ?? {},
    // For the term links in rules text.
    rules,
    slotTitle: slot => rules?.slotTitle(slot) ?? slot.charAt(0).toUpperCase() + slot.slice(1),
    missions: missions.map(name),
    deployments: deployments.map(name),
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

// The intent link only works in Android browsers, so other devices don't
// get it.
function storeLinks(code, config, android) {
  const fallback = encodeURIComponent(config.playStoreURL);
  const intent = `intent://share/${code}#Intent;scheme=${appScheme};package=${androidPackage};S.browser_fallback_url=${fallback};end`;
  const apple = config.appStoreID
    ? `<a class="share-store" href="https://apps.apple.com/app/id${config.appStoreID}">Download on the App Store</a>`
    : `<a class="share-store" href="/#testing">Get Lodestar for iPhone, iPad and Mac</a>`;
  return `
    <div class="share-actions">
      ${android ? `<a class="button" href="${escapeHTML(intent)}">Open in Lodestar on Android</a>` : ''}
      ${apple}
      <a class="share-store" href="${escapeHTML(config.playStoreURL)}">Get it on Google Play</a>
      <a class="share-store" href="/l/${code}.lode" download="lodestar-${code}.lode">Download .lode</a>
    </div>`;
}

// The data's inline **bold**, *italic* and ***both*** as runs of text:
// [{ text, bold, italic }]. Markers left open at the end of the line are
// text: single asterisks first, then all of them.
function inlineRuns(line) {
  const parts = line.split(/(\*{1,3})/);
  const parse = literal => {
    let bold = false;
    let italic = false;
    const runs = [];
    for (const part of parts) {
      if (/^\*{1,3}$/.test(part) && !literal.has(part.length)) {
        if (part.length !== 1) bold = !bold;
        if (part.length !== 2) italic = !italic;
      } else if (part) {
        const last = runs.at(-1);
        if (last && last.bold === bold && last.italic === italic) last.text += part;
        else runs.push({ text: part, bold, italic });
      }
    }
    return bold || italic ? undefined : runs;
  };
  return parse(new Set()) ?? parse(new Set([1])) ?? parse(new Set([1, 2, 3]));
}

// One line of rules text as HTML. link (optional) gives the line's term
// links as [{ start, end, sheetID }] in its plain text; each becomes a
// button that opens that term's sheet.
function inlineHTML(line, link) {
  const runs = inlineRuns(line);
  const plain = runs.map(run => run.text).join('');
  const links = link ? link(plain) : [];
  const cuts = new Set([0, plain.length]);
  let position = 0;
  for (const run of runs) {
    run.start = position;
    position += run.text.length;
    cuts.add(run.start);
  }
  for (const { start, end } of links) cuts.add(start).add(end);
  const points = [...cuts].sort((a, b) => a - b);
  let html = '';
  for (let index = 0; index + 1 < points.length; index += 1) {
    const [start, end] = [points[index], points[index + 1]];
    const opening = links.find(item => item.start === start);
    if (opening) html += `<button class="term" type="button" popovertarget="${opening.sheetID}">`;
    const run = runs.findLast(item => item.start <= start);
    let piece = escapeHTML(plain.slice(start, end));
    if (run.italic) piece = `<em>${piece}</em>`;
    if (run.bold) piece = `<strong>${piece}</strong>`;
    html += piece;
    if (links.some(item => item.end === end)) html += '</button>';
  }
  return html;
}

// Rules text: escaped, with the data's bold and italics, one paragraph per
// line, and term links when link is given (see inlineHTML).
export function prose(text, link) {
  return String(text).split(/\n+/).map(line => line.trim()).filter(Boolean)
    .map(line => `<p>${inlineHTML(line, link)}</p>`).join('');
}

// The sheets for glossary keywords and core rules that rules text links to.
// Each term gets one sheet, made the first time something links to it, and
// sheets can link on to more terms, up to termLimit sheets.
const termLimit = 200;
function createTerms(rules) {
  const sheetIDs = new Map();
  const queue = [];
  function sheetFor(kind, id) {
    const key = `${kind} ${id}`;
    if (sheetIDs.has(key)) return sheetIDs.get(key);
    if (sheetIDs.size >= termLimit) return undefined;
    const term = kind === 'rule' ? rules.rule(id) : rules.keyword(id);
    if (!term) return undefined;
    const sheetID = `term-${sheetIDs.size + 1}`;
    sheetIDs.set(key, sheetID);
    queue.push({ kind, term, sheetID });
    return sheetID;
  }
  return {
    // A link function for prose(), for text belonging to excluding (a
    // keyword or rule id) or to nothing.
    link: excluding => plain => rules.links(plain, excluding)
      .map(item => ({ ...item, sheetID: sheetFor(item.kind, item.id) }))
      .filter(item => item.sheetID),
    // Every term sheet linked to so far, including those its sheets link to.
    sheets() {
      const html = [];
      for (let next = queue.shift(); next; next = queue.shift()) {
        html.push(next.kind === 'rule' ? ruleSheet(next.term, next.sheetID, this) : keywordSheet(next.term, next.sheetID, this));
      }
      return html.join('');
    },
  };
}

const numberedTitle = rule => escapeHTML(rule.number ? `${rule.number} ${rule.title}` : rule.title);

function ruleBlocksHTML(blocks, link) {
  return blocks.map(block => {
    switch (block.type) {
      case 'paragraph':
        return prose(block.text, link);
      case 'callout':
        return `<div class="callout">${prose(block.text, link)}</div>`;
      case 'bullets':
      case 'numbered': {
        const tag = block.type === 'bullets' ? 'ul' : 'ol';
        return `<${tag}>${block.items.map(item => `<li>${inlineHTML(item, link)}</li>`).join('')}</${tag}>`;
      }
      case 'table': {
        const columns = Math.max(1, ...block.rows.map(row => row.cells?.length ?? 0));
        return `<div class="table"><table>${block.rows.map(row => (row.group !== undefined
          ? `<tr><th colspan="${columns}">${inlineHTML(row.group, link)}</th></tr>`
          : `<tr>${row.cells.map(cell => `<td>${inlineHTML(cell, link)}</td>`).join('')}</tr>`)).join('')}</table></div>`;
      }
      default:
        return '';
    }
  }).join('');
}

function ruleSheet(rule, id, terms) {
  const link = terms.link(rule.id);
  const children = (nodes, level) => nodes.map(child => `
        <section class="rule-part level-${level}"><h${Math.min(level + 2, 5)}>${numberedTitle(child)}</h${Math.min(level + 2, 5)}><div class="prose">${ruleBlocksHTML(child.blocks, link)}</div>${children(child.children, level + 1)}</section>`).join('');
  return sheet(id, numberedTitle(rule), `${rule.part ? `
        <p class="sheet-eyebrow">${escapeHTML(rule.part)}</p>` : ''}${rule.blocks.length ? `
        <div class="prose">${ruleBlocksHTML(rule.blocks, link)}</div>` : ''}${children(rule.children, 1)}`);
}

function keywordSheet(keyword, id, terms) {
  return sheet(id, escapeHTML(keyword.name), `
        <p class="sheet-eyebrow">Glossary</p>
        <div class="prose">${prose(keyword.text, terms.link(keyword.id))}</div>`);
}

const chip = (text, kind = '') => `<span class="chip${kind ? ` ${kind}` : ''}">${text}</span>`;
const chips = items => (items.length ? `<div class="chips">${items.join('')}</div>` : '');
const accentKey = value => (/^[a-z-]{1,20}$/.test(value ?? '') ? value : 'other');

// A resource tile with its bar: "250 / 2,000" when the scale has a limit.
function resourceTile(label, kind, value, limit) {
  const fraction = limit ? Math.min(1, value / limit) : undefined;
  const bar = fraction === undefined ? '' : `
        <svg class="bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="4" rx="2"/><rect class="fill" width="${(fraction * 100).toFixed(1)}" height="4" rx="2"/></svg>`;
  return `
      <div class="tile tile-${kind}"><dt>${label}</dt><dd>${numbers.format(value)}${limit ? `<span class="limit"> / ${numbers.format(limit)}</span>` : ''}</dd>${bar}</div>`;
}

// The title of an item: a button that opens its sheet when it has rules.
function itemTitle(text, sheetID) {
  return sheetID
    ? `<h3><button class="open" type="button" popovertarget="${sheetID}">${text}</button></h3><span class="more" aria-hidden="true"></span>`
    : `<h3>${text}</h3>`;
}

function unitItem(unit, sheetID) {
  const facts = [
    ...(unit.unique ? [chip('Unique', 'chip-unique')] : []),
    ...(unit.models === undefined ? [] : [chip(plural(unit.models, 'model'), 'chip-outline')]),
    ...(unit.supply === undefined ? [] : [chip(`Supply ${numbers.format(unit.supply)}`, 'chip-outline')]),
  ];
  const stats = (unit.detail?.stats ?? []).map(stat => chip(`<abbr title="${escapeHTML(stat.label)}">${escapeHTML(stat.abbreviation)}</abbr> <b>${escapeHTML(stat.value)}</b>`, 'chip-stat'));
  const upgrades = unit.upgrades.map(upgrade => chip(`${nameHTML(upgrade.name ?? missingName)}${upgrade.minerals ? ` · +${numbers.format(upgrade.minerals)}` : ''}`, 'chip-upgrade'));
  return `
        <article class="item${sheetID ? ' has-sheet' : ''}">
          <div class="item-head">${itemTitle(nameHTML(unit.name), sheetID)}${unit.minerals === undefined ? '' : `<span class="pill pill-minerals">${numbers.format(unit.minerals)} minerals</span>`}</div>
          ${chips(facts)}${chips(stats)}${chips(upgrades)}
        </article>`;
}

function cardItem(card, sheetID, kind) {
  const detail = card.detail;
  const gas = card.gas ?? detail?.gas;
  const facts = [
    ...(detail?.perRound ? [chip(escapeHTML(detail.perRound), 'chip-income')] : []),
    ...(detail?.slots ?? []).map(slot => chip(escapeHTML(slot.text), `chip-slot slot-${accentKey(slot.slot)}`)),
  ];
  const badge = kind === 'Faction' ? '<span class="pill pill-kind">Faction</span>'
    : gas === undefined ? '' : `<span class="pill pill-gas">${numbers.format(gas)} gas</span>`;
  return `
        <article class="item${sheetID ? ' has-sheet' : ''}">
          <div class="item-head">${itemTitle(nameHTML(card.name), sheetID)}${badge}</div>
          ${chips(facts)}
        </article>`;
}

// accent: the class that sets the section's colour, such as slot-core.
function group(id, title, accent, count, items) {
  return `
      <section class="group ${accent}" aria-labelledby="${id}">
        <h2 id="${id}"><span class="dot" aria-hidden="true"></span>${escapeHTML(title)}<span class="count">${numbers.format(count)}</span></h2>${items}
      </section>`;
}

// A weapon keyword chip, which opens the keyword's sheet when it's in the
// glossary.
function keywordChip(keyword, terms) {
  const target = terms?.link()(keyword).find(item => item.kind === 'keyword' && item.start === 0)?.sheetID;
  return target
    ? `<button class="chip chip-keyword" type="button" popovertarget="${target}">${escapeHTML(keyword)}</button>`
    : chip(escapeHTML(keyword), 'chip-keyword');
}

function weaponHTML(weapon, terms) {
  const tags = [
    ...(weapon.surge ? [chip(`Surge: ${escapeHTML(weapon.surge)}`, 'chip-outline')] : []),
    ...weapon.keywords.map(keyword => keywordChip(keyword, terms)),
  ];
  return `
            <div class="rule">
              <div class="rule-head"><h4>${escapeHTML(weapon.name)}</h4>${weapon.upgrade ? chip('Upgrade', 'chip-type accent-upgrade') : ''}</div>${weapon.from ? `
              <p class="from">From ${escapeHTML(weapon.from)}</p>` : ''}
              <dl class="profile">${weapon.profile.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHTML(value)}</dd></div>`).join('')}</dl>
              ${chips(tags)}${weapon.condition ? `
              <p class="from">Only with ${inlineHTML(weapon.condition, terms?.link())}</p>` : ''}
            </div>`;
}

function abilityHTML(ability, terms) {
  const badges = [
    ...(ability.type ? [chip(escapeHTML(ability.type), `chip-type accent-${ability.typeKey}`)] : []),
    ...(ability.cost ? [chip(escapeHTML(ability.cost), 'chip-cost')] : []),
    ...(ability.upgrade ? [chip('Upgrade', 'chip-type accent-upgrade')] : []),
  ];
  return `
            <div class="rule">
              <div class="rule-head"><h4>${escapeHTML(ability.name)}</h4><span class="badges">${badges.join('')}</span></div>${ability.from ? `
              <p class="from">From ${escapeHTML(ability.from)}</p>` : ''}${ability.text ? `
              <div class="prose">${prose(ability.text, terms?.link())}</div>` : ''}
            </div>`;
}

function phasesHTML(phases, terms) {
  return phases.map(phase => `
          <section class="phase accent-${accentKey(phase.phase)}">
            <h3><span class="dot" aria-hidden="true"></span>${escapeHTML(phase.title)}<span class="count">${numbers.format(phase.items.length)}</span></h3>
            <div class="panel">${phase.items.map(item => (item.kind === 'weapon' ? weaponHTML(item, terms) : abilityHTML(item, terms))).join('')}
            </div>
          </section>`).join('');
}

function sheet(id, title, body) {
  return `
    <div class="sheet" id="${id}" popover role="dialog" aria-labelledby="${id}-title">
      <div class="sheet-head"><h2 id="${id}-title">${title}</h2><button class="sheet-close" type="button" popovertarget="${id}" popovertargetaction="hide" aria-label="Close">×</button></div>
      <div class="sheet-body">${body}
      </div>
    </div>`;
}

function unitSheet(unit, id, terms) {
  const detail = unit.detail;
  const header = chips([
    ...(detail.role ? [chip(escapeHTML(detail.role), `chip-type slot-${accentKey(detail.slot)}`)] : []),
    ...(detail.unique ? [chip('Unique', 'chip-unique')] : []),
    ...detail.tags.map(tag => chip(escapeHTML(tag), 'chip-outline')),
  ]);
  const stats = detail.stats.length ? `
        <section><h3 class="label">Characteristics</h3><dl class="profile stats">${detail.stats.map(stat => `<div><dt>${escapeHTML(stat.label)}</dt><dd>${escapeHTML(stat.value)}</dd></div>`).join('')}</dl></section>` : '';
  const inList = [
    ...(unit.models === undefined ? [] : [plural(unit.models, 'model')]),
    ...(unit.supply === undefined ? [] : [`Supply ${numbers.format(unit.supply)}`]),
    ...(unit.minerals === undefined ? [] : [`${numbers.format(unit.minerals)} minerals`]),
  ];
  const upgrades = detail.upgrades.length ? `
        <section><h3 class="label">Upgrades in this list</h3><div class="panel">${detail.upgrades.map(upgrade => `
          <div class="rule"><h4>${escapeHTML(upgrade.name)}</h4>${upgrade.notes.map(note => `<p class="from">${escapeHTML(note)}</p>`).join('')}</div>`).join('')}
        </div></section>` : '';
  const keywords = detail.keywords.length ? `
        <section><h3 class="label">Weapon keywords</h3><div class="panel">${detail.keywords.map(keyword => `
          <div class="rule"><h4>${escapeHTML(keyword.name)}</h4><div class="prose">${prose(keyword.definition, terms?.link(keyword.id))}</div></div>`).join('')}
        </div></section>` : '';
  return sheet(id, nameHTML(unit.name), `
        ${header}${inList.length ? `<p class="in-list">In this list: ${inList.join(' · ')}</p>` : ''}${stats}${phasesHTML(detail.phases, terms)}${upgrades}${keywords}`);
}

function cardSheet(card, id, terms) {
  const detail = card.detail;
  const gas = card.gas ?? detail.gas;
  const header = chips([
    chip(escapeHTML(detail.kind), 'chip-type accent-any'),
    ...(detail.unique ? [chip('Unique', 'chip-unique')] : []),
    ...(gas === undefined ? [] : [chip(`${numbers.format(gas)} gas`, 'chip-gas')]),
    ...(detail.perRound ? [chip(escapeHTML(detail.perRound), 'chip-income')] : []),
    ...detail.slots.map(slot => chip(escapeHTML(slot.text), `chip-slot slot-${accentKey(slot.slot)}`)),
  ]);
  const summons = detail.summons.length ? `
        <p class="in-list">Summons ${detail.summons.map(escapeHTML).join(', ')}</p>` : '';
  return sheet(id, nameHTML(card.name), `
        ${header}${summons}${phasesHTML(detail.phases, terms)}`);
}

function listSections(summary) {
  const cardItems = [
    ...(summary.factionCard ? [cardItem({ name: summary.factionCard, detail: summary.factionDetail }, summary.factionDetail ? 'card-faction' : undefined, 'Faction')] : []),
    ...summary.cards.map((card, index) => cardItem(card, card.detail ? `card-${index + 1}` : undefined, 'Tactical')),
  ];
  // One sheet per way a unit is built, numbered in list order.
  const unitSheets = new Map();
  for (const unit of summary.units) {
    if (unit.sheetKey && !unitSheets.has(unit.sheetKey)) unitSheets.set(unit.sheetKey, { id: `unit-${unitSheets.size + 1}`, unit });
  }
  const sheetFor = unit => unitSheets.get(unit.sheetKey)?.id;
  const sections = [];
  if (cardItems.length) sections.push(group('group-cards', 'Cards', 'accent-cards', cardItems.length, cardItems.join('')));
  const slots = [...slotOrder, undefined];
  for (const slot of slots) {
    const entries = summary.units.map(unit => ({ unit })).filter(({ unit }) => (slot ? unit.slot === slot : !slotOrder.includes(unit.slot)));
    if (!entries.length) continue;
    const title = slot ? summary.slotTitle(slot) : 'Other units';
    sections.push(group(`group-${slot ?? 'other'}`, title, slot ? `slot-${slot}` : 'accent-other', entries.length,
      entries.map(({ unit }) => unitItem(unit, sheetFor(unit))).join('')));
  }
  if (!summary.units.length) sections.push(`
      <p class="empty">No units yet.</p>`);
  const game = [['Missions', summary.missions], ['Deployments', summary.deployments]].filter(([, values]) => values.length);
  if (game.length) {
    sections.push(group('group-game', 'Game', 'accent-game', sum(game.map(([, values]) => values.length)), `
        <article class="item">${game.map(([label, values]) => `
          <h3 class="label">${label}</h3>${chips(values.map(value => chip(nameHTML(value), 'chip-outline')))}`).join('')}
        </article>`));
  }
  const terms = summary.rules ? createTerms(summary.rules) : undefined;
  const sheets = [
    ...(summary.factionDetail ? [cardSheet({ name: summary.factionCard, detail: summary.factionDetail }, 'card-faction', terms)] : []),
    ...summary.cards.map((card, index) => (card.detail ? cardSheet(card, `card-${index + 1}`, terms) : '')),
    ...[...unitSheets.values()].map(({ id, unit }) => unitSheet(unit, id, terms)),
  ].join('');
  const termSheets = sheets && terms ? terms.sheets() : '';
  const hint = sheets ? `
    <p class="share-note">Tap a unit or card to see its rules, and a highlighted term for its core rule.</p>` : '';
  return `${hint}${sections.join('')}
    <p class="share-note">Rules from Lodestar’s game data. The <a href="${rulesSite}" rel="noopener">official rules site</a> has the full rules.</p>${sheets}${termSheets}`;
}

// The page for a share that was found. names is a Map, or undefined for the
// fallback that shows only the list name, totals and buttons. rules (from
// rules.mjs) is optional and adds the rules sheets. android adds the button
// that opens the app on Android.
export function renderList({ code, document, expiresAt, names, rules, config, android = false }) {
  const summary = summarize(document, names, names ? rules : undefined);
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
  const subtitle = [summary.army, summary.scale].filter(Boolean);
  const faction = names && (summary.factionCard || subtitle.length) ? `
    <div class="banner army-${summary.armyID ?? 'other'}">
      <span class="banner-mark" aria-hidden="true"></span>
      <div><p class="banner-title">${summary.factionCard ? (summary.factionDetail
        ? `<button class="open" type="button" popovertarget="card-faction">${nameHTML(summary.factionCard)}</button>`
        : nameHTML(summary.factionCard)) : ''}</p>${subtitle.length ? `<p class="banner-subtitle">${subtitle.map(nameHTML).join(' · ')}</p>` : ''}</div>
    </div>` : '';
  const totals = `
    <dl class="tiles">${resourceTile('Minerals', 'minerals', summary.totals.minerals, summary.limits.minerals)}${resourceTile('Gas', 'gas', summary.totals.gas, summary.limits.gas)}${resourceTile('Supply', 'supply', summary.totals.supply)}
    </dl>
    <p class="share-note">${plural(summary.totals.units, 'unit')} · ${plural(summary.totals.models, 'model')}. Costs are from the list when it was shared and may differ after a balance update.</p>`;
  const expiry = expiryText(expiresAt);
  const report = `mailto:${config.reportEmail}?subject=${encodeURIComponent(`Report shared list ${code}`)}&body=${encodeURIComponent(`Shared list: ${url}\n\nWhat's wrong with it:\n`)}`;
  return `${head({ title: `${listName} · Lodestar`, description, meta })}
  <main id="main" class="wrap share">
    <p class="eyebrow">Shared army list</p>
    <h1>${escapeHTML(listName)}</h1>${faction}${totals}${storeLinks(code, config, android)}${names ? listSections(summary) : `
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
