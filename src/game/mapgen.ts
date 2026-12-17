import { neighbors } from './hex';
import { isCoastal, normalizeCapitals, startTurn } from './rules';
import { AiLevel, GameState, Player, Ruleset, Terrain, Tile } from './types';

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type MapSize = 'small' | 'medium' | 'large' | 'huge';
export const MAP_SIZES: Record<MapSize, [number, number]> = {
  small: [10, 14],
  medium: [13, 18],
  large: [16, 23],
  huge: [20, 28],
};

/** Most starting regions per player that still leaves regions of a few tiles. */
export const MAX_REGIONS: Record<MapSize, number> = { small: 4, medium: 6, large: 8, huge: 10 };

/** A slider value, or 'random' to roll it when the game starts. */
export type OrRandom = number | 'random';

export interface GameOptions {
  /** Map size, or 'random'. */
  size: MapSize | 'random';
  /** Share of land that starts with a tree, 0..0.8, or 'random'. */
  trees: OrRandom;
  /** Coins in each starting capital, 0..30, or 'random'. */
  startMoney: OrRandom;
  /** Starting regions per player, at least 1; or 'random'. */
  regions: OrRandom;
  /** Share of land nobody owns at the start, 0..0.75, or 'random'. */
  neutral: OrRandom;
  /** Rule set: classic, or multi unit (special units). */
  rules: Ruleset;
  /** Scatter forts, fields and gold mines over the island. */
  /** Amount of special tiles: 0 none, 1 few, 2 some, 3 a lot (see TILE_AMOUNTS). */
  specialTiles: OrRandom;
}

/** Share of the land that gets each kind of special ground (at least one of each). */
/** Share of the land each special tile takes at the amount "some". */
export const TERRAIN_SHARE: Record<Terrain, number> = { fort: 0.04, field: 0.07, mine: 0.025 };
/** Names of the special-tile amounts and how many tiles each places, relative to "some". */
export const TILE_AMOUNTS = [
  { name: 'None', factor: 0 },
  { name: 'Few', factor: 0.5 },
  { name: 'Some', factor: 1 },
  { name: 'A lot', factor: 2 },
];

/** New players start with every map option random and the classic rules. */
export const DEFAULT_OPTIONS: GameOptions = {
  size: 'random', trees: 'random', startMoney: 'random', regions: 'random', neutral: 'random', rules: 'classic', specialTiles: 'random',
};
/** Most starting regions on any map size (the regions slider's range when the size is random). */
export const MAX_REGIONS_ANY = Math.max(...Object.values(MAX_REGIONS));

export const PLAYER_COLORS = ['#f0a030', '#5bb8ea', '#3fae84', '#ece36a', '#b38ad8', '#e0524a'];
export const PLAYER_NAMES = ['Amber', 'Sky', 'Moss', 'Lemon', 'Plum', 'Rust'];

export interface Seat { human: boolean; tribe?: number; ai?: AiLevel }
export interface Tribe { name: string; color: string }

export function newGame(seats: Seat[], options: Partial<GameOptions>, seed: number, tribes?: Tribe[]): GameState {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const rand = rng(seed);
  // Roll every option set to 'random'.
  const pick = (v: OrRandom, lo: number, hi: number, whole: boolean) => {
    const x = v === 'random' ? lo + rand() * (hi - lo + (whole ? 1 : 0)) : v;
    return Math.min(hi, Math.max(lo, whole ? Math.floor(x) : x));
  };
  const sizes = Object.keys(MAP_SIZES) as MapSize[];
  const size = o.size === 'random' ? sizes[Math.floor(rand() * sizes.length)] : o.size;
  const opt = {
    size,
    trees: pick(o.trees, 0, 0.8, false),
    startMoney: pick(o.startMoney, 0, 30, true),
    regions: pick(o.regions, 1, MAX_REGIONS[size], true),
    neutral: pick(o.neutral, 0, 0.75, false),
  };
  const [w, h] = MAP_SIZES[opt.size];
  const tiles: Tile[] = Array.from({ length: w * h }, () => ({
    land: false, owner: -1, unit: 0, acted: false, feature: null, money: 0,
  }));

  // Grow one island from the centre, keeping a water rim; then break it up with bays and
  // lakes, keep the largest connected piece (every tile must be reachable) and trim it back
  // to the target size along its coast, which makes the coastline more ragged still.
  const inside = (i: number) => {
    const c = i % w, r = Math.floor(i / w);
    return c > 0 && r > 0 && c < w - 1 && r < h - 1;
  };
  const insideCount = (w - 2) * (h - 2);
  const target = Math.floor(insideCount * 0.68);
  const pickOf = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const nbs = (i: number) => neighbors(i, w, h);
  const isWater = (i: number) => !tiles[i].land;

  const start = Math.floor(h / 2) * w + Math.floor(w / 2);
  tiles[start].land = true;
  const grown = [start];
  const overshoot = Math.min(Math.floor(insideCount * 0.9), Math.round(target * 1.3));
  while (grown.length < overshoot) {
    const ns = nbs(pickOf(grown)).filter((n) => inside(n) && isWater(n));
    if (!ns.length) continue;
    const n = pickOf(ns);
    tiles[n].land = true;
    grown.push(n);
  }

  // Water blobs: bays start on the coast and eat inland, lakes start inland.
  const carve = (from: number, size: number) => {
    const blob = [from];
    tiles[from].land = false;
    for (let tries = 0; blob.length < size && tries < size * 6; tries++) {
      const ns = nbs(pickOf(blob)).filter((n) => tiles[n].land);
      if (!ns.length) continue;
      const n = pickOf(ns);
      tiles[n].land = false;
      blob.push(n);
    }
  };
  const landNow = () => tiles.map((_, i) => i).filter((i) => tiles[i].land);
  const coastal = (i: number) => nbs(i).some(isWater);
  const bays = Math.max(2, Math.round(target / 22));
  for (let k = 0; k < bays; k++) {
    const coast = landNow().filter(coastal);
    if (coast.length) carve(pickOf(coast), 2 + Math.floor(rand() * 6));
  }
  const lakes = Math.max(1, Math.round(target / 40));
  for (let k = 0; k < lakes; k++) {
    const inland = landNow().filter((i) => !coastal(i));
    if (inland.length) carve(pickOf(inland), 1 + Math.floor(rand() * 4));
  }

  // Keep only the largest connected piece of land.
  const seen = new Set<number>();
  let best: number[] = [];
  for (const i of landNow()) {
    if (seen.has(i)) continue;
    const part = [i];
    seen.add(i);
    for (let k = 0; k < part.length; k++) {
      for (const n of nbs(part[k])) if (tiles[n].land && !seen.has(n)) { seen.add(n); part.push(n); }
    }
    if (part.length > best.length) best = part;
  }
  const keep = new Set(best);
  for (const i of landNow()) if (!keep.has(i)) tiles[i].land = false;

  // Trim back to the target size, taking coast tiles that don't split the island.
  const stillConnected = (without: number) => {
    const ns = nbs(without).filter((n) => tiles[n].land);
    if (ns.length <= 1) return true;
    tiles[without].land = false;
    const reach = new Set([ns[0]]);
    const queue = [ns[0]];
    for (let k = 0; k < queue.length; k++) {
      for (const n of nbs(queue[k])) if (tiles[n].land && !reach.has(n)) { reach.add(n); queue.push(n); }
    }
    tiles[without].land = true;
    return ns.every((n) => reach.has(n));
  };
  let land = landNow();
  for (let guard = 0; land.length > target && guard < insideCount * 4; guard++) {
    const i = pickOf(land.filter(coastal));
    if (i !== undefined && stillConnected(i)) {
      tiles[i].land = false;
      land = landNow();
    }
  }

  const shuffled = (xs: number[]) => {
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  // How much land is owned at the start; the rest stays unclaimed (owner -1).
  const neutral = opt.neutral;
  const n = seats.length;
  // Every tribe needs some land to play with: at least 4 tiles each, whatever the unclaimed share.
  const owned = Math.min(land.length, Math.max(n * 4, Math.round(land.length * (1 - neutral))));
  // And every region at least 3 tiles (a capital and room to buy), so fewer regions when land is short.
  const regions = Math.max(1, Math.min(opt.regions, Math.floor(owned / (n * 3))));

  {
    // Each player gets `regions` compact blobs, grown one tile per round so they stay even.
    const count = n * regions;
    const size = Math.max(2, Math.floor(owned / count));
    const region = new Map<number, number>(); // tile -> region id
    const sameOwnerElsewhere = (i: number, r: number) =>
      neighbors(i, w, h).some((x) => region.has(x) && region.get(x) !== r && region.get(x)! % n === r % n);
    const free = (i: number) => tiles[i].land && !region.has(i);
    const members: number[][] = [];
    for (let r = 0; r < count; r++) {
      // Seed away from every other region where possible.
      const seed = shuffled(land).find((i) => free(i) && !neighbors(i, w, h).some((x) => region.has(x)))
        ?? shuffled(land).find((i) => free(i) && !sameOwnerElsewhere(i, r));
      if (seed === undefined) break;
      region.set(seed, r);
      members.push([seed]);
    }
    // Grow evenly up to `size`; then keep growing (still evenly) if boxed-in regions left the owned share short.
    let claimed = members.length;
    for (let grown = true, cap = size; grown || (claimed < owned && cap < owned);) {
      if (!grown) cap++;
      grown = false;
      members.forEach((tilesOf, r) => {
        if (tilesOf.length >= cap || claimed >= owned) return;
        const options = tilesOf.flatMap((t) => neighbors(t, w, h)).filter((x) => free(x) && !sameOwnerElsewhere(x, r));
        if (!options.length) return;
        const pick = options[Math.floor(rand() * options.length)];
        region.set(pick, r);
        tilesOf.push(pick);
        claimed++;
        grown = true;
      });
    }
    for (const [i, r] of region) tiles[i].owner = r % n;
  }
  // A region boxed in by its neighbours can stay a single tile: no capital, no use. Such
  // lone tiles become unclaimed land (unless that is all the tribe has).
  for (const i of land) {
    const p = tiles[i].owner;
    if (p < 0 || neighbors(i, w, h).some((x) => tiles[x].owner === p)) continue;
    if (land.some((x) => x !== i && tiles[x].owner === p)) tiles[i].owner = -1;
  }

  const players: Player[] = seats.map((st, p) => {
    const tribe = st.tribe ?? p;
    return {
      name: tribes?.[tribe]?.name ?? PLAYER_NAMES[tribe],
      color: tribes?.[tribe]?.color ?? PLAYER_COLORS[tribe],
      human: st.human, out: false, tribe, ...(st.human ? {} : { ai: st.ai ?? 'normal' }),
    };
  });
  const s: GameState = { w, h, tiles, players, current: 0, turn: 1, hand: null, winner: null, seed, rules: o.rules, v: 2 };

  // Trees.
  const trees = opt.trees;
  for (const i of land) {
    if (rand() < trees) tiles[i].feature = isCoastal(s, i) ? 'palm' : 'pine';
  }

  // Special ground. Fields and mines start clear of trees so they can be used right away.
  // The random amount comes from its own generator, so it doesn't change the island.
  const amount = o.specialTiles === 'random'
    ? Math.floor(rng(seed ^ 0x51ec7a1)() * TILE_AMOUNTS.length)
    : Math.min(TILE_AMOUNTS.length - 1, Math.max(0, Math.round(+o.specialTiles)));
  const factor = TILE_AMOUNTS[amount].factor;
  if (factor > 0) {
    const spots = shuffled(land);
    let k = 0;
    for (const kind of Object.keys(TERRAIN_SHARE) as Terrain[]) {
      const count = Math.max(1, Math.round(land.length * TERRAIN_SHARE[kind] * factor));
      for (let c = 0; c < count && k < spots.length; c++, k++) {
        const t = tiles[spots[k]];
        t.terrain = kind;
        if (kind !== 'fort' && (t.feature === 'pine' || t.feature === 'palm')) t.feature = null;
      }
    }
  }

  normalizeCapitals(s);
  for (const i of land) {
    if (tiles[i].feature === 'capital') tiles[i].money = opt.startMoney;
  }
  startTurn(s);
  return s;
}
