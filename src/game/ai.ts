import {
  allTerritories, apply, defence, handTargets, hutCost, hutSpots, income, isLegal, nb, targetsFrom, territoryOf, unitTargets, upkeep,
} from './rules';
import { Action, AiLevel, CASTLE_COST, GameState, PEASANT_COST, TargetKind, TOWER_COST, WAGES } from './types';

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
}

const PROFILES: Record<AiLevel, Profile> = {
  easy: { attackChance: 0.55, randomTarget: true, maxBuy: 1, buildings: false, hutReserve: 0, minBalance: -2, lookahead: false },
  normal: { attackChance: 1, randomTarget: false, maxBuy: 3, buildings: true, hutReserve: PEASANT_COST, minBalance: -2, lookahead: false },
  hard: { attackChance: 1, randomTarget: false, maxBuy: 3, buildings: true, hutReserve: 0, minBalance: -2, lookahead: true },
};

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
    } else if (kind === 'chop') score = 5;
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
  const prof = PROFILES[s.players[p].ai ?? 'normal'];

  // Place whatever is in hand first.
  if (s.hand) {
    const targets = handTargets(s);
    if (s.hand.kind !== 'unit') {
      const enemyNear = (i: number) => nb(s, i).some((n) => s.tiles[n].land && s.tiles[n].owner !== p);
      // Towers and castles go to the front line, huts as far from it as possible.
      const spots = [...targets.keys()].filter((i) => enemyNear(i) === (s.hand!.kind !== 'hut'));
      const to = spots[0] ?? [...targets.keys()][0];
      return to !== undefined ? { t: 'place', to } : { t: 'cancelHand' };
    }
    const terrList = territoryOf(s, s.hand.cap);
    const terr = new Set(terrList);
    const best = bestTarget(s, targets, p, terr, prof, s.hand.strength, null);
    if (best?.kind !== 'attack') {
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
    .sort((a, b) => b.t.unit - a.t.unit);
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
