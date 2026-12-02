// Unit and card rules for the share page, from the hosted game data
// (game.json, text/en.json and the list's armies/<army>.json). Every value is
// read defensively: a field the page doesn't recognise is left out, never
// guessed. Nothing here comes from the shared document except ids.

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const list = value => (Array.isArray(value) ? value : []);
const words = value => (typeof value === 'string' ? value : '');
const capitalized = key => key.charAt(0).toUpperCase() + key.slice(1);

// The leading all-caps words: `BURST FIRE 8" (3)` -> ['BURST', 'FIRE'].
function leadingWords(text) {
  const result = [];
  for (const word of words(text).split(' ')) {
    if (!/^[A-Z][A-Z-]*$/.test(word)) break;
    result.push(word);
  }
  return result;
}

const statAbbreviations = { speed: 'SPD', armour: 'ARM', evade: 'EVA', hp: 'HP', shield: 'SH', size: 'SIZE' };
const targets = { ground: 'Ground', flying: 'Flying', all: 'All' };
const abilityTypes = { passive: 'Passive', active: 'Active', reaction: 'Reaction' };
export const slotOrder = ['hero', 'core', 'elite', 'support', 'air'];

// rules: { game, text, army } from the names source. Returns undefined when
// the files don't have the shape the page needs.
export function createRules(rules) {
  if (!isObject(rules?.game) || !(rules.text instanceof Map)) return undefined;
  const { game, text } = rules;
  const army = isObject(rules.army) ? rules.army : undefined;
  const byID = items => new Map(list(items).filter(item => isObject(item) && typeof item.id === 'string').map(item => [item.id, item]));
  const units = byID(army?.units);
  const cards = new Map([...byID(army?.factionCards), ...byID(army?.tacticalCards)]);
  const phases = list(game.phases).filter(phase => typeof phase === 'string');
  const keywordIndex = new Map();
  for (const keyword of list(game.keywords)) {
    const id = keyword?.id;
    if (typeof id !== 'string') continue;
    // Glossary names may end in a placeholder letter, such as `BURST FIRE Y`.
    const key = leadingWords(text.get(`${id}/name`)).filter(word => word.length > 1).join(' ');
    if (key) keywordIndex.set(key, id);
  }

  const name = id => text.get(`${id}/name`);
  const label = (namespace, key) => text.get(`${namespace}.${key}/name`) ?? capitalized(key);
  const phaseTitle = phase => label('phase', phase);
  const resourceAbbreviation = armyID => {
    const resource = list(game.armies).find(item => item?.id === armyID)?.resource;
    return typeof resource === 'string' ? resource.toUpperCase() : undefined;
  };

  function abilityItem(ability, upgradeNames) {
    const cost = isObject(ability.cost) && typeof ability.cost.resource === 'string'
      ? `${Number.isInteger(ability.cost.amount) ? ability.cost.amount : 'X'} ${ability.cost.resource.toUpperCase()}` : undefined;
    const upgrade = typeof ability.upgrade === 'string' ? ability.upgrade : undefined;
    const upgradeName = upgrade && upgradeNames.get(upgrade);
    const itemName = name(ability.id) ?? 'Ability';
    return {
      kind: 'ability',
      name: itemName,
      type: abilityTypes[ability.type],
      typeKey: abilityTypes[ability.type] ? ability.type : undefined,
      cost,
      upgrade: upgrade !== undefined,
      from: upgradeName && upgradeName !== itemName ? upgradeName : undefined,
      text: words(text.get(`${ability.id}/text`)),
    };
  }

  function weaponItem(weapon, upgradeNames) {
    const surgeTags = list(weapon.surge?.tags).filter(tag => typeof tag === 'string').map(tag => label('tag', tag)).join(', ');
    const dice = typeof weapon.surge?.dice === 'string' ? weapon.surge.dice : '';
    const surge = surgeTags && dice ? `${surgeTags} (${dice})` : surgeTags || dice || undefined;
    const upgrade = typeof weapon.upgrade === 'string' ? weapon.upgrade : undefined;
    const upgradeName = upgrade && upgradeNames.get(upgrade);
    const itemName = name(weapon.id) ?? 'Weapon';
    return {
      kind: 'weapon',
      name: itemName,
      upgrade: upgrade !== undefined,
      from: upgradeName && upgradeName !== itemName ? upgradeName : undefined,
      profile: [['Range', weapon.range], ['Target', targets[weapon.target]], ['RoA', weapon.rateOfAttack], ['Hit', weapon.hit], ['Dmg', weapon.damage]]
        .filter(([, value]) => typeof value === 'string' && value !== ''),
      surge,
      keywords: list(weapon.keywords).filter(keyword => typeof keyword === 'string' && keyword !== ''),
      condition: typeof weapon.condition === 'string' && weapon.condition !== '' ? weapon.condition : undefined,
    };
  }

  // Weapons and abilities by phase, in game.json's phase order, then any
  // phase the data adds.
  function byPhase(items) {
    const order = [...phases, ...new Set(items.map(item => item.phase).filter(phase => !phases.includes(phase)))];
    return order
      .map(phase => ({ phase, title: phaseTitle(phase), items: items.filter(item => item.phase === phase).map(item => item.view) }))
      .filter(group => group.items.length > 0);
  }

  return {
    hasUnit: id => units.has(id),
    hasCard: id => cards.has(id),
    slotTitle: slot => label('slot', slot),
    scaleLimits(scaleID) {
      const scale = list(game.scales).find(item => item?.id === scaleID);
      const limit = value => (Number.isInteger(value) && value > 0 ? value : undefined);
      return { minerals: limit(scale?.minerals), gas: limit(scale?.gas) };
    },

    // The unit as it's built in the list: base weapons and abilities, plus
    // those its chosen upgrades add, minus the weapons they replace.
    unit(id, chosenUpgradeIDs = []) {
      const unit = units.get(id);
      if (!unit) return undefined;
      const chosen = new Set(chosenUpgradeIDs);
      const upgrades = list(unit.upgrades).filter(upgrade => isObject(upgrade) && typeof upgrade.id === 'string');
      const upgradeNames = new Map(upgrades.map(upgrade => [upgrade.id, name(upgrade.id) ?? upgrade.id]));
      const replaced = new Set(upgrades.filter(upgrade => chosen.has(upgrade.id) && typeof upgrade.replacesWeapon === 'string')
        .map(upgrade => upgrade.replacesWeapon));
      const included = item => isObject(item) && typeof item.id === 'string'
        && (typeof item.upgrade !== 'string' || chosen.has(item.upgrade));
      const weapons = list(unit.weapons).filter(weapon => included(weapon) && !replaced.has(weapon.id));
      const abilities = list(unit.abilities).filter(included);
      const keywordIDs = new Set(weapons.flatMap(weapon => list(weapon.keywords))
        .map(keyword => keywordIndex.get(leadingWords(keyword).join(' '))).filter(Boolean));
      const characteristics = isObject(unit.characteristics) ? unit.characteristics : {};
      const statKeys = [...list(game.characteristics), ...Object.keys(characteristics).filter(key => !list(game.characteristics).includes(key))];
      return {
        slot: typeof unit.slot === 'string' ? unit.slot : undefined,
        role: typeof unit.slot === 'string' ? label('slot', unit.slot) : undefined,
        unique: unit.unique === true,
        tags: list(unit.tags).filter(tag => typeof tag === 'string').map(tag => label('tag', tag)),
        stats: statKeys
          .map(key => ({ key, label: label('characteristic', key), abbreviation: statAbbreviations[key] ?? label('characteristic', key).toUpperCase(), value: characteristics[key] }))
          // Earlier bundles store an absent Shield as a dash.
          .filter(stat => typeof stat.value === 'string' && !['', '-', '–', '—'].includes(stat.value.trim())),
        phases: byPhase([
          ...weapons.map(weapon => ({ phase: weapon.phase, view: weaponItem(weapon, upgradeNames) })),
          ...abilities.map(ability => ({ phase: ability.phase, view: abilityItem(ability, upgradeNames) })),
        ]),
        upgrades: upgrades.filter(upgrade => chosen.has(upgrade.id)).map(upgrade => ({
          name: upgradeNames.get(upgrade.id),
          notes: [
            ...(upgrade.specialist === true ? ['Specialist: one model only'] : []),
            ...(typeof upgrade.replacesWeapon === 'string' ? [`Replaces ${name(upgrade.replacesWeapon) ?? 'a weapon'}`] : []),
          ],
        })),
        keywords: [...keywordIDs]
          .map(keywordID => ({ name: name(keywordID) ?? keywordID, definition: words(text.get(`${keywordID}/text`)) }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    },

    card(id, armyID) {
      const card = cards.get(id);
      if (!card) return undefined;
      const resource = resourceAbbreviation(armyID);
      const perRound = Number.isInteger(card.resourcePerRound) && card.resourcePerRound > 0 && resource
        ? `+${card.resourcePerRound} ${resource} / round` : undefined;
      const slots = isObject(card.slots)
        ? [...slotOrder, ...Object.keys(card.slots).filter(slot => !slotOrder.includes(slot))]
          .filter(slot => Number.isInteger(card.slots[slot]) && card.slots[slot] > 0)
          .map(slot => ({ slot, text: `${label('slot', slot)} ${card.slots[slot]}` }))
        : [];
      return {
        kind: card.kind === 'faction' ? 'Faction' : 'Tactical',
        unique: card.unique === true,
        gas: Number.isInteger(card.gas) && card.gas >= 0 ? card.gas : undefined,
        perRound,
        slots,
        phases: byPhase(list(card.abilities).filter(ability => isObject(ability) && typeof ability.id === 'string')
          .map(ability => ({ phase: ability.phase, view: abilityItem(ability, new Map()) }))),
        summons: list(card.summons).filter(summon => typeof summon === 'string').map(name).filter(Boolean),
      };
    },
  };
}
