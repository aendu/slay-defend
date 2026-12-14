// A small "phone screen" drawn on a canvas, driven by async scripts in real time, so that
// MediaRecorder can film it. The board itself is the game's own SVG renderer.
import { hexCenter, SQRT3 } from '../src/game/hex';
import { income, territoryOf, upkeep } from '../src/game/rules';
import { GameState, Special, TargetKind } from '../src/game/types';
import { iconSvg, renderBoard, S } from '../src/ui/render';

export const W = 720, H = 900;
/** CSS pixels of the real app → video pixels. */
const K = 1.6;
const CAP_H = 140;
const TOP_H = 80;
const PANEL_H = 193;
const BOARD_Y = CAP_H + TOP_H;
const BOARD_H = H - PANEL_H - BOARD_Y;
const PANEL_Y = H - PANEL_H;

const INK = '#0f1b26', PANEL = '#f4f1e8', ACCENT = '#16324a', GOLD = '#f2c94c', SEA = '#1d4e6e';
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export type Btn = 'units' | 'buildings' | 'undo' | 'end';
export interface MenuItem { icon: HTMLImageElement; name: string; info: string; cost: number; current?: boolean; disabled?: boolean }
export interface CardCol { icon: HTMLImageElement; name: string; lines: string[] }

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const now = () => performance.now();
export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

// ---------------------------------------------------------------- images

const imgCache = new Map<string, Promise<HTMLImageElement>>();
function loadSvg(svg: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  return img.decode().then(() => img);
}
/** The game's button / menu icon, as an image. */
export function icon(kind: 'unit' | 'tower' | 'castle' | 'hut', strength = 1, special?: Special): Promise<HTMLImageElement> {
  const key = `${kind}${strength}${special ?? ''}`;
  if (!imgCache.has(key)) {
    imgCache.set(key, loadSvg(iconSvg(kind, strength, special).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="168" height="168" ')));
  }
  return imgCache.get(key)!;
}

// ---------------------------------------------------------------- stage state

interface Cam { x: number; y: number; w: number; h: number; scale: number }
interface Float { text: string; x: number; y: number; color: string; t0: number; dur: number; size: number }
interface Ring { x: number; y: number; r: number; color: string }
interface Badge { x: number; y: number; text: string; color: string }

const st = {
  g: null as GameState | null,
  sel: null as number | null,
  terr: [] as number[],
  targets: new Map<number, TargetKind>(),
  boardImg: null as HTMLImageElement | null,
  cam: { x: 0, y: 0, w: 1, h: 1, scale: 1 } as Cam,
  kicker: '',
  text: '',
  textT0: 0,
  /** Shown in the top bar; null = derived from the selected territory. */
  hud: null as { money: number; inc: number; wages: number } | null,
  hudPulse: false,
  turn: 1,
  finger: { x: W / 2, y: H + 80, vis: 0 },
  fingerTween: null as null | { fx: number; fy: number; tx: number; ty: number; t0: number; dur: number },
  press: 0,
  ripples: [] as { x: number; y: number; t0: number }[],
  floats: [] as Float[],
  rings: [] as Ring[],
  badges: [] as Badge[],
  glide: null as null | { img: HTMLImageElement; fx: number; fy: number; tx: number; ty: number; t0: number; dur: number; s: number },
  menu: null as MenuItem[] | null,
  open: null as Btn | null,
  pressed: null as Btn | null,
  holding: null as null | { btn: 'units' | 'buildings'; icon: HTMLImageElement; cost: number },
  panelOn: false,
  unitsIcon: null as HTMLImageElement | null,
  hutIcon: null as HTMLImageElement | null,
  card: null as null | { title: string; cols: CardCol[] },
  banner: null as null | string,
};

// ---------------------------------------------------------------- camera + board

/** Fits the camera around these tiles (default: all land). */
export function camera(g: GameState, tiles?: number[], pad = 14) {
  const list = tiles ?? g.tiles.map((t, i) => (t.land ? i : -1)).filter((i) => i >= 0);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of list) {
    const [x, y] = hexCenter(i, g.w, S);
    x0 = Math.min(x0, x - (S * SQRT3) / 2); x1 = Math.max(x1, x + (S * SQRT3) / 2);
    y0 = Math.min(y0, y - S); y1 = Math.max(y1, y + S);
  }
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  let w = x1 - x0, h = y1 - y0;
  const aspect = W / BOARD_H;
  if (w / h < aspect) { const nw = h * aspect; x0 -= (nw - w) / 2; w = nw; } else { const nh = w / aspect; y0 -= (nh - h) / 2; h = nh; }
  st.cam = { x: x0, y: y0, w, h, scale: W / w };
}

/** Canvas position of the centre of tile i. */
export function px(i: number): [number, number] {
  const [x, y] = hexCenter(i, st.g!.w, S);
  return [(x - st.cam.x) * st.cam.scale, BOARD_Y + (y - st.cam.y) * st.cam.scale];
}

/** Shows a game state, with an optional selected unit / territory and target marks. */
export async function show(g: GameState, opts: { sel?: number | null; terr?: number[]; targets?: Map<number, TargetKind> } = {}) {
  st.g = g;
  st.sel = opts.sel ?? null;
  st.terr = opts.terr ?? [];
  st.targets = opts.targets ?? new Map();
  st.panelOn = st.terr.length > 0;
  const inner = renderBoard(g, { selectedUnit: st.sel, territory: new Set(st.terr), targets: st.targets, patterns: false })
    .replace(/var\(--sea\)/g, SEA);
  const c = st.cam;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${BOARD_H}" viewBox="${c.x} ${c.y} ${c.w} ${c.h}">` +
    `<style>.done{opacity:.55} text{font-family:${FONT}}</style>${inner}</svg>`;
  st.boardImg = await loadSvg(svg);
}

// ---------------------------------------------------------------- captions, hud

export function say(text: string, kicker?: string) {
  if (kicker !== undefined) st.kicker = kicker;
  st.text = text;
  st.textT0 = now();
}
export function hud(v: { money: number; inc: number; wages: number } | null) { st.hud = v; }
export function hudPulse(on: boolean) { st.hudPulse = on; }
export function turn(n: number) { st.turn = n; }
export function banner(text: string | null) { st.banner = text; }

// ---------------------------------------------------------------- finger

export async function fingerTo(x: number, y: number, ms = 650) {
  const f = st.finger;
  if (f.vis === 0) { f.x = x + 60; f.y = y + 160; }
  f.vis = 1;
  st.fingerTween = { fx: f.x, fy: f.y, tx: x, ty: y, t0: now(), dur: ms };
  await wait(ms);
  f.x = x; f.y = y;
  st.fingerTween = null;
}
export function fingerHide() { st.finger.vis = 0; }

/** Press + ripple where the finger is. */
export async function tap() {
  st.press = now();
  st.ripples.push({ x: st.finger.x, y: st.finger.y, t0: now() });
  await wait(300);
}
export async function tapAt(x: number, y: number, ms?: number) { await fingerTo(x, y, ms); await tap(); }
export async function tapTile(i: number, ms?: number) { const [x, y] = px(i); await tapAt(x, y, ms); }

// ---------------------------------------------------------------- panel and menu

function btnRect(b: Btn): [number, number, number, number] {
  const pad = 10 * K, gap = 8 * K, bh = 48 * K;
  const bw = (W - 2 * pad - gap) / 2;
  const row = b === 'units' || b === 'buildings' ? 0 : 1;
  const col = b === 'units' || b === 'undo' ? 0 : 1;
  return [pad + col * (bw + gap), PANEL_Y + gap + row * (bh + gap), bw, bh];
}
export async function tapButton(b: Btn) {
  const [x, y, w, h] = btnRect(b);
  await fingerTo(x + w / 2, y + h / 2);
  st.pressed = b;
  await tap();
  st.pressed = null;
}
export async function panelIcons() {
  st.unitsIcon = await icon('unit', 1);
  st.hutIcon = await icon('hut');
}
export function holding(h: typeof st.holding) { st.holding = h; }
export function openMenu(b: Btn | null, items: MenuItem[] | null) { st.open = b; st.menu = items; }

const ITEM_H = 52 * K, ITEM_GAP = 2 * K, MENU_PAD = 6 * K;
function menuRect(): [number, number, number, number] {
  const n = st.menu!.length;
  const h = MENU_PAD * 2 + n * ITEM_H + (n - 1) * ITEM_GAP;
  return [10 * K, PANEL_Y - 6 * K - h, W - 20 * K, h];
}
function itemRect(k: number): [number, number, number, number] {
  const [x, y, w] = menuRect();
  return [x + MENU_PAD, y + MENU_PAD + k * (ITEM_H + ITEM_GAP), w - 2 * MENU_PAD, ITEM_H];
}
export async function tapItem(k: number) {
  const [x, y, w, h] = itemRect(k);
  await tapAt(x + w * 0.35, y + h / 2);
}

// ---------------------------------------------------------------- effects

export function float(text: string, at: number | [number, number], color = '#ffffff', dur = 1400, size = 34) {
  const [x, y] = typeof at === 'number' ? px(at) : at;
  st.floats.push({ text, x, y, color, t0: now(), dur, size });
}
export function ring(i: number, color = '#ffe066') {
  const [x, y] = px(i);
  st.rings.push({ x, y, r: S * st.cam.scale * 0.95, color });
}
export function clearRings() { st.rings = []; }
export function badges(list: { i: number; text: string; color?: string }[]) {
  st.badges = list.map(({ i, text, color }) => { const [x, y] = px(i); return { x, y, text, color: color ?? '#fff' }; });
}
export function card(c: typeof st.card) { st.card = c; }

/** Slides a unit glyph from tile a to tile b over `during` (a board without that unit), then shows `after`. */
export async function glide(during: GameState, a: number, b: number, img: HTMLImageElement, after: GameState, ms = 700,
  opts: Parameters<typeof show>[1] = {}) {
  await show(during);
  const [fx, fy] = px(a), [tx, ty] = px(b);
  st.glide = { img, fx, fy, tx, ty, t0: now(), dur: ms, s: st.cam.scale };
  await wait(ms);
  await show(after, opts);
  st.glide = null;
}

// ---------------------------------------------------------------- drawing

function rr(x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
function wrap(text: string, maxW: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

function drawCaption(t: number) {
  ctx.fillStyle = ACCENT;
  ctx.fillRect(0, 0, W, CAP_H);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = GOLD;
  ctx.font = `800 21px ${FONT}`;
  ctx.letterSpacing = '2px';
  ctx.fillText(st.kicker.toUpperCase(), 28, 40);
  ctx.letterSpacing = '0px';
  const a = clamp01((t - st.textT0) / 250);
  ctx.globalAlpha = a;
  ctx.fillStyle = '#fff';
  ctx.font = `700 31px ${FONT}`;
  wrap(st.text, W - 56).slice(0, 2).forEach((l, k) => ctx.fillText(l, 28, 84 + k * 38 + (1 - a) * 8));
  ctx.globalAlpha = 1;
}

function hudValues() {
  if (st.hud) return st.hud;
  const g = st.g;
  if (!g || !st.terr.length) return null;
  const cap = st.terr.find((i) => g.tiles[i].feature === 'capital');
  if (cap === undefined) return null;
  const terr = territoryOf(g, cap);
  return { money: g.tiles[cap].money, inc: income(g, terr), wages: upkeep(g, terr) };
}

function drawTop(t: number) {
  const y0 = CAP_H;
  ctx.fillStyle = PANEL;
  ctx.fillRect(0, y0, W, TOP_H);
  ctx.fillStyle = '#d6d0c0';
  ctx.fillRect(0, y0 + TOP_H - 2, W, 2);
  const cy = y0 + TOP_H / 2;
  const color = st.g?.players[st.g.current].color ?? '#f0a030';
  ctx.beginPath();
  ctx.arc(16 + 13 * K, cy, 13 * K, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2 * K;
  ctx.strokeStyle = INK;
  ctx.stroke();
  let x = 16 + 26 * K + 10 * K;
  const v = hudValues();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  if (v) {
    const net = v.inc - v.wages;
    ctx.font = `800 ${26 * K}px ${FONT}`;
    ctx.fillStyle = INK;
    const m = String(v.money);
    ctx.fillText(m, x, cy + 2);
    x += ctx.measureText(m).width + 10 * K;
    ctx.font = `700 ${18 * K}px ${FONT}`;
    ctx.fillStyle = net < 0 ? '#b3261e' : '#1e7a3c';
    const n = `${net < 0 ? '−' : '+'}${Math.abs(net)}`;
    const nw = ctx.measureText(n).width;
    if (st.hudPulse) {
      const a = 0.55 + 0.45 * Math.sin(t / 160);
      ctx.save();
      ctx.globalAlpha = a;
      rr(x - 8, cy - 22, nw + 16, 44, 12);
      ctx.fillStyle = GOLD;
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = net < 0 ? '#b3261e' : '#1e7a3c';
    }
    ctx.fillText(n, x, cy + 1);
    x += nw + 10 * K;
    ctx.font = `400 ${12 * K}px ${FONT}`;
    ctx.fillStyle = '#4b5563';
    ctx.fillText(`+${v.inc} −${v.wages}`, x, cy + 1);
  }
  ctx.textAlign = 'right';
  ctx.font = `400 ${13 * K}px ${FONT}`;
  ctx.fillStyle = '#6b7280';
  ctx.fillText(`Turn ${st.turn}`, W - 64, cy);
  ctx.font = `400 ${22 * K}px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText('☰', W - 16, cy);
}

function drawButton(b: Btn) {
  const [x, y, w, h] = btnRect(b);
  const enabled = b === 'end' || (b !== 'undo' && st.panelOn);
  const hold = st.holding && st.holding.btn === b ? st.holding : null;
  ctx.save();
  if (!enabled) ctx.globalAlpha = 0.4;
  rr(x, y, w, h, 10 * K);
  ctx.fillStyle = b === 'end' ? ACCENT : hold ? GOLD : '#e2ddd0';
  ctx.fill();
  if (st.open === b) { ctx.lineWidth = 2 * K; ctx.strokeStyle = INK; rr(x + K, y + K, w - 2 * K, h - 2 * K, 9 * K); ctx.stroke(); }
  if (st.pressed === b) { rr(x, y, w, h, 10 * K); ctx.fillStyle = 'rgba(0,0,0,.12)'; ctx.fill(); }
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const cy = y + h / 2;
  if (b === 'units' || b === 'buildings') {
    const img = hold ? hold.icon : b === 'units' ? st.unitsIcon : st.hutIcon;
    const label = hold ? String(hold.cost) : b === 'units' ? 'Units' : 'Buildings';
    ctx.font = `700 ${16 * K}px ${FONT}`;
    const iw = 34 * K, lw = ctx.measureText(label).width;
    ctx.font = `400 ${12 * K}px ${FONT}`;
    const cw = ctx.measureText('▾').width;
    let cx = x + (w - (iw + 4 * K + lw + 2 * K + cw)) / 2;
    if (img) ctx.drawImage(img, cx, cy - iw / 2, iw, iw);
    cx += iw + 4 * K;
    ctx.font = `700 ${16 * K}px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.fillText(label, cx, cy + 1);
    cx += lw + 2 * K;
    ctx.globalAlpha *= 0.6;
    ctx.font = `400 ${12 * K}px ${FONT}`;
    ctx.fillText('▾', cx, cy + 1);
  } else {
    ctx.textAlign = 'center';
    ctx.font = `600 ${16 * K}px ${FONT}`;
    ctx.fillStyle = b === 'end' ? '#fff' : INK;
    ctx.fillText(b === 'end' ? 'End turn' : '↶ Undo', x + w / 2, cy + 1);
  }
  ctx.restore();
}

function drawPanel() {
  ctx.fillStyle = PANEL;
  ctx.fillRect(0, PANEL_Y, W, PANEL_H);
  ctx.fillStyle = '#d6d0c0';
  ctx.fillRect(0, PANEL_Y, W, 2);
  (['units', 'buildings', 'undo', 'end'] as Btn[]).forEach(drawButton);
}

function drawMenu() {
  if (!st.menu) return;
  const [x, y, w, h] = menuRect();
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.35)';
  ctx.shadowBlur = 28 * K;
  ctx.shadowOffsetY = 8 * K;
  rr(x, y, w, h, 16 * K);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();
  st.menu.forEach((it, k) => {
    const [ix, iy, iw, ih] = itemRect(k);
    ctx.save();
    if (it.disabled) ctx.globalAlpha = 0.4;
    if (it.current) { rr(ix, iy, iw, ih, 10 * K); ctx.fillStyle = GOLD; ctx.fill(); }
    const cy = iy + ih / 2;
    const is = 36 * K;
    ctx.drawImage(it.icon, ix + 10 * K, cy - is / 2, is, is);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = INK;
    ctx.font = `700 ${16 * K}px ${FONT}`;
    ctx.fillText(it.name, ix + 10 * K + is + 10 * K, cy - 2);
    ctx.fillStyle = '#5d6670';
    ctx.font = `400 ${12.5 * K}px ${FONT}`;
    ctx.fillText(it.info, ix + 10 * K + is + 10 * K, cy + 20);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = `700 ${17 * K}px ${FONT}`;
    ctx.fillText(String(it.cost), ix + iw - 10 * K, cy);
    ctx.restore();
  });
}

function drawEffects(t: number) {
  // Rings: a pulsing highlight around a tile.
  for (const r of st.rings) {
    const a = 0.6 + 0.4 * Math.sin(t / 180);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.lineWidth = 6;
    ctx.strokeStyle = r.color;
    ctx.beginPath();
    ctx.arc(r.x, r.y, r.r * (1 + 0.06 * Math.sin(t / 180)), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  // Defence badges: a small shield with a number.
  for (const b of st.badges) {
    const x = b.x + 20, y = b.y - 26;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x - 15, y - 16);
    ctx.lineTo(x + 15, y - 16);
    ctx.lineTo(x + 15, y + 2);
    ctx.quadraticCurveTo(x + 15, y + 14, x, y + 20);
    ctx.quadraticCurveTo(x - 15, y + 14, x - 15, y + 2);
    ctx.closePath();
    ctx.fillStyle = b.color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = `800 22px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.text, x, y + 1);
    ctx.restore();
  }
  if (st.glide) {
    const gl = st.glide;
    const k = ease(clamp01((t - gl.t0) / gl.dur));
    const x = gl.fx + (gl.tx - gl.fx) * k;
    const y = gl.fy + (gl.ty - gl.fy) * k - Math.sin(Math.PI * k) * 18;
    const size = 28 * gl.s;
    ctx.drawImage(gl.img, x - size / 2, y - 14.5 * gl.s, size, size);
  }
  // Floating numbers.
  st.floats = st.floats.filter((f) => t - f.t0 < f.dur);
  for (const f of st.floats) {
    const k = (t - f.t0) / f.dur;
    ctx.save();
    ctx.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    ctx.font = `800 ${f.size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    const y = f.y - 10 - ease(Math.min(1, k * 1.4)) * 44;
    ctx.strokeText(f.text, f.x, y);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, y);
    ctx.restore();
  }
}

function drawCard() {
  if (!st.card) return;
  const n = st.card.cols.length;
  const w = W - 60, h = 300;
  const x = 30, y = BOARD_Y + (BOARD_H - h) / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.4)';
  ctx.shadowBlur = 30;
  rr(x, y, w, h, 24);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK;
  ctx.font = `800 28px ${FONT}`;
  ctx.fillText(st.card.title, W / 2, y + 48);
  const cw = w / n;
  st.card.cols.forEach((c, k) => {
    const cx = x + cw * (k + 0.5);
    ctx.drawImage(c.icon, cx - 48, y + 70, 96, 96);
    ctx.fillStyle = INK;
    ctx.font = `700 24px ${FONT}`;
    ctx.fillText(c.name, cx, y + 200);
    ctx.font = `400 21px ${FONT}`;
    ctx.fillStyle = '#4b5563';
    c.lines.forEach((l, j) => ctx.fillText(l, cx, y + 232 + j * 28));
    if (k < n - 1) {
      ctx.fillStyle = '#9a917c';
      ctx.font = `700 30px ${FONT}`;
      ctx.fillText('›', x + cw * (k + 1), y + 128);
    }
  });
}

function drawBanner() {
  if (!st.banner) return;
  ctx.save();
  ctx.font = `800 34px ${FONT}`;
  const w = ctx.measureText(st.banner).width + 60;
  const x = (W - w) / 2, y = BOARD_Y + 24;
  rr(x, y, w, 64, 32);
  ctx.fillStyle = 'rgba(15,27,38,.85)';
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(st.banner, W / 2, y + 33);
  ctx.restore();
}

function drawFinger(t: number) {
  st.ripples = st.ripples.filter((r) => t - r.t0 < 500);
  for (const r of st.ripples) {
    const k = (t - r.t0) / 500;
    ctx.save();
    ctx.globalAlpha = 1 - k;
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.arc(r.x, r.y, 24 + k * 42, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  const f = st.finger;
  if (!f.vis) return;
  let { x, y } = f;
  if (st.fingerTween) {
    const tw = st.fingerTween;
    const k = ease(clamp01((t - tw.t0) / tw.dur));
    x = tw.fx + (tw.tx - tw.fx) * k;
    y = tw.fy + (tw.ty - tw.fy) * k;
  }
  const pk = clamp01((t - st.press) / 260);
  const s = 1 - 0.18 * Math.sin(Math.PI * pk);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.45)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  ctx.beginPath();
  ctx.arc(x, y, 24 * s, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,.62)';
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 4;
  ctx.strokeStyle = INK;
  ctx.beginPath();
  ctx.arc(x, y, 24 * s, 0, Math.PI * 2);
  ctx.stroke();
}

function frame() {
  const t = now();
  ctx.fillStyle = SEA;
  ctx.fillRect(0, 0, W, H);
  if (st.boardImg) ctx.drawImage(st.boardImg, 0, BOARD_Y);
  drawEffects(t);
  drawBanner();
  drawCard();
  drawCaption(t);
  drawTop(t);
  drawPanel();
  drawMenu();
  drawFinger(t);
  track?.requestFrame();
}
// A timer, not requestAnimationFrame: animation frames stop while the browser pane is hidden, timers don't.
setInterval(frame, 1000 / 30);
/** The recording's video track; each drawn frame is pushed to it. */
let track: CanvasCaptureMediaStreamTrack | null = null;

/** Clears everything for the next video. */
export function reset() {
  Object.assign(st, {
    sel: null, terr: [], targets: new Map(), kicker: '', text: '', hud: null, hudPulse: false, turn: 1,
    finger: { x: W / 2, y: H + 80, vis: 0 }, fingerTween: null, ripples: [], floats: [], rings: [], badges: [],
    glide: null, menu: null, open: null, pressed: null, holding: null, panelOn: false, card: null, banner: null,
  });
}

// ---------------------------------------------------------------- recording

async function upload(name: string, blob: Blob) {
  const res = await fetch(`/__save?name=${name}`, { method: 'POST', body: blob });
  if (!res.ok) throw new Error(`Saving ${name} failed`);
}

/** Saves the current frame as the video's poster picture. */
export async function poster(name: string) {
  await wait(60);
  const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', 0.82));
  await upload(`${name}.jpg`, blob);
}

/**
 * Films one scene. The scene sets up its first picture, then calls `start()`, which begins
 * recording; the video ends when the scene's promise resolves.
 */
export async function record(name: string, scene: (start: () => void) => Promise<void>, save = true) {
  reset();
  const stream = canvas.captureStream(0);
  track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  const rec = new MediaRecorder(stream, { mimeType: 'video/mp4;codecs=avc1.42E01F', videoBitsPerSecond: 1_100_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));
  await scene(() => { if (save) rec.start(); });
  await wait(400);
  if (!save) return;
  rec.stop();
  await stopped;
  track = null;
  await upload(`${name}.mp4`, new Blob(chunks, { type: 'video/mp4' }));
}
