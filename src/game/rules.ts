import { neighbors, neighborsDir } from './hex';
import {
  Action, Building, CAPITAL_DEFENCE, CASTLE_COST, CASTLE_DEFENCE, GameState, Hand, HUT_BASE_COST, HUT_COST_STEP,
  HUT_INCOME, MAX_STRENGTH, MOVE_RANGE, UNIT_RANGE,
  FIELD_HUT_INCOME, FIELD_INCOME, FORT_BONUS, MINE_INCOME, PEASANT_COST, Special, UPGRADE_MARKUP, UPGRADES, SPECIALS, TargetKind, Tile, TOWER_COST, TOWER_DEFENCE, TREE_BONUS, TREE_GROW_CHANCE, WAGES,
} from './types';

export const nb = (s: GameState, i: number) => neighbors(i, s.w, s.h);

const isTree = (t: Tile) => t.feature === 'pine' || t.feature === 'palm';

export function isCoastal(s: GameState, i: number): boolean {
  return neighborsDir(i, s.w, s.h).some((n) => n < 0 || !s.tiles[n].land);
}

// ---------------------------------------------------------------- territories

/** All tiles connected to i with the same owner. */
export function territoryOf(s: GameState, i: number): number[] {
  const owner = s.tiles[i].owner;
  if (!s.tiles[i].land) return [];
  const seen = new Uint8Array(s.tiles.length);
  seen[i] = 1;
  const out = [i];
  for (let k = 0; k < out.length; k++) {
    for (const n of nb(s, out[k])) {
      if (!seen[n] && s.tiles[n].land && s.tiles[n].owner === owner) {
        seen[n] = 1;
        out.push(n);
      }
    }
  }
  return out;
}

export interface Territory {
  owner: number;
  tiles: number[];
  /** Capital tile index, -1 if none. */
  cap: number;
}

export function allTerritories(s: GameState, owner?: number): Territory[] {
  const seen = new Uint8Array(s.tiles.length);
  const out: Territory[] = [];
  s.tiles.forEach((t, i) => {
    if (!t.land || seen[i] || (owner !== undefined && t.owner !== owner)) return;
    const tiles = territoryOf(s, i);
    for (const x of tiles) seen[x] = 1;
    out.push({ owner: t.owner, tiles, cap: tiles.find((x) => s.tiles[x].feature === 'capital') ?? -1 });
  });
  return out;
}

export function income(s: GameState, tiles: number[]): number {
  return tiles.reduce((sum, i) => sum + tileIncome(s.tiles[i]), 0);
}

/** What one tile earns per round: 1, nothing under a tree or grave, plus huts and special ground. */
export function tileIncome(t: Tile): number {
  if (isTree(t) || t.feature === 'grave') return 0;
  const hut = t.feature === 'hut';
  let v = 1 + (hut ? HUT_INCOME : 0);
  if (t.terrain === 'field') v += FIELD_INCOME + (hut ? FIELD_HUT_INCOME : 0);
  if (t.terrain === 'mine' && t.unit) v += MINE_INCOME;
  return v;
}

/** Price of the next hut in the territory of capital `cap`: 12 + 2 per hut already there. */
export function hutCost(s: GameState, cap: number): number {
  const huts = territoryOf(s, cap).filter((i) => s.tiles[i].feature === 'hut').length;
  return HUT_BASE_COST + HUT_COST_STEP * huts;
}

// ---------------------------------------------------------------- unit stats

/** Strength a unit attacks with (0 = it can't attack). Normal units attack and defend with their strength. */
export const attackOf = (strength: number, special?: Special) => (special ? SPECIALS[special].attack : strength);
/** Tiles a unit may move per turn. */
export const rangeOf = (s: GameState, strength: number, special?: Special) =>
  special ? SPECIALS[special].range
    : isMulti(s) ? UNIT_RANGE[strength] ?? UNIT_RANGE[UNIT_RANGE.length - 1] : MOVE_RANGE;
/** True when the game uses the multi-unit rules (special units, slower peasants). */
export const isMulti = (s: GameState) => s.rules === 'multi';
/** Upkeep of the unit on tile t. */
export const wageOf = (t: Tile) => (t.special ? SPECIALS[t.special].wage : WAGES[t.unit]);
/** Wage of the unit in hand. */
export const handWage = (h: Hand) => (h.special ? SPECIALS[h.special].wage : WAGES[h.strength]);

/** Removes the unit from tile t. */
function clearUnit(t: Tile) {
  t.unit = 0;
  delete t.special;
}

/** Money that goes back to the capital if the hand is cancelled. */
export function handValue(h: Hand): number {
  if (h.special) return h.cost ?? SPECIALS[h.special].cost;
  if (h.kind === 'unit') return h.strength * PEASANT_COST;
  return h.cost ?? TOWER_COST;
}

/** Price of a building in the territory of capital `cap`. */
export function buildCost(s: GameState, cap: number, kind: Building): number {
  return kind === 'hut' ? hutCost(s, cap) : kind === 'tower' ? TOWER_COST : CASTLE_COST;
}

export function upkeep(s: GameState, tiles: number[]): number {
  return tiles.reduce((sum, i) => sum + (s.tiles[i].unit ? wageOf(s.tiles[i]) : 0), 0);
}

// ---------------------------------------------------------------- defence

function ownDefence(t: Tile): number {
  const base = t.unit ? (t.special ? SPECIALS[t.special].defence : t.unit)
    : t.feature === 'tower' ? TOWER_DEFENCE
    : t.feature === 'castle' ? CASTLE_DEFENCE
    : t.feature === 'capital' ? CAPITAL_DEFENCE
    : 0;
  // A fort adds to whatever stands or is built on it (a hut too), not to empty ground.
  const occupied = t.unit > 0 || t.feature === 'tower' || t.feature === 'castle' || t.feature === 'capital' || t.feature === 'hut';
  return base + (t.terrain === 'fort' && occupied ? FORT_BONUS : 0);
}

/** Strength an attacker must beat (strictly) to take tile i. */
export function defence(s: GameState, i: number): number {
  const t = s.tiles[i];
  let d = ownDefence(t);
  for (const n of nb(s, i)) {
    const tn = s.tiles[n];
    if (tn.land && tn.owner === t.owner) d = Math.max(d, ownDefence(tn));
  }
  return d;
}

// ---------------------------------------------------------------- targets

/**
 * Where a unit of the given strength (and special type, if any), belonging to territory
 * `terr`, may go. `from` is its current tile, or null for a unit in hand.
 * Special units never merge, and a guard (attack 0) never attacks.
 */
export function unitTargets(
  s: GameState, terr: number[], from: number | null, strength: number, special?: Special,
): Map<number, TargetKind> {
  const out = new Map<number, TargetKind>();
  if (!terr.length) return out;
  const owner = s.tiles[terr[0]].owner;
  const range = rangeOf(s, strength, special);
  const attack = attackOf(strength, special);
  // Units on the board move at most `range` steps through their own territory.
  // A unit in hand can be placed anywhere in the territory.
  const dist = from === null ? null : stepsWithin(s, terr, from, range);
  const reach = (i: number, steps: number) => !dist || (dist.get(i) ?? Infinity) <= steps;
  for (const i of terr) {
    if (i === from || !reach(i, range)) continue;
    const t = s.tiles[i];
    if (t.unit) {
      if (!special && !t.special && t.unit + strength <= MAX_STRENGTH) out.set(i, 'merge');
    } else if (t.feature === null) out.set(i, 'move');
    else if (isTree(t) || t.feature === 'grave') out.set(i, 'chop');
  }
  if (attack <= 0) return out;
  const shot = special ? SPECIALS[special].shot : undefined;
  if (shot) {
    // Ranged units shoot from where they stand, over anything, at a unit or building.
    if (from === null) return out;
    for (const [n] of gridSteps(s, from, shot)) {
      const tn = s.tiles[n];
      if (!tn.land || tn.owner === owner || tn.owner < 0) continue;
      const target = tn.unit > 0 || ['capital', 'tower', 'castle', 'hut'].includes(tn.feature ?? '');
      if (target && defence(s, n) < attack) out.set(n, 'shoot');
    }
    return out;
  }
  for (const i of terr) {
    if (!reach(i, range - 1)) continue; // the attack itself is the last step
    for (const n of nb(s, i)) {
      const tn = s.tiles[n];
      if (out.has(n) || !tn.land || tn.owner === owner) continue;
      if (defence(s, n) < attack) out.set(n, 'attack');
    }
  }
  return out;
}

/** Step counts from `from` to every tile within `max` steps, over land and water. */
export function gridSteps(s: GameState, from: number, max: number): Map<number, number> {
  const dist = new Map([[from, 0]]);
  let frontier = [from];
  for (let d = 1; d <= max && frontier.length; d++) {
    const next: number[] = [];
    for (const c of frontier) for (const n of nb(s, c)) if (!dist.has(n)) { dist.set(n, d); next.push(n); }
    frontier = next;
  }
  dist.delete(from);
  return dist;
}

/** Step counts from `from` to territory tiles, walking only through the territory, up to `max`. */
export function stepsWithin(s: GameState, terr: number[], from: number, max: number): Map<number, number> {
  const inside = new Set(terr);
  const dist = new Map([[from, 0]]);
  let frontier = [from];
  for (let d = 1; d <= max && frontier.length; d++) {
    const next: number[] = [];
    for (const c of frontier) {
      for (const n of nb(s, c)) {
        if (inside.has(n) && !dist.has(n)) {
          dist.set(n, d);
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return dist;
}

/** Targets for the unit standing on tile i (empty if it has acted or isn't the current player's). */
export function targetsFrom(s: GameState, i: number): Map<number, TargetKind> {
  const t = s.tiles[i];
  if (!t.unit || t.acted || t.owner !== s.current) return new Map();
  return unitTargets(s, territoryOf(s, i), i, t.unit, t.special);
}

export function handTargets(s: GameState): Map<number, TargetKind> {
  const h = s.hand;
  if (!h) return new Map();
  const terr = territoryOf(s, h.cap);
  if (h.kind === 'unit') return unitTargets(s, terr, null, h.strength, h.special);
  const out = new Map<number, TargetKind>();
  const kind = h.kind;
  const spots = kind === 'hut' ? hutSpots(s, h.cap) : terr.filter((i) => canBuildOn(s.tiles[i], kind));
  for (const i of spots) out.set(i, 'build');
  return out;
}

/** Whether building `kind` may go on tile t: an empty tile or a grave; a castle may also replace a tower. */
export function canBuildOn(t: Tile, kind: Building): boolean {
  if (t.unit) return false;
  return t.feature === null || t.feature === 'grave' || (kind === 'castle' && t.feature === 'tower');
}

/** Tiles in the territory of `cap` a hut may go on (empty or a grave) that touch its capital or one of its huts. */
export function hutSpots(s: GameState, cap: number): number[] {
  const terr = territoryOf(s, cap);
  const owner = s.tiles[cap].owner;
  return terr.filter((i) => {
    const t = s.tiles[i];
    if (!canBuildOn(t, 'hut')) return false;
    return nb(s, i).some((n) => s.tiles[n].owner === owner && (s.tiles[n].feature === 'capital' || s.tiles[n].feature === 'hut'));
  });
}

// ---------------------------------------------------------------- capitals

/** Size of the territory each capital belongs to, used to decide merges. */
function capitalSizes(s: GameState): Map<number, number> {
  const m = new Map<number, number>();
  for (const terr of allTerritories(s)) if (terr.cap >= 0) m.set(terr.cap, terr.tiles.length);
  return m;
}

function placeCapital(s: GameState, tiles: number[]) {
  const score = (i: number) => {
    const t = s.tiles[i];
    const building = t.feature === 'tower' || t.feature === 'castle' || t.feature === 'hut';
    const kind = !t.unit && t.feature === null ? 3 : !t.unit && !building ? 2 : !t.unit ? 1 : 0;
    const inner = nb(s, i).filter((n) => tiles.includes(n)).length;
    return kind * 10 + inner;
  };
  const best = tiles.reduce((a, b) => (score(b) > score(a) ? b : a));
  const t = s.tiles[best];
  clearUnit(t);
  t.feature = 'capital';
  t.money = 0;
}

/**
 * Fix up capitals after the map changed: one capital per territory of 2+ tiles,
 * none for single tiles. Merged territories pool their money into the capital
 * of the formerly largest territory.
 */
export function normalizeCapitals(s: GameState, before = new Map<number, number>()) {
  for (const terr of allTerritories(s)) {
    if (terr.owner < 0) continue; // unclaimed land has no capital
    const caps = terr.tiles.filter((i) => s.tiles[i].feature === 'capital');
    if (terr.tiles.length < 2) {
      for (const c of caps) {
        s.tiles[c].feature = null;
        s.tiles[c].money = 0;
      }
    } else if (caps.length === 0) {
      placeCapital(s, terr.tiles);
    } else if (caps.length > 1) {
      const keep = caps.reduce((a, b) => {
        const sa = before.get(a) ?? 0, sb = before.get(b) ?? 0;
        return sb > sa || (sb === sa && s.tiles[b].money > s.tiles[a].money) ? b : a;
      });
      for (const c of caps) {
        if (c === keep) continue;
        s.tiles[keep].money += s.tiles[c].money;
        s.tiles[c].feature = null;
        s.tiles[c].money = 0;
      }
    }
  }
}

// ---------------------------------------------------------------- turns

function killUnits(s: GameState, tiles: number[]) {
  for (const i of tiles) {
    if (s.tiles[i].unit) {
      clearUnit(s.tiles[i]);
      s.tiles[i].feature = 'grave';
    }
  }
}

/**
 * A 0..1 roll for tile i this turn, made from the game's seed: the same game always rolls
 * the same way, so undo and the AI's look-ahead see the same trees.
 */
function roll(s: GameState, i: number): number {
  const x = Math.sin(s.seed * 12.9898 + s.turn * 78.233 + s.current * 37.719 + i * 3.17 + 0.5) * 43758.5453;
  return x - Math.floor(x);
}

/** Trees, income, wages and unit reset at the start of the current player's turn. */
export function startTurn(s: GameState) {
  const p = s.current;
  const mine = s.tiles.map((t, i) => (t.land && t.owner === p ? i : -1)).filter((i) => i >= 0);

  // Trees spread (decided on a snapshot, so new trees don't chain in one turn),
  // under the multi-unit rules each only with TREE_GROW_CHANCE. Graves always turn into trees.
  const chance = isMulti(s) ? TREE_GROW_CHANCE : 1;
  const grow: [number, 'pine' | 'palm'][] = [];
  for (const i of mine) {
    const t = s.tiles[i];
    if (t.unit || t.feature !== null || roll(s, i) >= chance) continue;
    const ns = nb(s, i).map((n) => s.tiles[n]);
    if (ns.filter((n) => n.feature === 'pine').length >= 2) grow.push([i, 'pine']);
    else if (isCoastal(s, i) && ns.some((n) => n.feature === 'palm')) grow.push([i, 'palm']);
  }
  for (const i of mine) {
    if (s.tiles[i].feature === 'grave') s.tiles[i].feature = isCoastal(s, i) ? 'palm' : 'pine';
  }
  for (const [i, f] of grow) s.tiles[i].feature = f;

  // Economy.
  for (const terr of allTerritories(s, p)) {
    if (terr.cap < 0) {
      killUnits(s, terr.tiles);
      continue;
    }
    const cap = s.tiles[terr.cap];
    cap.money += income(s, terr.tiles) - upkeep(s, terr.tiles);
    if (cap.money < 0) {
      killUnits(s, terr.tiles);
      cap.money = 0;
    }
  }
  for (const i of mine) s.tiles[i].acted = false;
}

function updatePlayers(s: GameState) {
  s.players.forEach((pl, p) => {
    if (pl.out) return;
    const alive = s.tiles.some((t) => t.land && t.owner === p && (t.unit > 0 || t.feature === 'capital'));
    if (!alive) pl.out = true;
  });
  const left = s.players.map((pl, p) => (pl.out ? -1 : p)).filter((p) => p >= 0);
  if (left.length === 1) s.winner = left[0];
}

function refundHand(s: GameState) {
  const h = s.hand;
  if (!h) return;
  s.tiles[h.cap].money += handValue(h);
  s.hand = null;
}

function endTurn(s: GameState) {
  refundHand(s);
  if (s.winner !== null) return;
  let p = s.current;
  do {
    p = (p + 1) % s.players.length;
    if (p <= s.current) s.turn++;
  } while (s.players[p].out && p !== s.current);
  s.current = p;
  startTurn(s);
  updatePlayers(s);
}

// ---------------------------------------------------------------- actions

/**
 * Puts a unit of `strength` onto target `to`. `moved` is true for a unit that walked
 * there from the board: it has used its one move this turn (except when merging).
 * Units placed from hand keep theirs.
 */
function landUnit(s: GameState, to: number, strength: number, kind: TargetKind, moved: boolean, special?: Special) {
  const t = s.tiles[to];
  if (kind !== 'merge') {
    if (special) t.special = special;
    else delete t.special;
  }
  switch (kind) {
    case 'move':
      t.unit = strength;
      t.acted = moved;
      break;
    case 'merge':
      // Merging doesn't use up a move: the merged unit can still move unless the
      // unit it merged into already had. (The mover itself is always unmoved.)
      t.unit += strength;
      break;
    case 'chop': {
      if (isTree(t)) {
        const cap = territoryOf(s, to).find((i) => s.tiles[i].feature === 'capital');
        if (cap !== undefined) s.tiles[cap].money += TREE_BONUS;
      }
      t.feature = null;
      t.unit = strength;
      t.acted = true;
      break;
    }
    case 'attack': {
      const before = capitalSizes(s);
      t.owner = s.current;
      t.unit = strength;
      t.acted = true;
      t.feature = null;
      t.money = 0;
      normalizeCapitals(s, before);
      updatePlayers(s);
      break;
    }
  }
}

/** A ranged hit on tile i: a unit there dies (leaving a grave), a building is knocked down. */
function shoot(s: GameState, i: number) {
  const t = s.tiles[i];
  if (t.unit) {
    clearUnit(t);
    t.feature = 'grave';
    t.acted = false;
  } else {
    const before = capitalSizes(s);
    if (t.feature === 'capital') t.money = 0;
    t.feature = null;
    normalizeCapitals(s, before);
  }
  updatePlayers(s);
}

/**
 * Price to upgrade the current player's unit on tile `at` to `kind`, or null if it can't be:
 * the total paid ends up about UPGRADE_MARKUP times the direct price.
 */
export function upgradePrice(s: GameState, at: number, kind: Special): number | null {
  const t = s.tiles[at];
  if (!isMulti(s) || !t.unit || t.owner !== s.current) return null;
  const from = t.special ?? (t.unit === 1 ? 'peasant' : null);
  if (!from || !UPGRADES[from].includes(kind)) return null;
  const paid = t.special ? SPECIALS[t.special].cost : PEASANT_COST;
  return Math.round(SPECIALS[kind].cost * UPGRADE_MARKUP - paid);
}

/** Whether `a` is legal in state `s`. */
export function isLegal(s: GameState, a: Action): boolean {
  if (s.winner !== null) return false;
  switch (a.t) {
    case 'move':
      return !s.hand && targetsFrom(s, a.from).has(a.to);
    case 'buyUnit': {
      const c = s.tiles[a.cap];
      if (c.feature !== 'capital' || c.owner !== s.current) return false;
      const h = s.hand;
      if (a.strength !== undefined) {
        if (a.strength < 1 || a.strength > MAX_STRENGTH) return false;
        return c.money + (h?.cap === a.cap ? handValue(h) : 0) >= a.strength * PEASANT_COST;
      }
      if (h && h.kind === 'unit' && !h.special && h.cap === a.cap) return h.strength < MAX_STRENGTH && c.money >= PEASANT_COST;
      return c.money + (h?.cap === a.cap ? handValue(h) : 0) >= PEASANT_COST;
    }
    case 'hire': {
      const c = s.tiles[a.cap];
      if (!isMulti(s) || c.feature !== 'capital' || c.owner !== s.current || !SPECIALS[a.kind]) return false;
      const refund = s.hand?.cap === a.cap ? handValue(s.hand) : 0;
      return c.money + refund >= SPECIALS[a.kind].cost;
    }
    case 'upgrade': {
      const price = upgradePrice(s, a.at, a.kind);
      const cap = territoryOf(s, a.at).find((i) => s.tiles[i].feature === 'capital');
      return !s.hand && price !== null && cap !== undefined && s.tiles[cap].money >= price;
    }
    case 'build': {
      const c = s.tiles[a.cap];
      if (c.feature !== 'capital' || c.owner !== s.current) return false;
      const refund = s.hand?.cap === a.cap ? handValue(s.hand) : 0;
      if (c.money + refund < buildCost(s, a.cap, a.kind)) return false;
      return a.kind !== 'hut' || hutSpots(s, a.cap).length > 0;
    }
    case 'place':
      return handTargets(s).has(a.to);
    case 'cancelHand':
      return !!s.hand;
    case 'endTurn':
      return true;
  }
}

/** Copy of a tile, written out field by field: much faster than a spread in the AI's inner loop. */
function copyTile(t: Tile): Tile {
  const c: Tile = { land: t.land, owner: t.owner, unit: t.unit, acted: t.acted, feature: t.feature, money: t.money };
  if (t.special) c.special = t.special;
  if (t.terrain) c.terrain = t.terrain;
  return c;
}

/**
 * Deep copy of a game state. Every tile, player and the hand are flat objects, so copying
 * them one level deep is enough, and far faster than structuredClone (which the AI's
 * search calls for every candidate move). A new field on Tile must be added to copyTile.
 */
export function cloneState(s: GameState): GameState {
  return {
    ...s,
    tiles: s.tiles.map(copyTile),
    players: s.players.map((p) => ({ ...p })),
    hand: s.hand ? { ...s.hand } : null,
  };
}

/** Applies a legal action, returning a new state. Illegal actions return the same state. */
export function apply(prev: GameState, a: Action): GameState {
  if (!isLegal(prev, a)) return prev;
  const s = cloneState(prev);
  switch (a.t) {
    case 'move': {
      const kind = targetsFrom(s, a.from).get(a.to)!;
      if (kind === 'shoot') {
        shoot(s, a.to);
        s.tiles[a.from].acted = true;
        break;
      }
      const strength = s.tiles[a.from].unit;
      const special = s.tiles[a.from].special;
      clearUnit(s.tiles[a.from]);
      s.tiles[a.from].acted = false;
      landUnit(s, a.to, strength, kind, true, special);
      break;
    }
    case 'buyUnit': {
      if (a.strength !== undefined) {
        refundHand(s);
        s.tiles[a.cap].money -= a.strength * PEASANT_COST;
        s.hand = { cap: a.cap, kind: 'unit', strength: a.strength };
        break;
      }
      if (s.hand && !(s.hand.kind === 'unit' && !s.hand.special && s.hand.cap === a.cap)) refundHand(s);
      s.tiles[a.cap].money -= PEASANT_COST;
      if (s.hand) s.hand.strength++;
      else s.hand = { cap: a.cap, kind: 'unit', strength: 1 };
      break;
    }
    case 'hire': {
      refundHand(s);
      const { cost } = SPECIALS[a.kind];
      s.tiles[a.cap].money -= cost;
      // `strength` is only a marker for special units; their stats come from SPECIALS.
      s.hand = { cap: a.cap, kind: 'unit', strength: 1, special: a.kind, cost };
      break;
    }
    case 'upgrade': {
      const cap = territoryOf(s, a.at).find((i) => s.tiles[i].feature === 'capital')!;
      s.tiles[cap].money -= upgradePrice(s, a.at, a.kind)!;
      s.tiles[a.at].special = a.kind;
      s.tiles[a.at].unit = 1;
      break;
    }
    case 'build': {
      refundHand(s);
      const cost = buildCost(s, a.cap, a.kind);
      s.tiles[a.cap].money -= cost;
      s.hand = { cap: a.cap, kind: a.kind, strength: 0, cost };
      break;
    }
    case 'place': {
      const h = s.hand!;
      const kind = handTargets(s).get(a.to)!;
      s.hand = null;
      if (kind === 'build') s.tiles[a.to].feature = h.kind as Building;
      else landUnit(s, a.to, h.strength, kind, false, h.special);
      break;
    }
    case 'cancelHand':
      refundHand(s);
      break;
    case 'endTurn':
      endTurn(s);
      break;
  }
  return s;
}

/** Units of the current player that can still do something. */
export function idleUnits(s: GameState): number[] {
  return s.tiles
    .map((_, i) => i)
    .filter((i) => targetsFrom(s, i).size > 0 && [...targetsFrom(s, i).values()].some((k) => k !== 'move'));
}
