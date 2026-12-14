import {
  allTerritories, apply, attackOf, defence, gridSteps, handTargets, handValue, hutCost, hutSpots, income, isLegal, nb, targetsFrom, territoryOf,
  unitTargets, upkeep,
} from './rules';
import {
  Action, AiLevel, CASTLE_COST, GameState, PEASANT_COST, SPECIAL_ORDER, SPECIALS, TargetKind, Tile, TOWER_COST, UPGRADES, WAGES,
} from './types';

/** What each AI level is allowed / inclined to do. */
interface Profile {
  /** Chance that a ready unit attacks at all this turn (decided once per unit and turn). */
  attackChance: number;
  /** Pick a random attack target instead of the best one. */
  randomTarget: boolean;
  /** Strongest unit it will buy for an attack. */
  maxBuy: number;
  /** Builds towers, castles and huts. */
  buildings: boolean;
  /** Money it keeps back after buying a hut. */
  hutReserve: number;
  /** Lowest next-turn balance it accepts when buying a unit. */
  minBalance: number;
  /** Looks one move ahead: simulates each attack and scores the damage to the enemy's economy. */
  lookahead: boolean;
  /** Hires raiders (to break strength-4 defences) and guards (to protect a threatened capital or huts). */
  specials: boolean;
}

const PROFILES: Record<AiLevel, Profile> = {
  easy: { attackChance: 0.55, randomTarget: true, maxBuy: 1, buildings: false, hutReserve: 0, minBalance: -2, lookahead: false, specials: false },
  normal: { attackChance: 1, randomTarget: false, maxBuy: 3, buildings: true, hutReserve: PEASANT_COST, minBalance: -2, lookahead: false, specials: true },
  hard: { attackChance: 1, randomTarget: false, maxBuy: 3, buildings: true, hutReserve: 0, minBalance: -2, lookahead: true, specials: true },
  // Hard and Very hard play the search below (greedyAction / veryHardAction); these two
  // profiles describe the older rule-based play and are kept only as a reference.
  veryhard: { attackChance: 1, randomTarget: false, maxBuy: 3, buildings: true, hutReserve: 0, minBalance: -2, lookahead: true, specials: true },
};

/** What a unit is worth in "strength points": its strength, or its price for a special unit. */
const unitWorth = (t: Tile) => (t.special ? SPECIALS[t.special].cost / PEASANT_COST : t.unit);

/** Value an enemy gets from taking tile i: capitals and huts matter most. */
function stake(s: GameState, i: number): number {
  const f = s.tiles[i].feature;
  return f === 'capital' ? 3 + s.tiles[i].money / 10 : f === 'hut' ? 2 : 0;
}

/** Strongest attack an enemy next to tile i could make next turn (its units, or what its capital can buy). */
function threatAt(s: GameState, i: number, p: number): number {
  let m = 0;
  for (const n of nb(s, i)) {
    const t = s.tiles[n];
    if (!t.land || t.owner === p || t.owner < 0) continue;
    for (const x of territoryOf(s, n)) {
      const tx = s.tiles[x];
      if (tx.unit) m = Math.max(m, attackOf(tx.unit, tx.special));
      if (tx.feature === 'capital') m = Math.max(m, Math.min(4, Math.floor(tx.money / PEASANT_COST)));
    }
  }
  return m;
}

/**
 * Best empty tile for a guard: one whose neighbourhood holds the most at stake (capital, huts)
 * while an enemy could break in today. -1 if nothing needs guarding.
 */
function guardSpot(s: GameState, terr: number[], p: number, candidates: number[]): number {
  let best = -1, bestV = 0;
  for (const i of candidates) {
    let v = 0;
    for (const n of [i, ...nb(s, i)]) {
      if (s.tiles[n].owner !== p || !terr.includes(n)) continue;
      const thr = threatAt(s, n, p);
      if (thr > defence(s, n) && thr <= 3) v += stake(s, n);
    }
    if (v > bestV) { best = i; bestV = v; }
  }
  return best;
}

/** Deterministic 0..1 value per game, turn and tile, so a "coin flip" stays the same within a turn. */
function chance(s: GameState, i: number, salt = 0): number {
  const x = Math.sin(s.seed * 12.9898 + s.turn * 78.233 + s.current * 37.719 + i * 3.17 + salt * 11.3) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Rough economic strength of player p: money in capitals plus a few turns of net income.
 * Units stuck in capital-less pieces are about to starve, so they count as lost wages.
 */
function economy(s: GameState, p: number): number {
  let v = 0;
  for (const t of allTerritories(s, p)) {
    if (t.cap < 0) {
      v -= 3 * upkeep(s, t.tiles);
      continue;
    }
    v += s.tiles[t.cap].money + 3 * (income(s, t.tiles) - upkeep(s, t.tiles)) + 2 * t.tiles.length;
  }
  return v;
}

/** Hard AI: value of an attack = damage to the victim's economy + gain to my own. */
function lookaheadScore(s: GameState, a: Action, to: number): number {
  const victim = s.tiles[to].owner;
  const after = apply(s, a);
  if (after === s) return -Infinity;
  return (economy(s, victim) - economy(after, victim)) + 0.5 * (economy(after, s.current) - economy(s, s.current));
}

/** How attractive capturing tile n is for player p. */
function attackScore(s: GameState, n: number, p: number, myTerr: Set<number>, _prof: Profile): number {
  const t = s.tiles[n];
  let score = 1;
  if (t.feature === 'capital') score += 6;
  if (t.feature === 'tower') score += 4;
  if (t.feature === 'castle') score += 5;
  if (t.feature === 'hut') score += 3;
  if (t.feature === 'pine' || t.feature === 'palm') score -= 0.5;
  if (t.terrain === 'mine') score += 4;
  if (t.terrain === 'fort') score += 2;
  if (t.terrain === 'field') score += 1.5;
  score += t.unit * 2;
  // Joining up with another of my territories is valuable.
  if (nb(s, n).some((x) => s.tiles[x].owner === p && !myTerr.has(x))) score += 3;
  // Prefer tiles of opponents that are already weak (fewer neighbours of theirs).
  score += 0.2 * nb(s, n).filter((x) => s.tiles[x].owner === p).length;
  return score;
}

/**
 * Best target from `targets`. `from` is the unit's tile, or null for a unit in hand;
 * only used by the look-ahead of the hard level.
 */
function bestTarget(
  s: GameState, targets: Map<number, TargetKind>, p: number, terr: Set<number>, prof: Profile,
  salt = 0, from: number | null = null,
): { to: number; kind: TargetKind; score: number } | null {
  let best: { to: number; kind: TargetKind; score: number } | null = null;
  for (const [to, kind] of targets) {
    let score = -1;
    if (kind === 'attack') {
      if (prof.randomTarget) score = 10 + chance(s, to, salt) * 5;
      else if (prof.lookahead) {
        const a: Action = from === null ? { t: 'place', to } : { t: 'move', from, to };
        score = 10 + Math.max(0, lookaheadScore(s, a, to)) + 0.1 * attackScore(s, to, p, terr, prof);
      } else score = 10 + attackScore(s, to, p, terr, prof);
    } else if (kind === 'shoot') score = 10 + attackScore(s, to, p, terr, prof);
    else if (kind === 'chop') score = 5;
    // Man an empty gold mine of ours (unless this unit already sits on one).
    else if (kind === 'move' && s.tiles[to].terrain === 'mine' && (from === null || s.tiles[from].terrain !== 'mine')) score = 7;
    if (score > 0 && (!best || score > best.score)) best = { to, kind, score };
  }
  return best;
}

/** Next-turn balance of a territory if it took on an extra wage. */
function projected(s: GameState, tiles: number[], extraWage: number, gain: number): number {
  return income(s, tiles) + gain - upkeep(s, tiles) - extraWage;
}

/**
 * Picks the AI's next action for the current player. Returns endTurn when done.
 * Called repeatedly; each call sees the state left by the previous action.
 */
export function nextAction(s: GameState): Action {
  const p = s.current;
  if (s.players[p].ai === 'veryhard') {
    w = W;
    return veryHardAction(s);
  }
  if (s.players[p].ai === 'hard') {
    w = W_HARD;
    return greedyAction(s);
  }
  const prof = PROFILES[s.players[p].ai ?? 'normal'];

  // Place whatever is in hand first.
  if (s.hand) {
    const targets = handTargets(s);
    if (s.hand.kind !== 'unit') {
      const enemyNear = (i: number) => nb(s, i).some((n) => s.tiles[n].land && s.tiles[n].owner !== p);
      // Towers and castles go to the front line (on a fort if there is one), huts as far
      // from it as possible (on a field if there is one).
      // Building a castle over one of its own towers only when there is no other spot.
      const all = [...targets.keys()].sort((a, b) => +(s.tiles[a].feature === 'tower') - +(s.tiles[b].feature === 'tower'));
      const spots = all.filter((i) => enemyNear(i) === (s.hand!.kind !== 'hut'));
      const ground = s.hand.kind === 'hut' ? 'field' : 'fort';
      const to = spots.find((i) => s.tiles[i].terrain === ground) ?? spots[0]
        ?? all.find((i) => s.tiles[i].terrain === ground) ?? all[0];
      return to !== undefined ? { t: 'place', to } : { t: 'cancelHand' };
    }
    const terrList = territoryOf(s, s.hand.cap);
    const terr = new Set(terrList);
    if (s.hand.special === 'guard') {
      const spot = guardSpot(s, terrList, p, [...targets].filter(([, k]) => k === 'move').map(([i]) => i));
      return spot >= 0 ? { t: 'place', to: spot } : { t: 'cancelHand' };
    }
    const shot = s.hand.special ? SPECIALS[s.hand.special].shot : undefined;
    if (shot) {
      // A shooter defends at 0: put it away from the border, but with something to hit in range.
      const spots = [...targets].filter(([i, k]) => k === 'move' && !nb(s, i).some((n) => s.tiles[n].land && s.tiles[n].owner !== p));
      const inRange = spots.find(([i]) => [...gridSteps(s, i, shot)].some(([n]) => {
        const t = s.tiles[n];
        return t.land && t.owner >= 0 && t.owner !== p && (t.unit > 0 || t.feature === 'tower' || t.feature === 'castle' || t.feature === 'capital' || t.feature === 'hut');
      }));
      // Rather a border tile than putting it back (which would only be hired again).
      const to = (inRange ?? spots[0])?.[0] ?? [...targets].find(([, k]) => k === 'move')?.[0];
      return to !== undefined ? { t: 'place', to } : { t: 'cancelHand' };
    }
    const best = bestTarget(s, targets, p, terr, prof, s.hand.strength, null);
    if (best?.kind !== 'attack' && !s.hand.special) {
      // Would more strength open up an attack we can pay for? Upgrade one step towards it.
      const money = s.tiles[s.hand.cap].money;
      for (let k = s.hand.strength + 1; k <= prof.maxBuy; k++) {
        const cost = (k - s.hand.strength) * PEASANT_COST;
        const balance = projected(s, terrList, WAGES[k], 1);
        const opens = bestTarget(s, unitTargets(s, terrList, null, k), p, terr, prof)?.kind === 'attack';
        if (opens && money >= cost && money - cost + balance >= 0 && isLegal(s, { t: 'buyUnit', cap: s.hand.cap })) {
          return { t: 'buyUnit', cap: s.hand.cap };
        }
      }
    }
    if (best) return { t: 'place', to: best.to };
    // Nothing useful: park it on an empty border tile.
    const park = [...targets].find(([i, k]) => k === 'move' && nb(s, i).some((n) => s.tiles[n].owner !== p));
    if (park) return { t: 'place', to: park[0] };
    return { t: 'cancelHand' };
  }

  // 1. Use ready units: attack, else chop trees.
  const units = s.tiles
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t.land && t.owner === p && t.unit && !t.acted)
    .sort((a, b) => attackOf(b.t.unit, b.t.special) - attackOf(a.t.unit, a.t.special));
  for (const { i } of units) {
    const terr = new Set(territoryOf(s, i));
    let targets = targetsFrom(s, i);
    if (chance(s, i, 99) >= prof.attackChance) {
      // This unit is "asleep" this turn: at most it chops a tree.
      targets = new Map([...targets].filter(([, k]) => k === 'chop'));
    }
    const best = bestTarget(s, targets, p, terr, prof, i, i);
    if (best) return { t: 'move', from: i, to: best.to };
  }

  // 2. Spend money per territory.
  for (const terr of allTerritories(s, p).sort((a, b) => b.tiles.length - a.tiles.length)) {
    if (terr.cap < 0) continue;
    const money = s.tiles[terr.cap].money;
    const tileSet = new Set(terr.tiles);

    // Cheapest strength that can take some neighbouring enemy tile.
    let need = 5;
    for (const i of terr.tiles) {
      for (const n of nb(s, i)) {
        if (s.tiles[n].land && s.tiles[n].owner !== p && !tileSet.has(n)) need = Math.min(need, defence(s, n) + 1);
      }
    }
    const trees = terr.tiles.some((i) => ['pine', 'palm', 'grave'].includes(s.tiles[i].feature ?? ''));
    const strength = need <= prof.maxBuy ? need : trees ? 1 : 0;
    // Only buy when the new unit has an attack or a tree to clear; otherwise it would be cancelled again.
    const useful = strength > 0
      && [...unitTargets(s, terr.tiles, null, strength).values()].some((k) => k === 'attack' || k === 'chop');
    // Special units come first: they answer situations peasants can't.
    if (prof.specials) {
      // A raider breaks strength-3 defences around something worth taking (a capital, castle, tower or hut).
      const raider = SPECIALS.raider;
      const prize = terr.tiles.some((i) => nb(s, i).some((n) => {
        const t = s.tiles[n];
        return t.land && t.owner !== p && t.owner >= 0 && t.feature !== null && t.feature !== 'grave'
          && t.feature !== 'pine' && t.feature !== 'palm' && defence(s, n) === 3;
      }));
      if (prize && money >= raider.cost && money - raider.cost + projected(s, terr.tiles, raider.wage, 1) >= 0) {
        const a: Action = { t: 'hire', cap: terr.cap, kind: 'raider' };
        if (isLegal(s, a)) return a;
      }
      // Something worth taking sits behind a defence of 4 (fort, or castle on a fort): a catapult can still hit it.
      const catapult = SPECIALS.catapult;
      const fortified = terr.tiles.some((i) => [...gridSteps(s, i, catapult.shot!)].some(([n]) => {
        const t = s.tiles[n];
        return t.land && t.owner !== p && t.owner >= 0 && (t.unit > 0 || t.feature === 'castle' || t.feature === 'tower' || t.feature === 'capital')
          && defence(s, n) === 4;
      }));
      const room = terr.tiles.some((i) => !s.tiles[i].unit && s.tiles[i].feature === null);
      if (fortified && room && money >= catapult.cost && money - catapult.cost + projected(s, terr.tiles, catapult.wage, 0) >= 0) {
        const a: Action = { t: 'hire', cap: terr.cap, kind: 'catapult' };
        if (isLegal(s, a)) return a;
      }
      // The capital or huts can be taken next turn: post a guard next to them.
      const guard = SPECIALS.guard;
      const empty = terr.tiles.filter((i) => !s.tiles[i].unit && s.tiles[i].feature === null);
      if (money >= guard.cost && money - guard.cost + projected(s, terr.tiles, guard.wage, 0) >= 0
        && guardSpot(s, terr.tiles, p, empty) >= 0) {
        const a: Action = { t: 'hire', cap: terr.cap, kind: 'guard' };
        if (isLegal(s, a)) return a;
      }
    }

    if (useful) {
      const cost = strength * PEASANT_COST;
      const balance = projected(s, terr.tiles, WAGES[strength], 1);
      if (money >= cost && money - cost + balance >= 0 && balance >= prof.minBalance) {
        const a: Action = { t: 'buyUnit', cap: terr.cap };
        if (isLegal(s, a)) return a;
      }
    }

    if (!prof.buildings) continue;

    // Can't afford more men but have spare cash: fortify the border.
    if (money >= TOWER_COST + 5 && projected(s, terr.tiles, 2, 0) < 0) {
      const spot = terr.tiles.find((i) => {
        const t = s.tiles[i];
        return !t.unit && t.feature === null && nb(s, i).some((n) => s.tiles[n].land && s.tiles[n].owner !== p)
          && !nb(s, i).some((n) => s.tiles[n].feature === 'tower' || s.tiles[n].feature === 'castle');
      });
      const kind = money >= CASTLE_COST + 10 ? 'castle' : 'tower';
      if (spot !== undefined) return { t: 'build', cap: terr.cap, kind };
    }

    // Invest spare money in a hut on a safe inland tile.
    const hut: Action = { t: 'build', cap: terr.cap, kind: 'hut' };
    const safe = hutSpots(s, terr.cap).some((i) => nb(s, i).every((n) => s.tiles[n].owner === p));
    if (safe && isLegal(s, hut) && money - hutCost(s, terr.cap) >= prof.hutReserve) return hut;
  }

  return { t: 'endTurn' };
}

// ---------------------------------------------------------------- very hard

/** What owned things are worth to the evaluation, beyond their income (Very hard). */
export const W = {
  /** Value of a coin in the bank: below 1, so money that sits idle is worth less than what it buys. */
  money: 0.7,
  /** Money above this (after the horizon) is worth only `rich` per coin. */
  reserve: 100,
  rich: 0.35,
  /** Value of a unit per strength point. */
  unit: 9,
  tower: 7,
  castle: 12,
  /** Turns of net income counted. */
  horizon: 4,
  tile: 2,
  /** Weight of enemy losses: the sum over all enemies and the strongest enemy. */
  enemySum: 0.25,
  enemyMax: 0.3,
  /** Share of what an exposed tile holds that counts as already lost. */
  risk: 0.45,
};
export type Weights = typeof W;
/**
 * Hard plays the same search as Very hard with the weights Very hard had before they were
 * tuned by self-play (which lost about 3 in 10 games to the tuned ones).
 */
export const W_HARD: Weights = { ...W, reserve: 60, rich: 0.15, tower: 3, castle: 6 };
/** The weights of the player the AI is thinking for right now. */
let w: Weights = W;

/**
 * Value of the money a territory will have after `W.horizon` turns. Debt is very bad;
 * past a reserve, more money is worth little, so a rich AI spends on what wins the game.
 */
function bank(x: number): number {
  if (x < 0) return 1.5 * x;
  return w.money * Math.min(x, w.reserve) + w.rich * Math.max(0, x - w.reserve);
}

/**
 * Whole-board score for player p: own economy and army, minus a share of the enemies',
 * minus what enemies could take next turn from tiles that are too weakly defended.
 */
export function evaluate(s: GameState, p: number): number {
  const terrs = allTerritories(s).filter((t) => t.owner >= 0);
  const terrOf = new Int32Array(s.tiles.length).fill(-1);
  terrs.forEach((t, k) => t.tiles.forEach((i) => (terrOf[i] = k)));

  // Strongest attack each enemy territory can make next turn: its best unit, or what it can buy.
  const threat = terrs.map((t) => {
    if (t.owner === p) return 0;
    let m = 0;
    for (const i of t.tiles) if (s.tiles[i].unit) m = Math.max(m, attackOf(s.tiles[i].unit, s.tiles[i].special));
    if (t.cap >= 0) m = Math.max(m, Math.min(4, Math.floor(s.tiles[t.cap].money / PEASANT_COST)));
    return m;
  });

  const econ = s.players.map(() => 0);
  let risk = 0;
  for (const t of terrs) {
    const up = upkeep(s, t.tiles);
    let v: number;
    if (t.cap < 0) {
      v = t.tiles.length - w.horizon * up; // units here starve at the next turn start
    } else {
      const hand = s.hand?.cap === t.cap ? handValue(s.hand) : 0;
      const money = s.tiles[t.cap].money + hand;
      const net = income(s, t.tiles) - up;
      v = bank(money + w.horizon * net) + w.tile * t.tiles.length;
      if (money + net < 0) v -= w.horizon * up + 10; // bankrupt next turn
      for (const i of t.tiles) {
        const x = s.tiles[i];
        v += w.unit * unitWorth(x);
        if (x.feature === 'tower') v += w.tower;
        if (x.feature === 'castle') v += w.castle;
      }
    }
    econ[t.owner] += v;

    if (t.owner !== p) continue;
    for (const i of t.tiles) {
      let thr = 0;
      for (const n of nb(s, i)) if (terrOf[n] >= 0) thr = Math.max(thr, threat[terrOf[n]]);
      if (thr === 0 || defence(s, i) >= thr) continue;
      const x = s.tiles[i];
      let loss = w.horizon + w.tile + w.unit * unitWorth(x);
      if (x.feature === 'capital') loss += 3 + w.money * (x.money + (s.hand?.cap === i ? handValue(s.hand) : 0));
      if (x.feature === 'hut') loss += 12;
      if (x.feature === 'tower') loss += w.tower;
      if (x.feature === 'castle') loss += w.castle;
      risk += loss;
    }
  }
  let sum = 0, max = 0;
  econ.forEach((v, q) => {
    if (q === p || s.players[q].out) return;
    sum += v;
    max = Math.max(max, v);
  });
  return econ[p] - w.enemySum * sum - w.enemyMax * max - w.risk * risk;
}

/** Tiles of territory `terr` that touch land of someone else (the front line). */
function frontier(s: GameState, terr: Set<number>): Set<number> {
  const out = new Set<number>();
  for (const i of terr) if (nb(s, i).some((n) => s.tiles[n].land && !terr.has(n))) out.add(i);
  return out;
}

/** Score of the best place for what is in hand, or -Infinity. Plain moves only to the front line. */
function bestPlace(s: GameState, p: number): { to: number; v: number } {
  let best = { to: -1, v: -Infinity };
  if (!s.hand) return best;
  const front = frontier(s, new Set(territoryOf(s, s.hand.cap)));
  for (const [to, kind] of handTargets(s)) {
    if ((kind === 'move' || (kind === 'build' && s.hand.kind !== 'hut')) && !front.has(to) && !s.tiles[to].terrain) continue;
    const v = evaluate(apply(s, { t: 'place', to }), p);
    if (v > best.v) best = { to, v };
  }
  return best;
}

/** Best value reachable by upgrading the unit in hand 0..n more times and placing it. */
function bestUnitPlan(s: GameState, p: number): { first: Action; v: number } {
  let best = { first: { t: 'cancelHand' } as Action, v: -Infinity };
  let cur = s;
  for (let k = 0; cur.hand && cur.hand.strength <= 4; k++) {
    const place = bestPlace(cur, p);
    if (place.v > best.v) best = { first: k === 0 ? { t: 'place', to: place.to } : { t: 'buyUnit', cap: s.hand!.cap }, v: place.v };
    const next = apply(cur, { t: 'buyUnit', cap: cur.hand.cap });
    if (next === cur) break;
    cur = next;
  }
  return best;
}

/** Tuning of the very hard search (exported for experiments). */
export const CFG = {
  /** How many of the best first actions are played out to the end of the turn (1 = plain greedy). */
  rollout: 3,
  /** Longest turn a play-out simulates. */
  rolloutSteps: 24,
  /** Time after which no further play-out starts (ms), so huge maps stay responsive. */
  budgetMs: 250,
};

/**
 * Greedy search over every action this turn: each candidate (a move, a purchase plus where it
 * goes, a building plus where it goes) is played out on a copy of the board and scored with
 * `evaluate`. Returns all candidates that beat ending the turn, best first.
 */
function candidates(s: GameState): { a: Action; v: number }[] {
  const p = s.current;
  const margin = 0.5;
  const out: { a: Action; v: number }[] = [];
  const base = evaluate(s, p) + margin;
  const consider = (a: Action, v: number) => {
    if (v > base) out.push({ a, v });
  };

  for (const terr of allTerritories(s, p)) {
    const tiles = new Set(terr.tiles);
    const front = frontier(s, tiles);
    // Units on the board.
    for (const i of terr.tiles) {
      for (const [to, kind] of targetsFrom(s, i)) {
        if (kind === 'move' && !front.has(to) && !s.tiles[to].terrain) continue;
        consider({ t: 'move', from: i, to }, evaluate(apply(s, { t: 'move', from: i, to }), p));
      }
      // Upgrades, valued by the best thing the upgraded unit can then do.
      const x = s.tiles[i];
      if (!x.unit || x.acted) continue;
      for (const kind of UPGRADES[x.special ?? (x.unit === 1 ? 'peasant' : 'raider')]) {
        if (kind === 'guard') continue;
        const up = apply(s, { t: 'upgrade', at: i, kind });
        if (up === s) continue;
        let v = evaluate(up, p);
        for (const [to] of targetsFrom(up, i)) v = Math.max(v, evaluate(apply(up, { t: 'move', from: i, to }), p));
        consider({ t: 'upgrade', at: i, kind }, v);
      }
    }
    if (terr.cap < 0) continue;
    // Buy a unit (and maybe upgrade it) and place it.
    const bought = apply(s, { t: 'buyUnit', cap: terr.cap });
    if (bought !== s) consider({ t: 'buyUnit', cap: terr.cap }, bestUnitPlan(bought, p).v);
    // Special units.
    for (const kind of SPECIAL_ORDER) {
      // The search overrates guards (its risk term loves defence): in self-play it wins
      // more often without them (57% to 43% over 220 games), so it leaves them out.
      if (kind === 'guard') continue;
      const hired = apply(s, { t: 'hire', cap: terr.cap, kind });
      if (hired !== s) consider({ t: 'hire', cap: terr.cap, kind }, bestPlace(hired, p).v);
    }
    // Buildings.
    for (const kind of ['hut', 'tower', 'castle'] as const) {
      const built = apply(s, { t: 'build', cap: terr.cap, kind });
      if (built !== s) consider({ t: 'build', cap: terr.cap, kind }, bestPlace(built, p).v);
    }
  }
  return out.sort((x, y) => y.v - x.v);
}

/** With something in hand: where to put it (or put it back). */
function handAction(s: GameState): Action {
  const p = s.current;
  // Compare with putting the hand back, so holding something is never a goal in itself.
  const base = evaluate(apply(s, { t: 'cancelHand' }), p);
  if (s.hand!.kind === 'unit' && !s.hand!.special) {
    const plan = bestUnitPlan(s, p);
    return plan.v > base - 4 ? plan.first : { t: 'cancelHand' };
  }
  const place = bestPlace(s, p);
  return place.to >= 0 && place.v > base - 4 ? { t: 'place', to: place.to } : { t: 'cancelHand' };
}

/** One greedy step: the best action, or endTurn. */
function greedyAction(s: GameState): Action {
  if (s.hand) return handAction(s);
  return candidates(s)[0]?.a ?? { t: 'endTurn' };
}

/** Plays the rest of the turn greedily from s; returns the actions and the final state. */
function playOut(s: GameState, first: Action): { actions: Action[]; states: GameState[]; end: GameState } {
  const p = s.current;
  const actions: Action[] = [first];
  const states: GameState[] = [];
  let cur = apply(s, first);
  for (let k = 0; k < CFG.rolloutSteps && cur.current === p && cur.winner === null; k++) {
    const a = greedyAction(cur);
    if (a.t === 'endTurn') break;
    const next = apply(cur, a);
    if (next === cur) break;
    states.push(cur);
    actions.push(a);
    cur = next;
  }
  states.push(cur);
  return { actions, states, end: cur };
}

/** The plan found at the start of a turn, followed while the board matches what it expects. */
let plan: { actions: Action[]; states: GameState[]; k: number } | null = null;

/** Cheap fingerprint of a board, to check that a plan still applies. */
const fingerprint = (s: GameState) =>
  `${s.current}|${s.turn}|${s.hand ? `${s.hand.cap}:${s.hand.kind}:${s.hand.strength}:${s.hand.special ?? ''}` : ''}|` +
  s.tiles.map((t) => (t.land ? `${t.owner},${t.unit},${t.special ?? ''},${t.acted ? 1 : 0},${t.feature ?? ''},${t.money}` : '')).join(';');

/**
 * Very hard AI. At each step it takes the few best actions of the greedy search, plays the
 * rest of the turn out greedily after each, and starts with the one whose turn ends best.
 * The winning play-out is then followed step by step as long as the board is as expected.
 */
function veryHardAction(s: GameState): Action {
  if (plan && plan.k < plan.actions.length && fingerprint(plan.states[plan.k - 1]) === fingerprint(s)) {
    return plan.actions[plan.k++];
  }
  plan = null;
  if (s.hand) return handAction(s);
  const top = candidates(s);
  if (!top.length) return { t: 'endTurn' };
  if (CFG.rollout <= 1) return top[0].a;
  const p = s.current;
  let best: { out: ReturnType<typeof playOut>; v: number } | null = null;
  const t0 = Date.now();
  for (const c of top.slice(0, CFG.rollout)) {
    if (best && Date.now() - t0 > CFG.budgetMs) break;
    const out = playOut(s, c.a);
    const v = evaluate(out.end, p);
    if (!best || v > best.v) best = { out, v };
  }
  plan = { actions: best!.out.actions, states: best!.out.states, k: 1 };
  return best!.out.actions[0];
}
