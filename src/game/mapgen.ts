import { neighbors } from './hex';
import { isCoastal, normalizeCapitals, startTurn } from './rules';
import { AiLevel, GameState, Player, Ruleset, Tile } from './types';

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
  /** Starting regions per player; 0 = tiles scattered at random (classic); or 'random'. */
  regions: OrRandom;
  /** Share of land nobody owns at the start, 0..0.75, or 'random'. */
  neutral: OrRandom;
  /** Rule set: classic, or multi unit (special units). */
  rules: Ruleset;
}

/** New players start with every map option random and the classic rules. */
export const DEFAULT_OPTIONS: GameOptions = {
  size: 'random', trees: 'random', startMoney: 'random', regions: 'random', neutral: 'random', rules: 'classic',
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
    regions: pick(o.regions, 0, MAX_REGIONS[size], true),
    neutral: pick(o.neutral, 0, 0.75, false),
  };
  const [w, h] = MAP_SIZES[opt.size];
  const tiles: Tile[] = Array.from({ length: w * h }, () => ({
    land: false, owner: -1, unit: 0, acted: false, feature: null, money: 0,
  }));

  // Grow one blobby island from the centre, keeping a water rim.
  const inside = (i: number) => {
    const c = i % w, r = Math.floor(i / w);
    return c > 0 && r > 0 && c < w - 1 && r < h - 1;
  };
  const target = Math.floor((w - 2) * (h - 2) * 0.68);
  const land = [Math.floor(h / 2) * w + Math.floor(w / 2)];
  tiles[land[0]].land = true;
  while (land.length < target) {
    const from = land[Math.floor(rand() * land.length)];
    const ns = neighbors(from, w, h).filter((n) => inside(n) && !tiles[n].land);
    if (!ns.length) continue;
    const n = ns[Math.floor(rand() * ns.length)];
    tiles[n].land = true;
    land.push(n);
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
  const owned = Math.round(land.length * (1 - neutral));
  const n = seats.length;

  if (opt.regions <= 0) {
    // Classic: owned tiles scattered at random, dealt out evenly.
    shuffled(land).slice(0, owned).forEach((i, k) => (tiles[i].owner = k % n));
  } else {
    // Each player gets `regions` compact blobs, grown one tile per round so they stay even.
    const count = n * opt.regions;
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

  normalizeCapitals(s);
  for (const i of land) {
    if (tiles[i].feature === 'capital') tiles[i].money = opt.startMoney;
  }
  startTurn(s);
  return s;
}
