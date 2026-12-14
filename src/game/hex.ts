// Pointy-top hexes in "odd-r" offset layout: odd rows are shifted right by half a hex.
// Direction order: E, NE, NW, W, SW, SE.
const EVEN: [number, number][] = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const ODD: [number, number][] = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];

interface Tables { dir: number[][]; near: number[][] }
const cache = new Map<string, Tables>();
let last: { w: number; h: number; t: Tables } | null = null;

/** Neighbours of every tile, per direction (-1 outside the grid) and in-grid only; cached per size. */
function tables(w: number, h: number): Tables {
  if (last && last.w === w && last.h === h) return last.t;
  const key = `${w}x${h}`;
  let t = cache.get(key);
  if (!t) {
    const dir: number[][] = [];
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const dirs = r & 1 ? ODD : EVEN;
        dir.push(dirs.map(([dc, dr]) => {
          const nc = c + dc, nr = r + dr;
          return nc < 0 || nr < 0 || nc >= w || nr >= h ? -1 : nr * w + nc;
        }));
      }
    }
    t = { dir, near: dir.map((ns) => ns.filter((n) => n >= 0)) };
    cache.set(key, t);
  }
  last = { w, h, t };
  return t;
}

/** The 6 neighbours in direction order, -1 for outside the grid. */
export function neighborsDir(i: number, w: number, h: number): number[] {
  return tables(w, h).dir[i];
}

/** In-grid neighbours only. The array is shared: don't change it. */
export function neighbors(i: number, w: number, h: number): readonly number[] {
  return tables(w, h).near[i];
}

export const SQRT3 = Math.sqrt(3);

/** Centre of tile i in board units for hex "radius" s. */
export function hexCenter(i: number, w: number, s: number): [number, number] {
  const c = i % w, r = Math.floor(i / w);
  return [s * SQRT3 * (c + 0.5 + 0.5 * (r & 1)), s * (1 + 1.5 * r)];
}

/** Corner k (0..5) offset; k=0 is upper-right, going clockwise. */
export function corner(k: number, s: number): [number, number] {
  const a = (Math.PI / 180) * (60 * k - 30);
  return [s * Math.cos(a), s * Math.sin(a)];
}

/** Corners bounding the edge towards direction d (E, NE, NW, W, SW, SE). */
export const EDGE_CORNERS: [number, number][] = [[0, 1], [5, 0], [4, 5], [3, 4], [2, 3], [1, 2]];

export function boardSize(w: number, h: number, s: number): [number, number] {
  return [s * SQRT3 * (w + 0.5), s * (1.5 * (h - 1) + 2)];
}
