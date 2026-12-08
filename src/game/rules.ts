import { neighbors, neighborsDir } from './hex';
import {
  Action, Building, CAPITAL_DEFENCE, CASTLE_COST, CASTLE_DEFENCE, GameState, Hand, HUT_BASE_COST, HUT_COST_STEP,
  HUT_INCOME, MAX_STRENGTH, MOVE_RANGE,
  PEASANT_COST, TargetKind, Tile, TOWER_COST, TOWER_DEFENCE, TREE_BONUS, WAGES,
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
  const seen = new Set([i]);
  const stack = [i];
  while (stack.length) {
    const c = stack.pop()!;
    for (const n of nb(s, c)) {
      if (!seen.has(n) && s.tiles[n].land && s.tiles[n].owner === owner) {
        seen.add(n);
        stack.push(n);
      }
    }
  }
  return [...seen];
}

export interface Territory {
  owner: number;
  tiles: number[];
  /** Capital tile index, -1 if none. */
  cap: number;
}

export function allTerritories(s: GameState, owner?: number): Territory[] {
  const seen = new Set<number>();
  const out: Territory[] = [];
  s.tiles.forEach((t, i) => {
    if (!t.land || seen.has(i) || (owner !== undefined && t.owner !== owner)) return;
    const tiles = territoryOf(s, i);
    tiles.forEach((x) => seen.add(x));
    out.push({ owner: t.owner, tiles, cap: tiles.find((x) => s.tiles[x].feature === 'capital') ?? -1 });
  });
  return out;
}

export function income(s: GameState, tiles: number[]): number {
  const land = tiles.filter((i) => !isTree(s.tiles[i]) && s.tiles[i].feature !== 'grave').length;
  return land + HUT_INCOME * tiles.filter((i) => s.tiles[i].feature === 'hut').length;
}

/** Price of the next hut in the territory of capital `cap`: 12 + 2 per hut already there. */
export function hutCost(s: GameState, cap: number): number {
  const huts = territoryOf(s, cap).filter((i) => s.tiles[i].feature === 'hut').length;
  return HUT_BASE_COST + HUT_COST_STEP * huts;
}

/** Money that goes back to the capital if the hand is cancelled. */
export function handValue(h: Hand): number {
  if (h.kind === 'unit') return h.strength * PEASANT_COST;
  return h.cost ?? TOWER_COST;
}

/** Price of a building in the territory of capital `cap`. */
export function buildCost(s: GameState, cap: number, kind: Building): number {
  return kind === 'hut' ? hutCost(s, cap) : kind === 'tower' ? TOWER_COST : CASTLE_COST;
}

export function upkeep(s: GameState, tiles: number[]): number {
  return tiles.reduce((sum, i) => sum + WAGES[s.tiles[i].unit], 0);
}

// ---------------------------------------------------------------- defence

function ownDefence(t: Tile): number {
  if (t.unit) return t.unit;
  if (t.feature === 'tower') return TOWER_DEFENCE;
  if (t.feature === 'castle') return CASTLE_DEFENCE;
  if (t.feature === 'capital') return CAPITAL_DEFENCE;
  return 0;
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
 * Where a unit of the given strength, belonging to territory `terr`, may go.
 * `from` is its current tile, or null for a unit in hand.
 */
export function unitTargets(
  s: GameState, terr: number[], from: number | null, strength: number,
): Map<number, TargetKind> {
  const out = new Map<number, TargetKind>();
  if (!terr.length) return out;
  const owner = s.tiles[terr[0]].owner;
  // Units on the board move at most MOVE_RANGE steps through their own territory.
  // A unit in hand can be placed anywhere in the territory.
  const dist = from === null ? null : stepsWithin(s, terr, from, MOVE_RANGE);
  const reach = (i: number, steps: number) => !dist || (dist.get(i) ?? Infinity) <= steps;
  for (const i of terr) {
    if (i === from || !reach(i, MOVE_RANGE)) continue;
    const t = s.tiles[i];
    if (t.unit) {
      if (t.unit + strength <= MAX_STRENGTH) out.set(i, 'merge');
    } else if (t.feature === null) out.set(i, 'move');
    else if (isTree(t) || t.feature === 'grave') out.set(i, 'chop');
  }
  for (const i of terr) {
    if (!reach(i, MOVE_RANGE - 1)) continue; // the attack itself is the last step
    for (const n of nb(s, i)) {
      const tn = s.tiles[n];
      if (out.has(n) || !tn.land || tn.owner === owner) continue;
      if (defence(s, n) < strength) out.set(n, 'attack');
    }
  }
  return out;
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
  return unitTargets(s, territoryOf(s, i), i, t.unit);
}

export function handTargets(s: GameState): Map<number, TargetKind> {
  const h = s.hand;
  if (!h) return new Map();
  const terr = territoryOf(s, h.cap);
  if (h.kind === 'unit') return unitTargets(s, terr, null, h.strength);
  const out = new Map<number, TargetKind>();
  const spots = h.kind === 'hut' ? hutSpots(s, h.cap) : terr.filter((i) => !s.tiles[i].unit && s.tiles[i].feature === null);
  for (const i of spots) out.set(i, 'build');
  return out;
}

/** Empty tiles in the territory of `cap` that touch its capital or one of its huts. */
export function hutSpots(s: GameState, cap: number): number[] {
  const terr = territoryOf(s, cap);
  const owner = s.tiles[cap].owner;
  return terr.filter((i) => {
    const t = s.tiles[i];
    if (t.unit || t.feature !== null) return false;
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
  t.unit = 0;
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
      s.tiles[i].unit = 0;
      s.tiles[i].feature = 'grave';
    }
  }
}

/** Trees, income, wages and unit reset at the start of the current player's turn. */
export function startTurn(s: GameState) {
  const p = s.current;
  const mine = s.tiles.map((t, i) => (t.land && t.owner === p ? i : -1)).filter((i) => i >= 0);

  // Trees spread (decided on a snapshot, so new trees don't chain in one turn).
  const grow: [number, 'pine' | 'palm'][] = [];
  for (const i of mine) {
    const t = s.tiles[i];
    if (t.unit || t.feature !== null) continue;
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
function landUnit(s: GameState, to: number, strength: number, kind: TargetKind, moved: boolean) {
  const t = s.tiles[to];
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
      if (h && h.kind === 'unit' && h.cap === a.cap) return h.strength < MAX_STRENGTH && c.money >= PEASANT_COST;
      return c.money + (h?.cap === a.cap ? handValue(h) : 0) >= PEASANT_COST;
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

/** Applies a legal action, returning a new state. Illegal actions return the same state. */
export function apply(prev: GameState, a: Action): GameState {
  if (!isLegal(prev, a)) return prev;
  const s: GameState = structuredClone(prev);
  switch (a.t) {
    case 'move': {
      const kind = targetsFrom(s, a.from).get(a.to)!;
      const strength = s.tiles[a.from].unit;
      s.tiles[a.from].unit = 0;
      s.tiles[a.from].acted = false;
      landUnit(s, a.to, strength, kind, true);
      break;
    }
    case 'buyUnit': {
      if (s.hand && !(s.hand.kind === 'unit' && s.hand.cap === a.cap)) refundHand(s);
      s.tiles[a.cap].money -= PEASANT_COST;
      if (s.hand) s.hand.strength++;
      else s.hand = { cap: a.cap, kind: 'unit', strength: 1 };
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
      else landUnit(s, a.to, h.strength, kind, false);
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
