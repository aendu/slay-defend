import { DEFAULT_OPTIONS, GameOptions, MAP_SIZES, MAX_REGIONS, MAX_REGIONS_ANY, OrRandom, PLAYER_COLORS, PLAYER_NAMES, TILE_AMOUNTS, Tribe } from '../game/mapgen';

export interface Settings {
  /** Draw a per-tribe pattern on tiles (helps colour-blind players). */
  patterns: boolean;
  tribes: Tribe[];
  /** Options for the next new game. */
  game: GameOptions;
  /** How fast AI players move: 0 slow, 1 normal, 2 fast, 3 lightspeed. */
  aiSpeed: number;
}

const KEY = 'psd-settings-v1';

export const defaultTribes = (): Tribe[] => PLAYER_NAMES.map((name, i) => ({ name, color: PLAYER_COLORS[i] }));
const defaults = (): Settings => ({ patterns: false, tribes: defaultTribes(), game: { ...DEFAULT_OPTIONS }, aiSpeed: 2 });

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Settings> | null;
    if (!raw) return defaults();
    const d = defaults();
    return {
      patterns: raw.patterns ?? d.patterns,
      tribes: d.tribes.map((t, i) => ({
        name: raw.tribes?.[i]?.name?.trim() || t.name,
        color: /^#[0-9a-f]{6}$/i.test(raw.tribes?.[i]?.color ?? '') ? raw.tribes![i].color : t.color,
      })),
      game: cleanOptions(raw.game),
      aiSpeed: Math.round(clamp(raw.aiSpeed, 0, 3, d.aiSpeed)),
    };
  } catch {
    return defaults();
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

const orRandom = (v: unknown, num: (v: unknown) => number): OrRandom => (v === 'random' ? 'random' : num(v));

const clamp = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;

/** Stored game options, with anything missing or out of range set to its default. */
function cleanOptions(raw?: Partial<GameOptions>): GameOptions {
  const d = DEFAULT_OPTIONS;
  const size = raw?.size === 'random' || (raw?.size && raw.size in MAP_SIZES) ? raw.size : d.size;
  const maxRegions = size === 'random' ? MAX_REGIONS_ANY : MAX_REGIONS[size];
  return {
    size,
    trees: orRandom(raw?.trees, (v) => clamp(v, 0, 0.8, 0.15)),
    startMoney: orRandom(raw?.startMoney, (v) => clamp(v, 0, 30, 10)),
    regions: orRandom(raw?.regions, (v) => Math.round(clamp(v, 0, maxRegions, 3))),
    neutral: orRandom(raw?.neutral, (v) => clamp(v, 0, 0.75, 0.2)),
    rules: raw?.rules === 'multi' ? 'multi' : 'classic',
    // Before 1.3 this was a switch: on = "some"; off was the default, so it becomes today's default.
    specialTiles: (raw?.specialTiles as unknown) === true ? 2 : (raw?.specialTiles as unknown) === false ? d.specialTiles
      : orRandom(raw?.specialTiles, (v) => Math.round(clamp(v, 0, TILE_AMOUNTS.length - 1, 2))),
  };
}
