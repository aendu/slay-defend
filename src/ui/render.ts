import { boardSize, corner, EDGE_CORNERS, hexCenter, neighborsDir } from '../game/hex';
import { GameState, Special, TargetKind, Terrain } from '../game/types';

export const S = 20; // hex radius in board units
/** Fill of land nobody owns yet. */
const UNCLAIMED = '#d6d0bd';

export interface View {
  selectedUnit: number | null;
  territory: Set<number>;
  targets: Map<number, TargetKind>;
  patterns: boolean;
}

const f = (n: number) => n.toFixed(1);

const HEX_PATH = (() => {
  const pts = [0, 1, 2, 3, 4, 5].map((k) => corner(k, S - 0.4));
  return 'M' + pts.map(([x, y]) => `${f(x)},${f(y)}`).join('L') + 'Z';
})();

/** Per-player pattern overlay so colour is never the only cue. */
function patternDefs(colors: string[], on: boolean): string {
  const marks = [
    '',
    '<circle cx="4" cy="4" r="1.1" fill="#000" opacity=".18"/>',
    '<path d="M0,8 L8,0" stroke="#000" stroke-width="1.1" opacity=".16"/>',
    '<path d="M0,4 H8" stroke="#000" stroke-width="1.1" opacity=".16"/>',
    '<path d="M0,0 L8,8 M8,0 L0,8" stroke="#000" stroke-width=".8" opacity=".15"/>',
    '<path d="M4,1.5 L6.5,6 H1.5Z" fill="#000" opacity=".14"/>',
  ];
  return colors.map((c, p) =>
    `<pattern id="pl${p}" width="8" height="8" patternUnits="userSpaceOnUse">` +
    `<rect width="8" height="8" fill="${c}"/>${on ? marks[p] ?? '' : ''}</pattern>`).join('');
}

// --- Units: small villagers drawn like the huts and castles ---
const INK = '#1b2631';
const UNIT_SKIN = '#f1c79b';
/** Coat colour per strength: peasant, militia, swordsman, knight. */
const UNIT_COAT = ['', '#fff8e6', '#c9a86a', '#8fb0c8', '#c9d1d6'];
const UNIT_ST = `stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"`;
const stroke = (d: string, c: string, w: number) =>
  `<path d="${d}" stroke="${c}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
/** A coloured stroke with a dark outline around it. */
const outlined = (d: string, c: string, w: number, ow = 1.4) => stroke(d, INK, w + ow * 2) + stroke(d, c, w);
const robe = (x: number) => `M${x - 5.5},10 L${x - 4.5},1.5 Q${x},-2.5 ${x + 4.5},1.5 L${x + 5.5},10 Z`;
const helmet = (x: number, y: number) => `<path d="M${x - 3.9},${y} A3.9,3.9 0 0 1 ${x + 3.9},${y} Z" fill="#9aa5ad" ${UNIT_ST}/>`;
/** Heugabel held upright at x. */
const PITCHFORK = (x: number) =>
  outlined(`M${x},10 V-7`, '#a0703c', 1.5) +
  outlined(`M${x - 3},-12 V-8.6 Q${x - 3},-7 ${x},-7 Q${x + 3},-7 ${x + 3},-8.6 V-12 M${x},-7 V-12`, '#d9dee2', 1.1);
/** Sword held upright, point at y=-12. */
const SWORD = (x: number) =>
  outlined(`M${x},3 V-12`, '#e6ecef', 1.8) + outlined(`M${x - 3},3 H${x + 3}`, '#c9a43a', 1.4) + outlined(`M${x},4 V6.2`, '#6b4423', 1.6);
const HORSE =
  'M-11,0 Q-11,-3 -7,-3 H3 L6.5,-8.5 Q8,-10 9.6,-9 L12,-5.6 Q12.4,-4.2 11,-4 L8.6,-4.4 L7,0 L7.6,10 H4 L2.6,4 H-4.6 L-6,10 H-9.6 L-9,4 Q-11,3 -11,0 Z';

/** Special units: a hooded scout with speed lines, a guard behind a big shield, a raider with an axe. */
function specialGlyph(kind: Special): string {
  const body = (x: number, coat: string) =>
    `<path d="${robe(x)}" fill="${coat}" ${UNIT_ST}/>` +
    `<path d="M${x - 1.5},10 V6 M${x + 1.5},10 V6" stroke="${INK}" stroke-width="1" opacity=".5"/>` +
    `<circle cx="${x}" cy="-6.2" r="3.6" fill="${UNIT_SKIN}" ${UNIT_ST}/>`;
  if (kind === 'scout') {
    const x = 1.5;
    return stroke('M-12,-1 H-7.5 M-13,3 H-8 M-12,7 H-8.5', INK, 1.4) +
      body(x, '#7fb069') +
      `<path d="M${x - 4.2},-6.6 L${x + 4.4},-7.4 L${x - 1.5},-12.6 Z" fill="#4f8a3c" ${UNIT_ST}/>` +
      `<path d="M${x - 1},-12 Q${x + 3},-15 ${x + 6},-13.5" stroke="#c0392b" stroke-width="1.4" fill="none" stroke-linecap="round"/>`;
  }
  if (kind === 'guard') {
    const x = -2.5;
    return body(x, '#9aa5ad') + helmet(x, -6.6) +
      `<path d="M0.5,-3.5 H10 V2.5 Q10,8 5.25,10.5 Q0.5,8 0.5,2.5 Z" fill="#3f6e9c" ${UNIT_ST}/>` +
      '<path d="M5.25,-3 V9.6 M1,1.5 H9.5" stroke="#f2c94c" stroke-width="1.6"/>';
  }
  if (kind === 'archer') {
    const x = -2.5;
    return body(x, '#8a9a5b') +
      `<path d="M${x - 4},-5 Q${x - 4.6},-12.4 ${x},-11.8 Q${x + 4.6},-12.4 ${x + 4},-5 Q${x},-8.4 ${x - 4},-5 Z" fill="#55633a" ${UNIT_ST}/>` +
      stroke('M7,-11 L7,9', INK, 0.8) + // string
      outlined('M7,-11 Q13.5,-1 7,9', '#8a5a30', 1.8, 1.2) + // bow
      stroke('M1.5,-1 H11.5', INK, 1.1) +
      `<path d="M11.5,-2.6 L14,-1 L11.5,0.6 Z" fill="${INK}"/>`;
  }
  if (kind === 'catapult') {
    return `<path d="M-1,3 L2.5,-5 L6,3" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linejoin="round"/>` +
      `<path d="M-1,3 L2.5,-5 L6,3" fill="none" stroke="#a0703c" stroke-width="1.8" stroke-linejoin="round"/>` +
      outlined('M-9,-9 L8,-3', '#8a5a30', 2.2, 1.2) + // throwing arm
      `<circle cx="-9.6" cy="-10" r="3.2" fill="#a9a397" ${UNIT_ST}/>` + // stone
      `<rect x="-12" y="2" width="24" height="4.2" rx="1" fill="#a0703c" ${UNIT_ST}/>` +
      `<circle cx="-7" cy="8.2" r="3.2" fill="#6b4a2a" ${UNIT_ST}/><circle cx="7" cy="8.2" r="3.2" fill="#6b4a2a" ${UNIT_ST}/>`;
  }
  const x = -2;
  return body(x, '#c8553d') + helmet(x, -6.6) +
    stroke(`M${x - 3.6},-8 Q${x - 6.5},-9 ${x - 6},-12.5 M${x + 3.6},-8 Q${x + 6.5},-9 ${x + 6},-12.5`, INK, 3) +
    stroke(`M${x - 3.6},-8 Q${x - 6.5},-9 ${x - 6},-12.5 M${x + 3.6},-8 Q${x + 6.5},-9 ${x + 6},-12.5`, '#f3e3c0', 1.4) +
    outlined('M6.5,10 V-11', '#a0703c', 1.6) +
    `<path d="M6.5,-11.5 Q12.8,-9.5 12.2,-3.2 Q10,-5.6 6.5,-5.4 Z" fill="#dfe6ea" ${UNIT_ST}/>`;
}

/** Unit glyph for strength 1–4: peasant, pitchfork, swordsman, knight on a horse; or a special unit. */
function unitGlyph(strength: number, special?: Special): string {
  if (special) return specialGlyph(special);
  const coat = UNIT_COAT[strength];
  if (strength === 4) {
    const knight =
      `<path d="${HORSE}" fill="#8a5a30" ${UNIT_ST}/><circle cx="9.4" cy="-7" r=".8" fill="${INK}"/>` +
      outlined('M-2.6,-4 L-0.8,0.6 L-2.4,3.6', '#4a525a', 2, 1.3) + // leg
      `<path d="M-6.2,-3 L-5.2,-8.4 Q-2.8,-10.4 -0.4,-8.4 L0.6,-3 Z" fill="${coat}" ${UNIT_ST}/>` +
      outlined('M-1.4,-7.2 L3.4,-4.6', coat, 1.8, 1.3) + // arm
      stroke('M3.4,-4.6 L7.4,-6.4', INK, 0.8) + // reins
      `<circle cx="-2.8" cy="-11.6" r="2.8" fill="${UNIT_SKIN}" ${UNIT_ST}/>` + helmet(-2.8, -12) +
      '<path d="M-5.6,-14.2 Q-3.6,-17 -1,-16" stroke="#c0392b" stroke-width="1.6" fill="none" stroke-linecap="round"/>';
    return `<g transform="translate(0 1.6) scale(.95)">${knight}</g>`;
  }
  const x = strength === 1 ? 0 : -2;
  let g = `<path d="${robe(x)}" fill="${coat}" ${UNIT_ST}/>` +
    `<path d="M${x - 1.5},10 V6 M${x + 1.5},10 V6" stroke="${INK}" stroke-width="1" opacity=".5"/>` +
    `<circle cx="${x}" cy="-6.2" r="3.6" fill="${UNIT_SKIN}" ${UNIT_ST}/>`;
  if (strength === 1) g += `<path d="M${x - 3.6},-6.8 Q${x},-12 ${x + 3.6},-6.8 Z" fill="#7a4a28" ${UNIT_ST}/>`; // hair
  if (strength === 2) g += `<path d="M${x - 5.5},-7 H${x + 5.5} M${x - 3.2},-7 Q${x},-12 ${x + 3.2},-7" fill="#e0b85a" ${UNIT_ST}/>` + PITCHFORK(6); // straw hat
  if (strength === 3) g += helmet(x, -6.6) + SWORD(6);
  return g;
}

const CAPITAL =
  // walls
  '<path d="M-8,10 V-1 H8 V10 Z" fill="#fff8e6" stroke="#1b2631" stroke-width="1.8" stroke-linejoin="round"/>' +
  // brick roof with overhang
  '<path d="M-11,0 L0,-11 L11,0 Z" fill="#9c3b2a" stroke="#1b2631" stroke-width="1.8" stroke-linejoin="round"/>' +
  // door
  '<rect x="-2.6" y="3" width="5.2" height="7" fill="#1b2631"/>';
const TOWER =
  '<path d="M-10,10 V-7 H-6 V-3 H-2 V-7 H2 V-3 H6 V-7 H10 V10 Z" fill="#a9a397" stroke="#1b2631" stroke-width="1.8" stroke-linejoin="round"/>' +
  '<path d="M-10,1 H10" stroke="#1b2631" stroke-width="0.9" opacity=".5"/>' +
  '<path d="M-3,10 V5 A3,3 0 0 1 3,5 V10" fill="#1b2631"/>';
const CASTLE =
  // two corner towers, a lower wall with a gate, and a red flag on the keep
  '<path d="M-12,10 V-8 H-10 V-6 H-8 V-8 H-6 V-1 H-3 V-3 H-1 V-1 H1 V-3 H3 V-1 H6 V-8 H8 V-6 H10 V-8 H12 V10 Z" fill="#8f8a80" stroke="#1b2631" stroke-width="1.8" stroke-linejoin="round"/>' +
  '<path d="M0,-3 V-12.5" stroke="#1b2631" stroke-width="1.4"/>' +
  '<path d="M0,-12.5 L6.5,-10.5 L0,-8.5 Z" fill="#c0392b" stroke="#1b2631" stroke-width="0.8" stroke-linejoin="round"/>' +
  '<path d="M-3.2,10 V5 A3.2,3.2 0 0 1 3.2,5 V10" fill="#1b2631"/>';
const HUT =
  // round straw hut: dome, thatch lines, dark doorway
  '<path d="M-10,10 C-10,-3 -6,-10 0,-10 C6,-10 10,-3 10,10 Z" fill="#e0b85a" stroke="#1b2631" stroke-width="1.8" stroke-linejoin="round"/>' +
  '<path d="M-8.5,1 Q0,-2 8.5,1 M-9.6,5.5 Q0,3 9.6,5.5 M-5.5,-6 Q0,-8 5.5,-6" stroke="#8a6420" stroke-width="1" fill="none"/>' +
  '<path d="M-3,10 V6 A3,3 0 0 1 3,6 V10 Z" fill="#1b2631"/>';
/** Trees are drawn a little smaller than the other glyphs. */
const TREE_SCALE = 0.82;
const PINE = '<path d="M0,-11 L8,4 H-8 Z" fill="#3a8656" stroke="#123722" stroke-width="1.3"/>' +
  '<path d="M0,-4 L10,10 H-10 Z" fill="#459462" stroke="#123722" stroke-width="1.3"/>';
const PALM_LEAVES = 'M0,-4 Q-6,-10 -12,-4 M0,-4 Q6,-10 12,-4 M0,-4 Q-4,-12 -2,-13 M0,-4 Q4,-12 3,-13 M0,-4 Q-8,-3 -10,3 M0,-4 Q8,-3 10,3';
const PALM = '<path d="M0,10 Q2,1 0,-4" stroke="#3a2412" stroke-width="4.4" fill="none" stroke-linecap="round"/>' +
  '<path d="M0,10 Q2,1 0,-4" stroke="#8a5a30" stroke-width="2.6" fill="none" stroke-linecap="round"/>' +
  `<path d="${PALM_LEAVES}" stroke="#0e2f1c" stroke-width="4" fill="none" stroke-linecap="round"/>` +
  `<path d="${PALM_LEAVES}" stroke="#23864d" stroke-width="2.8" fill="none" stroke-linecap="round"/>`;
const GRAVE = '<path d="M-5,8 V-3 A5,5 0 0 1 5,-3 V8 Z" fill="#9aa1a8" stroke="#3b4148" stroke-width="1.4"/>' +
  '<path d="M0,-3 V5 M-2.5,0 H2.5" stroke="#3b4148" stroke-width="1.4"/>';

/**
 * The app icon: a castle on an amber hex in the sea. `rounded` gives the rounded-square
 * look for the start screen; the home-screen PNGs are made square and the phone rounds them.
 */
export function appIconSvg(rounded = true, size?: number): string {
  const hex = [0, 1, 2, 3, 4, 5]
    .map((k) => {
      const a = (Math.PI / 3) * k - Math.PI / 2;
      return `${(50 + 37 * Math.cos(a)).toFixed(2)},${(51 + 37 * Math.sin(a)).toFixed(2)}`;
    })
    .join(' ');
  const dim = size ? ` width="${size}" height="${size}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${dim} class="app-icon" aria-hidden="true">` +
    '<defs><linearGradient id="app-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4f9fcf"/><stop offset="1" stop-color="#1d4e6e"/></linearGradient></defs>' +
    `<rect width="100" height="100" rx="${rounded ? 22 : 0}" fill="url(#app-sea)"/>` +
    `<polygon points="${hex}" fill="#f0a030" stroke="#0f1b26" stroke-width="2.4" stroke-linejoin="round"/>` +
    `<g transform="translate(50 54.5) scale(2.05)">${CASTLE}</g></svg>`;
}

/** Stand-alone SVG icon of a unit or building, for buttons. */
// --- Special ground, drawn under whatever stands on the tile ---
const FORT_WALL = (() => {
  const pts = [0, 1, 2, 3, 4, 5].map((k) => corner(k, S * 0.8));
  return 'M' + pts.map(([x, y]) => `${f(x)},${f(y)}`).join('L') + 'Z';
})();
const TERRAIN: Record<Terrain, string> = {
  // Stone ring with gaps, like battlements.
  fort: `<path d="${FORT_WALL}" fill="none" stroke="#3d434a" stroke-width="2.6" stroke-dasharray="4.5 2.2" opacity=".8"/>`,
  // Ploughed furrows.
  field: [-9, -3, 3, 9].map((y) => `<path d="M-12.5,${y} q3.1,-1.6 6.2,0 t6.2,0 t6.2,0 t6.2,0" fill="none" stroke="#7a5c12" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>`).join(''),
  // A small heap of gold at the bottom of the tile.
  mine: `<g transform="translate(0,11.5) scale(1.35)" stroke="${INK}" stroke-width=".9" stroke-linejoin="round">` +
    `<path d="M-6.5,2.2 L-4.6,-1.6 L-1.6,-2.2 L0,1.2 L-1.8,2.6Z" fill="#f2c94c"/>` +
    `<path d="M0.4,2.6 L1.2,-1.4 L4.2,-2.6 L6.6,0.4 L4.8,2.8Z" fill="#e0b13a"/>` +
    `<path d="M-2.6,-1.6 L-0.6,-4.8 L2.4,-3.6 L1.6,-1Z" fill="#ffe08a"/></g>`,
};

/** Small hex icon of a special ground type (for menus and the rules page). */
export function terrainIconSvg(kind: Terrain): string {
  return `<svg class="icon" viewBox="-21 -21 42 42" aria-hidden="true"><path d="${HEX_PATH}" fill="${UNCLAIMED}" stroke="#0d2a3d" stroke-width="1.6"/>${TERRAIN[kind]}</svg>`;
}

export function iconSvg(kind: 'unit' | 'tower' | 'castle' | 'hut' | 'capital', strength = 1, special?: Special): string {
  const body = kind === 'unit' ? unitGlyph(strength, special)
    : kind === 'tower' ? TOWER : kind === 'castle' ? CASTLE : kind === 'capital' ? CAPITAL : HUT;
  return `<svg class="icon" viewBox="-14 -14.5 28 28" aria-hidden="true">${body}</svg>`;
}

export function renderBoard(s: GameState, v: View): string {
  const [bw, bh] = boardSize(s.w, s.h, S);
  const parts: string[] = [];
  parts.push(`<defs>${patternDefs(s.players.map((p) => p.color), v.patterns)}</defs>`);
  parts.push(`<rect x="-2000" y="-2000" width="${bw + 4000}" height="${bh + 4000}" fill="var(--sea)"/>`);

  // Land.
  s.tiles.forEach((t, i) => {
    if (!t.land) return;
    const [x, y] = hexCenter(i, s.w, S);
    parts.push(`<path data-i="${i}" transform="translate(${f(x)},${f(y)})" d="${HEX_PATH}" fill="${t.owner < 0 ? UNCLAIMED : `url(#pl${t.owner})`}"/>`);
  });

  // Highlight selected territory.
  for (const i of v.territory) {
    const [x, y] = hexCenter(i, s.w, S);
    parts.push(`<path class="hl" transform="translate(${f(x)},${f(y)})" d="${HEX_PATH}" fill="#fff" opacity=".28"/>`);
  }

  // Special ground.
  s.tiles.forEach((t, i) => {
    if (!t.land || !t.terrain) return;
    const [x, y] = hexCenter(i, s.w, S);
    parts.push(`<g class="terrain" transform="translate(${f(x)},${f(y)})">${TERRAIN[t.terrain]}</g>`);
  });

  // Borders between owners and along the coast.
  const coast: string[] = [];
  const owners: string[] = [];
  s.tiles.forEach((t, i) => {
    if (!t.land) return;
    const [x, y] = hexCenter(i, s.w, S);
    neighborsDir(i, s.w, s.h).forEach((n, d) => {
      const water = n < 0 || !s.tiles[n].land;
      if (!water && (s.tiles[n].owner === t.owner || n < i)) return;
      const [a, b] = EDGE_CORNERS[d];
      const [ax, ay] = corner(a, S), [bx, by] = corner(b, S);
      (water ? coast : owners).push(`M${f(x + ax)},${f(y + ay)}L${f(x + bx)},${f(y + by)}`);
    });
  });
  parts.push(`<path class="border" d="${coast.join('')}" stroke="#0d2a3d" stroke-width="2.4" fill="none" stroke-linecap="round"/>`);
  parts.push(`<path class="border" d="${owners.join('')}" stroke="#1b2631" stroke-width="1.6" fill="none" stroke-linecap="round"/>`);

  // Contents.
  s.tiles.forEach((t, i) => {
    if (!t.land) return;
    const [x, y] = hexCenter(i, s.w, S);
    let g = '';
    if (t.unit) {
      const mine = t.owner === s.current;
      const cls = mine ? (t.acted ? 'done' : 'ready') : '';
      g = `<g class="${cls}">${unitGlyph(t.unit, t.special)}</g>`;
    } else if (t.feature === 'capital') {
      g = CAPITAL;
      if (t.owner === s.current) {
        const rich = t.money >= 10;
        g += `<g transform="translate(10,-10)"><rect x="-9" y="-6" width="18" height="12" rx="6" fill="${rich ? '#f2c94c' : '#fff'}" stroke="#1b2631" stroke-width="1.2"/>` +
          `<text y="3.6" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1b2631">${t.money}</text></g>`;
      }
    } else if (t.feature === 'tower') g = TOWER;
    else if (t.feature === 'castle') g = CASTLE;
    else if (t.feature === 'hut') g = HUT;
    else if (t.feature === 'pine') g = `<g transform="scale(${TREE_SCALE})">${PINE}</g>`;
    else if (t.feature === 'palm') g = `<g transform="scale(${TREE_SCALE})">${PALM}</g>`;
    else if (t.feature === 'grave') g = GRAVE;
    if (g) parts.push(`<g class="glyph" transform="translate(${f(x)},${f(y)})">${g}</g>`);
  });

  // Targets and selection.
  for (const [i, kind] of v.targets) {
    const [x, y] = hexCenter(i, s.w, S);
    if (kind === 'shoot') {
      // Crosshair: the target is hit from afar.
      parts.push(`<g class="hl target" transform="translate(${f(x)},${f(y)})" stroke="#e53935" fill="none">` +
        `<circle r="10" stroke-width="2.6"/><path d="M-14,0 H-6 M6,0 H14 M0,-14 V-6 M0,6 V14" stroke-width="2.2" stroke-linecap="round"/></g>`);
    } else if (kind === 'attack') {
      // A small red dot; on a tile with something on it, drop it below so the unit/building stays visible.
      const t = s.tiles[i];
      const dy = t.unit || t.feature ? 12 : 0;
      parts.push(`<circle class="hl target" cx="${f(x)}" cy="${f(y + dy)}" r="4.5" fill="#e53935" stroke="#fff" stroke-width="1.4"/>`);
    } else {
      parts.push(`<circle class="hl target" cx="${f(x)}" cy="${f(y)}" r="${kind === 'move' || kind === 'build' ? 4.5 : 13}" ` +
        (kind === 'move' || kind === 'build' ? 'fill="#fff" stroke="#1b2631" stroke-width="1.2"' : 'fill="none" stroke="#fff" stroke-width="2.5"') + '/>');
    }
  }
  if (v.selectedUnit !== null) {
    const [x, y] = hexCenter(v.selectedUnit, s.w, S);
    parts.push(`<path class="hl" transform="translate(${f(x)},${f(y)})" d="${HEX_PATH}" fill="none" stroke="#ffe066" stroke-width="3"/>`);
  }
  return parts.join('');
}

const COIN = (on: boolean) => on
  ? `<circle r="8" fill="#f2c94c" stroke="${INK}" stroke-width="1.6"/><circle r="4.6" fill="none" stroke="#b8891f" stroke-width="1.4"/>`
  : `<circle r="8" fill="none" stroke="#a9a290" stroke-width="1.6"/>`;
const PINE_OFF = '<path d="M0,-11 L8,4 H-8 Z M0,-4 L10,10 H-10 Z" fill="none" stroke="#a9a290" stroke-width="1.5" stroke-linejoin="round"/>';

/**
 * A small glyph for the settings summary on the start screen: a tree, a coin or a hex,
 * drawn in colour when `on` and as a faint outline when not. `fill` colours a hex.
 */
export function meterGlyph(kind: 'tree' | 'coin' | 'hex', on: boolean, fill = UNCLAIMED): string {
  const body = kind === 'tree' ? (on ? PINE : PINE_OFF)
    : kind === 'coin' ? COIN(on)
    : `<path d="${HEX_PATH}" fill="${on ? fill : 'none'}" stroke="${on ? '#0d2a3d' : '#a9a290'}" stroke-width="${on ? 2 : 2.4}" stroke-dasharray="${on ? '' : '4 3'}"/>`;
  const box = kind === 'hex' ? '-21 -21 42 42' : '-12 -12 24 24';
  return `<svg class="glyph" viewBox="${box}" aria-hidden="true">${body}</svg>`;
}

/** The special ground types, in the order they are shown. */
export const TERRAIN_KINDS: Terrain[] = ['field', 'fort', 'mine'];
