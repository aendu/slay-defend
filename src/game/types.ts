export type Feature = 'capital' | 'tower' | 'castle' | 'hut' | 'pine' | 'palm' | 'grave' | null;

export interface Tile {
  land: boolean;
  /** Player index, -1 for water. */
  owner: number;
  /** Unit strength 0 (none) .. 4 (knight). */
  unit: number;
  /** Special unit type; absent for the normal units (peasant .. knight). `unit` then holds its defence. */
  special?: Special;
  /** Unit has used its action (attack / chop) this turn. */
  acted: boolean;
  feature: Feature;
  /** Special ground (only with the special tiles option): fort, field or gold mine. */
  terrain?: Terrain;
  /** Money stored in this capital (only meaningful when feature === 'capital'). */
  money: number;
}

export type AiLevel = 'easy' | 'normal' | 'hard' | 'veryhard';

/**
 * Rule set of a game. 'classic': the four normal units, all moving MOVE_RANGE tiles, and trees
 * always spread. 'multi': adds the special units, peasants and militia move only 3 tiles, and
 * trees spread with TREE_GROW_CHANCE.
 */
export type Ruleset = 'classic' | 'multi';
export const RULESET_NAMES: Record<Ruleset, string> = { classic: 'Classic', multi: 'Multi unit' };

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

/** Special ground a tile can have (game option "Special tiles"). */
export type Terrain = 'fort' | 'field' | 'mine';
export const TERRAIN_NAMES: Record<Terrain, string> = { fort: 'Fort', field: 'Field', mine: 'Gold mine' };
/** A unit or building on a fort defends this much more. */
export const FORT_BONUS = 1;
/** A field earns this much more; with a hut on it, FIELD_HUT_INCOME more on top. */
export const FIELD_INCOME = 1;
export const FIELD_HUT_INCOME = 2;
/** A gold mine earns this much while a unit stands on it. */
export const MINE_INCOME = 5;

/** Units that are bought as they are and never merge. */
export type Special = 'scout' | 'raider' | 'guard' | 'archer' | 'catapult';

export interface SpecialStats {
  name: string;
  cost: number;
  wage: number;
  /** Strength it attacks with; 0 = can't attack. */
  attack: number;
  defence: number;
  /** Tiles it may move per turn. */
  range: number;
  /** Ranged units: how far (in tiles, over anything) they shoot. They never capture tiles. */
  shot?: number;
}

export const SPECIAL_ORDER: Special[] = ['scout', 'raider', 'guard', 'archer', 'catapult'];
export const SPECIALS: Record<Special, SpecialStats> = {
  scout: { name: 'Scout', cost: 15, wage: 3, attack: 1, defence: 1, range: 8 },
  raider: { name: 'Raider', cost: 40, wage: 20, attack: 4, defence: 1, range: 8 },
  guard: { name: 'Guard', cost: 24, wage: 4, attack: 0, defence: 3, range: 2 },
  archer: { name: 'Archer', cost: 20, wage: 6, attack: 2, defence: 0, range: 3, shot: 2 },
  catapult: { name: 'Catapult', cost: 45, wage: 16, attack: 5, defence: 0, range: 2, shot: 3 },
};

/** What a unit on the board can be upgraded to: a peasant to an entry special unit, and so on. */
export const UPGRADES: Record<'peasant' | Special, Special[]> = {
  peasant: ['scout', 'guard', 'archer'],
  scout: ['raider'],
  archer: ['catapult'],
  raider: [], guard: [], catapult: [],
};
/** An upgrade costs this much more, in total, than buying the unit directly. */
export const UPGRADE_MARKUP = 1.2;

/** A bought unit or building that has not been placed yet. */
export interface Hand {
  cap: number;
  kind: 'unit' | Building;
  strength: number;
  /** Set when the hand holds a special unit. */
  special?: Special;
  /** What was paid for a building or special unit (refunded if cancelled). */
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
  /** Rule set; missing = classic (games saved before rule sets existed). */
  rules?: Ruleset;
  /** Save format version; 2 = towers and castles. */
  v?: number;
}

export type Action =
  | { t: 'move'; from: number; to: number }
  /** Without strength: buy a peasant, or upgrade the held unit one level. With strength: buy that unit outright. */
  | { t: 'buyUnit'; cap: number; strength?: number }
  | { t: 'build'; cap: number; kind: Building }
  | { t: 'hire'; cap: number; kind: Special }
  /** Turn the unit on tile `at` (a peasant, scout or archer) into a special unit, paid by its capital. */
  | { t: 'upgrade'; at: number; kind: Special }
  | { t: 'place'; to: number }
  | { t: 'cancelHand' }
  | { t: 'endTurn' };

export type TargetKind = 'move' | 'merge' | 'chop' | 'attack' | 'shoot' | 'build';

export const PEASANT_COST = 10;
export const TOWER_COST = 15;
export const CASTLE_COST = 32;
/** Coins a territory gets when one of its units clears a tree. */
export const TREE_BONUS = 3;
/** Chance that a tile where a tree could spread really gets one this turn. */
export const TREE_GROW_CHANCE = 0.75;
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
/** Move range by strength under the multi-unit rules: peasants and militia are slower. */
export const UNIT_RANGE = [0, 3, 3, MOVE_RANGE, MOVE_RANGE];
export const TOWER_DEFENCE = 2;
export const CASTLE_DEFENCE = 3;
export const CAPITAL_DEFENCE = 1;
