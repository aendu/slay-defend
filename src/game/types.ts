export type Feature = 'capital' | 'tower' | 'castle' | 'hut' | 'pine' | 'palm' | 'grave' | null;

export interface Tile {
  land: boolean;
  /** Player index, -1 for water. */
  owner: number;
  /** Unit strength 0 (none) .. 4 (knight). */
  unit: number;
  /** Unit has used its action (attack / chop) this turn. */
  acted: boolean;
  feature: Feature;
  /** Money stored in this capital (only meaningful when feature === 'capital'). */
  money: number;
}

export type AiLevel = 'easy' | 'normal' | 'hard' | 'veryhard';

export interface Player {
  name: string;
  color: string;
  human: boolean;
  out: boolean;
  /** Strength of the computer player (ignored for humans). Missing = normal. */
  ai?: AiLevel;
  /** Seat / tribe index the name and colour come from. */
  tribe?: number;
}

export type Building = 'hut' | 'tower' | 'castle';

/** A bought unit or building that has not been placed yet. */
export interface Hand {
  cap: number;
  kind: 'unit' | Building;
  strength: number;
  /** What was paid for a building (refunded if cancelled). */
  cost?: number;
}

export interface GameState {
  w: number;
  h: number;
  tiles: Tile[];
  players: Player[];
  current: number;
  turn: number;
  hand: Hand | null;
  winner: number | null;
  seed: number;
  /** Save format version; 2 = towers and castles. */
  v?: number;
}

export type Action =
  | { t: 'move'; from: number; to: number }
  | { t: 'buyUnit'; cap: number }
  | { t: 'build'; cap: number; kind: Building }
  | { t: 'place'; to: number }
  | { t: 'cancelHand' }
  | { t: 'endTurn' };

export type TargetKind = 'move' | 'merge' | 'chop' | 'attack' | 'build';

export const PEASANT_COST = 10;
export const TOWER_COST = 15;
export const CASTLE_COST = 32;
/** Coins a territory gets when one of its units clears a tree. */
export const TREE_BONUS = 3;
/** Extra income per hut per round. */
export const HUT_INCOME = 4;
/** First hut in a territory costs this; each hut already in it adds HUT_COST_STEP. */
export const HUT_BASE_COST = 12;
export const HUT_COST_STEP = 2;
export const WAGES = [0, 2, 6, 18, 54];
export const UNIT_NAMES = ['', 'Peasant', 'Militia', 'Swordsman', 'Knight'];
export const MAX_STRENGTH = 4;
/** How many tiles a unit may move per turn (an attack counts as the last step). */
export const MOVE_RANGE = 4;
export const TOWER_DEFENCE = 2;
export const CASTLE_DEFENCE = 3;
export const CAPITAL_DEFENCE = 1;
