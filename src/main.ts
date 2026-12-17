import { nextAction } from './game/ai';
import { boardSize, hexCenter } from './game/hex';
import { DEFAULT_OPTIONS, GameOptions, MAX_REGIONS, MAX_REGIONS_ANY, newGame, OrRandom, TILE_AMOUNTS } from './game/mapgen';
import {
  allTerritories, apply, buildCost, defence, handTargets, handValue, handWage, idleUnits, income, isLegal, targetsFrom, territoryOf, upkeep, isMulti, upgradePrice,
} from './game/rules';
import {
  Action, AiLevel, Building, CASTLE_COST, CASTLE_DEFENCE, GameState, HUT_BASE_COST, HUT_COST_STEP, HUT_INCOME, MOVE_RANGE, UNIT_RANGE, PEASANT_COST, TargetKind, TOWER_COST, TOWER_DEFENCE, TREE_BONUS,
  FIELD_HUT_INCOME, FIELD_INCOME, FORT_BONUS, MINE_INCOME, Ruleset, RULESET_NAMES, Special, Terrain, TERRAIN_NAMES, SPECIAL_ORDER, SPECIALS, UNIT_NAMES, UPGRADE_MARKUP, UPGRADES, WAGES,
} from './game/types';
import { appIconSvg, iconSvg, meterGlyph, renderBoard, S, TERRAIN_KINDS, terrainIconSvg } from './ui/render';
import { defaultTribes, loadSettings, saveSettings, Settings } from './ui/settings';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const svg = $('board') as unknown as SVGSVGElement;
const wrap = $('board-wrap');
const panel = $('panel');
const overlay = $('overlay');
const toastEl = $('toast');

const SAVE_KEY = 'psd-save-v1';

// ------------------------------------------------------------------ app state

let game: GameState | null = null;
let settings: Settings = loadSettings();
let history: GameState[] = [];
let selectedUnit: number | null = null;
let anchor: number | null = null; // a tile of the selected territory
let aiTimer: number | undefined;
let fastForward = false;
let updateReady = false; // a newer version is published; load it when the start screen opens

/** AI speed steps: pause between AI actions and before an AI turn starts (ms). */
const AI_SPEEDS = [
  { name: 'Slow', step: 450, start: 700 },
  { name: 'Normal', step: 160, start: 350 },
  { name: 'Fast', step: 60, start: 150 },
  { name: 'Lightspeed', step: 0, start: 0 }, // no animation, the turn just happens
];
const cam = { scale: 1, tx: 0, ty: 0 };

// ------------------------------------------------------------------ helpers

function toast(msg: string, ms = 1800) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout((toast as any).t);
  (toast as any).t = setTimeout(() => (toastEl.hidden = true), ms);
}

/** Escapes user-entered text (tribe names) for innerHTML. */
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const buzz = (ms = 15) => navigator.vibrate?.(ms);
const humans = () => game!.players.filter((p) => p.human && !p.out).length;
const isHumanTurn = () => !!game && game.winner === null && game.players[game.current].human;

function save() {
  if (game) localStorage.setItem(SAVE_KEY, JSON.stringify(game));
}

// Games are still auto-saved (save()); loading them back is left for a later save system.
function currentTargets(): Map<number, TargetKind> {
  if (!game || !isHumanTurn()) return new Map();
  if (game.hand) return handTargets(game);
  if (selectedUnit !== null) return targetsFrom(game, selectedUnit);
  return new Map();
}

function selectedTerritory(): number[] {
  if (!game) return [];
  if (game.hand) return territoryOf(game, game.hand.cap);
  if (anchor === null || game.tiles[anchor].owner !== game.current) return [];
  return territoryOf(game, anchor);
}

// ------------------------------------------------------------------ rendering

function render() {
  if (!game) return;
  const g = game;
  const pl = g.players[g.current];
  const st = territoryStats();
  $('player-chip').innerHTML =
    `<button class="swatch" style="background:${pl.color}" aria-label="Clan overview"></button>` +
    (st ? `<span class="h-money">${st.money}</span>` +
      `<span class="h-net ${st.net < 0 ? 'neg' : 'pos'}">${st.net < 0 ? '−' : '+'}${Math.abs(st.net)}</span>` +
      `<span class="h-flow">+${st.income} −${st.wages}</span>` : '');
  $('turn-label').textContent = `Turn ${g.turn}`;

  svg.innerHTML = `<g id="cam" transform="translate(${cam.tx},${cam.ty}) scale(${cam.scale})">` +
    renderBoard(g, {
      selectedUnit: g.hand ? null : selectedUnit,
      territory: new Set(isHumanTurn() ? selectedTerritory() : []),
      targets: currentTargets(),
      patterns: settings.patterns,
    }) + '</g>';

  renderPanel();
  const human = isHumanTurn();
  ($('undo-btn') as HTMLButtonElement).disabled = !human || history.length === 0;
  ($('end-btn') as HTMLButtonElement).disabled = !human;
  $('end-btn').classList.toggle('has-moves', human && hasMovesLeft(g));
  renderAiBanner();
}

function applyCam() {
  svg.querySelector('#cam')?.setAttribute('transform', `translate(${cam.tx},${cam.ty}) scale(${cam.scale})`);
}

/** Money, net change, income and wages of the selected territory (human turn only). */
function territoryStats(): { money: number; net: number; income: number; wages: number } | null {
  const g = game!;
  if (!isHumanTurn()) return null;
  const terr = selectedTerritory();
  const cap = terr.find((i) => g.tiles[i].feature === 'capital');
  if (cap === undefined) return null;
  const inc = income(g, terr);
  const wages = upkeep(g, terr) + (g.hand?.kind === 'unit' ? handWage(g.hand) : 0);
  return { money: g.tiles[cap].money, net: inc - wages, income: inc, wages };
}

/** Which buy menu is open above the buttons, if any. */
let buyMenu: 'unit' | 'build' | null = null;

/** The open buy menu shows the full list with descriptions instead of just the icons. */
let buyDetails = false;

/** The item in hand was picked automatically when the menu opened (and is refunded if the menu is just closed). */
let autoPicked = false;

/**
 * Opens (or, if open, closes) a buy menu. Opening puts the default in hand right away, a
 * peasant or a hut, so a tap on the map can place it without choosing from the menu; it
 * stays as it is if something of that kind is already held, or a unit is selected (to upgrade).
 */
function openBuyMenu(kind: 'unit' | 'build', cap: number) {
  if (buyMenu === kind) return closeBuyMenuByUser();
  buyMenu = kind;
  buyDetails = false;
  const g = game!;
  const h = g.hand?.cap === cap ? g.hand : null;
  const pick: Action | null = kind === 'unit'
    ? (selectedUnit === null && h?.kind !== 'unit' ? { t: 'buyUnit', cap, strength: 1 } : null)
    : (!h || h.kind === 'unit' ? { t: 'build', cap, kind: 'hut' } : null);
  if (pick && isLegal(g, pick)) {
    // Whatever was held is handed back for it; closing the menu again refunds the default.
    autoPicked = true;
    dispatch(pick);
  } else renderPanel();
}

function closeBuyMenuByUser() {
  buyMenu = null;
  if (autoPicked && game?.hand) {
    autoPicked = false;
    dispatch({ t: 'cancelHand' });
  } else {
    autoPicked = false;
    renderPanel();
  }
}

const EXPAND_ICON = '<svg viewBox="0 0 24 24" class="ui-icon" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const COLLAPSE_ICON = '<svg viewBox="0 0 24 24" class="ui-icon" aria-hidden="true"><path d="M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

interface MenuItem { icon: string; name: string; info: string; cost: number; action: Action; current: boolean }

/** Short description of each special unit, for the menu. */
const SPECIAL_INFO: Record<Special, string> = {
  scout: `Moves ${SPECIALS.scout.range} tiles · Strength ${SPECIALS.scout.attack}`,
  raider: `Moves ${SPECIALS.raider.range} · Attack ${SPECIALS.raider.attack} · Defence ${SPECIALS.raider.defence}`,
  guard: `Defence ${SPECIALS.guard.defence} · Can't attack · Moves ${SPECIALS.guard.range}`,
  archer: `Shoots ${SPECIALS.archer.shot} tiles far · Attack ${SPECIALS.archer.attack} · Defence ${SPECIALS.archer.defence}`,
  catapult: `Shoots ${SPECIALS.catapult.shot} tiles far · Attack ${SPECIALS.catapult.attack} · Defence ${SPECIALS.catapult.defence}`,
};

/** Upgrades on offer for the selected unit on the board (multi-unit rules). */
function upgradeItems(g: GameState): MenuItem[] {
  if (selectedUnit === null) return [];
  const t = g.tiles[selectedUnit];
  const from = t.special ?? (t.unit === 1 ? 'peasant' : null);
  if (!from) return [];
  return UPGRADES[from].flatMap((k) => {
    const price = upgradePrice(g, selectedUnit!, k);
    return price === null ? [] : [{
      icon: iconSvg('unit', 1, k), name: `${t.special ? SPECIALS[t.special].name : 'Peasant'} → ${SPECIALS[k].name}`,
      info: `${SPECIAL_INFO[k]} · Wage ${SPECIALS[k].wage}`, cost: price,
      action: { t: 'upgrade', at: selectedUnit!, kind: k } as Action, current: false,
    }];
  });
}

/** Everything the Units menu offers: the four normal units, then the special ones. */
function unitItems(g: GameState, cap: number): { normal: MenuItem[]; special: MenuItem[] } {
  const h = g.hand?.cap === cap && g.hand.kind === 'unit' ? g.hand : null;
  const normal = [1, 2, 3, 4].map((n) => ({
    icon: iconSvg('unit', n), name: UNIT_NAMES[n], info: `Strength ${n} · Wage ${WAGES[n]}`,
    cost: n * PEASANT_COST, action: { t: 'buyUnit', cap, strength: n } as Action, current: !!h && !h.special && h.strength === n,
  }));
  const special = SPECIAL_ORDER.map((k) => ({
    icon: iconSvg('unit', 1, k), name: SPECIALS[k].name, info: `${SPECIAL_INFO[k]} · Wage ${SPECIALS[k].wage}`,
    cost: SPECIALS[k].cost, action: { t: 'hire', cap, kind: k } as Action, current: h?.special === k,
  }));
  return { normal, special };
}

function buildItems(g: GameState, cap: number): MenuItem[] {
  const held = g.hand?.cap === cap && g.hand.kind !== 'unit' ? g.hand.kind : null;
  const info: Record<Building, string> = {
    hut: `+${HUT_INCOME} income · Next to capital or a hut`,
    tower: `Defence ${TOWER_DEFENCE}`,
    castle: `Defence ${CASTLE_DEFENCE}`,
  };
  return (['hut', 'tower', 'castle'] as Building[]).map((k) => ({
    icon: iconSvg(k), name: k[0].toUpperCase() + k.slice(1), info: info[k],
    cost: held === k ? g.hand!.cost ?? buildCost(g, cap, k) : buildCost(g, cap, k),
    action: { t: 'build', cap, kind: k } as Action, current: held === k,
  }));
}

/**
 * Two buttons, Units and Buildings. Each opens a small menu listing what can be bought,
 * with its price; picking one puts it in hand. While something is held, its button shows
 * it (what a tap on the map places), and opening the menu again swaps it for something else.
 */
function renderPanel() {
  const g = game!;
  const terr = isHumanTurn() ? selectedTerritory() : [];
  const cap = terr.find((i) => g.tiles[i].feature === 'capital');
  if (cap === undefined) buyMenu = null;
  const h = g.hand;
  const unit = h?.kind === 'unit' ? h : null;
  const building = h && h.kind !== 'unit' ? h : null;
  const face = (icon: string, held: boolean, label: string, cost: number) =>
    `${icon}${held ? `<span class="cost">${cost}</span>` : `<span class="label">${label}</span>`}<span class="caret">▾</span>`;
  panel.innerHTML = `
    <button id="buy-unit" class="buy ${unit ? 'holding' : ''} ${buyMenu === 'unit' ? 'open' : ''}" aria-haspopup="menu" aria-expanded="${buyMenu === 'unit'}">
      ${face(iconSvg('unit', unit?.strength ?? 1, unit?.special), !!unit, 'Units', unit ? handValue(unit) : 0)}</button>
    <button id="buy-building" class="buy ${building ? 'holding' : ''} ${buyMenu === 'build' ? 'open' : ''}" aria-haspopup="menu" aria-expanded="${buyMenu === 'build'}">
      ${face(iconSvg(building ? (building.kind as Building) : 'hut'), !!building, 'Buildings', building?.cost ?? 0)}</button>`;
  const bu = $('buy-unit') as HTMLButtonElement;
  const bb = $('buy-building') as HTMLButtonElement;
  if (cap === undefined) {
    bu.disabled = bb.disabled = true;
    return;
  }
  bu.onclick = () => openBuyMenu('unit', cap);
  bb.onclick = () => openBuyMenu('build', cap);
  if (!buyMenu) return;

  const row = (it: MenuItem, k: number) => buyDetails ? `
    <button class="item ${it.current ? 'current' : ''}" role="menuitem" data-k="${k}" ${!it.current && !isLegal(g, it.action) ? 'disabled' : ''}>
      ${it.icon}<span class="txt"><b>${it.name}</b><small>${it.info}</small></span><span class="cost">${it.cost}</span></button>` : `
    <button class="chip ${it.current ? 'current' : ''}" role="menuitem" data-k="${k}" aria-label="${it.name}, ${it.cost}" title="${it.name} · ${it.info}" ${!it.current && !isLegal(g, it.action) ? 'disabled' : ''}>
      ${it.icon}<span class="cost">${it.cost}</span></button>`;
  // Groups of items, each with a heading in the detailed list (a thin divider in the compact one).
  const groups: { title: string; items: MenuItem[] }[] = [];
  if (buyMenu === 'unit') {
    const { normal, special } = unitItems(g, cap);
    const multi = isMulti(g);
    const ups = multi ? upgradeItems(g) : [];
    if (ups.length) groups.push({ title: 'Upgrade the selected unit', items: ups });
    groups.push({ title: ups.length ? 'Buy' : '', items: normal });
    if (multi) groups.push({ title: 'Special units · never merge', items: special });
  } else groups.push({ title: '', items: buildItems(g, cap) });
  const items = groups.flatMap((gr) => gr.items);
  let k = 0;
  const body = groups.map((gr) => {
    const rows = gr.items.map((it) => row(it, k++)).join('');
    return buyDetails
      ? (gr.title ? `<div class="sep">${gr.title}</div>` : '') + rows
      : `<div class="chips">${rows}</div>`;
  }).join('');
  const title = buyMenu === 'unit' ? 'Units' : 'Buildings';
  const html = buyDetails
    ? `<div class="menu-head"><b>${title}</b><button class="toggle" aria-label="Show icons only" title="Show icons only">${COLLAPSE_ICON}</button></div>${body}`
    : `<div class="compact">${body}<button class="toggle" aria-label="Show details" title="Show details">${EXPAND_ICON}</button></div>`;
  const menu = document.createElement('div');
  menu.id = 'buy-menu';
  menu.className = `${buyMenu} ${buyDetails ? 'details' : 'compact'}`;
  menu.setAttribute('role', 'menu');
  menu.innerHTML = html;
  panel.append(menu);
  menu.querySelector<HTMLButtonElement>('.toggle')!.onclick = () => {
    buyDetails = !buyDetails;
    renderPanel();
  };
  menu.querySelectorAll<HTMLButtonElement>('.item, .chip').forEach((b) => {
    b.onclick = () => {
      const it = items[+b.dataset.k!];
      buyMenu = null;
      autoPicked = false;
      if (it.current) renderPanel();
      else dispatch(it.action);
    };
  });
}

function renderAiBanner() {
  document.getElementById('ai-banner')?.remove();
  if (!game || isHumanTurn() || game.winner !== null) return;
  const b = document.createElement('div');
  b.id = 'ai-banner';
  b.innerHTML = `<span>${esc(game.players[game.current].name)} is playing…</span><button>${fastForward ? '▶▶ Fast' : '▶▶'}</button>`;
  b.querySelector('button')!.onclick = () => {
    fastForward = !fastForward;
    renderAiBanner();
  };
  wrap.appendChild(b);
}

// ------------------------------------------------------------------ camera

function fit() {
  if (!game) return;
  const [bw, bh] = boardSize(game.w, game.h, S);
  const r = wrap.getBoundingClientRect();
  cam.scale = Math.min(r.width / bw, r.height / bh) * 0.97;
  cam.tx = (r.width - bw * cam.scale) / 2;
  cam.ty = (r.height - bh * cam.scale) / 2;
  applyCam();
}

function zoomAt(x: number, y: number, factor: number) {
  const r = wrap.getBoundingClientRect();
  const [bw, bh] = boardSize(game!.w, game!.h, S);
  const min = Math.min(r.width / bw, r.height / bh) * 0.9;
  const ns = Math.min(Math.max(cam.scale * factor, min), min * 4);
  const k = ns / cam.scale;
  cam.tx = x - (x - cam.tx) * k;
  cam.ty = y - (y - cam.ty) * k;
  cam.scale = ns;
  applyCam();
}

function tileAt(clientX: number, clientY: number): number | null {
  if (!game) return null;
  const r = wrap.getBoundingClientRect();
  const bx = (clientX - r.left - cam.tx) / cam.scale;
  const by = (clientY - r.top - cam.ty) / cam.scale;
  let best: number | null = null;
  let bd = S * S;
  game.tiles.forEach((t, i) => {
    if (!t.land) return;
    const [x, y] = hexCenter(i, game!.w, S);
    const d = (x - bx) ** 2 + (y - by) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

// ------------------------------------------------------------------ input

const pointers = new Map<number, { x: number; y: number }>();
let gesture: { x: number; y: number; tx: number; ty: number; moved: boolean; multi: boolean; dist: number; scale: number } | null = null;
let pressTimer: number | undefined;

wrap.addEventListener('pointerdown', (e) => {
  if ((e.target as HTMLElement).closest('#ai-banner')) return;
  try {
    wrap.setPointerCapture(e.pointerId);
  } catch {
    /* pointer already gone */
  }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) {
    gesture = { x: e.clientX, y: e.clientY, tx: cam.tx, ty: cam.ty, moved: false, multi: false, dist: 0, scale: cam.scale };
    clearTimeout(pressTimer);
    pressTimer = window.setTimeout(() => {
      if (gesture && !gesture.moved && !gesture.multi) {
        gesture.moved = true; // swallow the tap
        longPress(e.clientX, e.clientY);
      }
    }, 480);
  } else if (pointers.size === 2 && gesture) {
    const [a, b] = [...pointers.values()];
    gesture.multi = true;
    gesture.dist = Math.hypot(a.x - b.x, a.y - b.y);
    gesture.scale = cam.scale;
    clearTimeout(pressTimer);
  }
});

wrap.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  const prev = pointers.get(e.pointerId)!;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const r = wrap.getBoundingClientRect();
    zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, dist / gesture.dist);
    gesture.dist = dist;
    // Pan with the midpoint too.
    cam.tx += (e.clientX - prev.x) / 2;
    cam.ty += (e.clientY - prev.y) / 2;
    applyCam();
    return;
  }
  if (!gesture.moved && Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > 10) gesture.moved = true;
  if (gesture.moved && !gesture.multi) {
    cam.tx = gesture.tx + e.clientX - gesture.x;
    cam.ty = gesture.ty + e.clientY - gesture.y;
    applyCam();
  }
});

function endPointer(e: PointerEvent) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  clearTimeout(pressTimer);
  if (pointers.size === 0 && gesture) {
    if (!gesture.moved && !gesture.multi && e.type === 'pointerup') tap(e.clientX, e.clientY);
    gesture = null;
  } else if (pointers.size === 1 && gesture) {
    // Continue as a pan from the remaining finger.
    const [p] = [...pointers.values()];
    Object.assign(gesture, { x: p.x, y: p.y, tx: cam.tx, ty: cam.ty, moved: true });
  }
}
wrap.addEventListener('pointerup', endPointer);
wrap.addEventListener('pointercancel', endPointer);
wrap.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = wrap.getBoundingClientRect();
  zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.12 : 1 / 1.12);
}, { passive: false });
wrap.addEventListener('contextmenu', (e) => e.preventDefault());

/** What each special ground does, in a few words. */
const TERRAIN_INFO: Record<Terrain, string> = {
  fort: `+${FORT_BONUS} defence to what's on it`,
  field: `+${FIELD_INCOME} income, +${FIELD_HUT_INCOME} more with a hut`,
  mine: `+${MINE_INCOME} income with a unit on it`,
};

/** Name of a tile owner; unclaimed land has none. */
const ownerName = (o: number) => (o < 0 ? 'Unclaimed' : game!.players[o].name);

function longPress(x: number, y: number) {
  const i = tileAt(x, y);
  if (i === null || !game) return;
  const t = game.tiles[i];
  const what = t.unit ? (t.special ? SPECIALS[t.special].name : UNIT_NAMES[t.unit]) + (t.acted ? ' (done)' : '')
    : t.feature ? t.feature[0].toUpperCase() + t.feature.slice(1) : 'Empty';
  const extra = t.feature === 'capital' && t.owner === game.current ? ` · 💰 ${t.money}` : '';
  const ground = t.terrain ? ` · ${TERRAIN_NAMES[t.terrain]} (${TERRAIN_INFO[t.terrain]})` : '';
  toast(`${ownerName(t.owner)}: ${what}${extra}${ground} · Defence ${defence(game, i)}`, 3000);
  buzz(10);
}

function tap(x: number, y: number) {
  if (!game || !isHumanTurn()) return;
  const i = tileAt(x, y);
  const g = game;
  if (buyMenu) {
    // With a menu open, a tap on a marked tile places what is held (the default pick,
    // say); any other tap just closes the menu, handing back an untouched default pick.
    if (g.hand && i !== null && handTargets(g).has(i)) {
      buyMenu = null;
      autoPicked = false;
      dispatch({ t: 'place', to: i });
    } else closeBuyMenuByUser();
    return;
  }

  // Holding a bought unit or building: place it on a marked tile; a tap outside
  // its territory (water, enemy land, another territory) cancels the purchase.
  if (g.hand) {
    if (i !== null && handTargets(g).has(i)) dispatch({ t: 'place', to: i });
    else if (i === null || !territoryOf(g, g.hand.cap).includes(i)) dispatch({ t: 'cancelHand' });
    else toast(g.hand.kind === 'unit' ? 'Not strong enough or out of reach' : g.hand.kind === 'hut' ? 'Huts go on empty tiles or graves next to the capital or another hut' : g.hand.kind === 'tower' ? 'Towers go on empty tiles or graves in this territory' : 'Castles go on empty tiles, graves or towers in this territory');
    return;
  }

  if (i === null) {
    selectedUnit = null;
    render();
    return;
  }
  const t = g.tiles[i];
  const mine = t.owner === g.current;

  if (selectedUnit !== null) {
    if (i === selectedUnit) {
      selectedUnit = null;
      render();
      return;
    }
    const targets = targetsFrom(g, selectedUnit);
    if (targets.has(i)) {
      dispatch({ t: 'move', from: selectedUnit, to: i });
      return;
    }
    if (!mine) {
      toast(`Defence ${defence(g, i)} — needs strength ${defence(g, i) + 1}`);
      return;
    }
  }

  if (mine && t.unit && !t.acted) {
    selectedUnit = i;
    anchor = i;
  } else if (mine) {
    selectedUnit = null;
    anchor = i;
    if (territoryOf(g, i).length === 1 && t.unit) toast('No capital here — this unit starves next turn unless it links up');
  } else {
    selectedUnit = null;
    toast(`${ownerName(t.owner)} · defence ${defence(g, i)}`);
  }
  render();
}

// ------------------------------------------------------------------ actions

function dispatch(a: Action) {
  if (!game) return;
  const before = game;
  const after = apply(game, a);
  if (after === before) return;
  if (game.players[game.current].human && a.t !== 'endTurn') history.push(before);
  game = after;

  if (a.t === 'move' || a.t === 'place') {
    const kind = a.t === 'move' ? targetsFrom(before, a.from).get(a.to) : handTargets(before).get(a.to);
    if (kind === 'attack' || kind === 'shoot') buzz(25);
    selectedUnit = null;
    anchor = a.to;
    // Keep the unit selected if it can still act (moved or merged inside its territory).
    if (kind === 'move' || kind === 'merge') {
      if (targetsFrom(game, a.to).size) selectedUnit = a.to;
    }
  }
  save();
  if (a.t === 'endTurn') onTurnStart();
  else if (game.winner !== null) showGameOver();
  else render();
}

function undo() {
  if (!history.length) return;
  game = history.pop()!;
  selectedUnit = null;
  autoPicked = false;
  save();
  render();
}

function endTurn() {
  if (!game || !isHumanTurn()) return;
  dispatch({ t: 'endTurn' });
}

/** True while the current player still has a unit that can act or money for a peasant. */
function hasMovesLeft(g: GameState): boolean {
  return idleUnits(g).length > 0
    || allTerritories(g, g.current).some((t) => t.cap >= 0 && g.tiles[t.cap].money >= PEASANT_COST);
}

function onTurnStart() {
  history = [];
  toastEl.hidden = true;
  selectedUnit = null;
  anchor = null;
  const g = game!;
  if (g.winner !== null) {
    render();
    showGameOver();
    return;
  }
  if (!g.players[g.current].human) {
    render();
    runAi();
    return;
  }
  // Pre-select the richest territory.
  const terrs = allTerritories(g, g.current).filter((t) => t.cap >= 0);
  terrs.sort((a, b) => g.tiles[b.cap].money - g.tiles[a.cap].money);
  anchor = terrs[0]?.cap ?? null;
  if (humans() >= 2) showHandoff();
  else render();
}

function runAi() {
  clearTimeout(aiTimer);
  let steps = 0;
  const step = () => {
    if (!game || game.players[game.current].human || game.winner !== null) return;
    let a = nextAction(game);
    if (++steps > 300) a = { t: 'endTurn' };
    const before = game;
    game = apply(game, a);
    if (game === before && a.t !== 'endTurn') game = apply(game, { t: 'endTurn' });
    save();
    if (a.t === 'endTurn' || game.current !== before.current) {
      onTurnStart();
      return;
    }
    if (game.winner !== null) {
      render();
      showGameOver();
      return;
    }
    const speed = aiSpeed();
    if (speed.step > 0) render();
    aiTimer = window.setTimeout(step, speed.step);
  };
  aiTimer = window.setTimeout(step, aiSpeed().start);
}

/** The ▶▶ button on the AI banner jumps to lightspeed for the rest of the session's AI turns. */
function aiSpeed() {
  return AI_SPEEDS[fastForward ? 3 : settings.aiSpeed];
}

// ------------------------------------------------------------------ overlays

/** An open buy menu would sit above the overlay, so close it first. */
function closeBuyMenu() {
  if (!buyMenu) return;
  buyMenu = null;
  if (game) renderPanel();
}

function showOverlay(html: string) {
  closeBuyMenu();
  overlay.classList.remove('full');
  overlay.innerHTML = `<div class="card">${html}</div>`;
  overlay.hidden = false;
}

/** A screen that fills the whole display instead of a centred card. */
function showFullScreen(html: string) {
  closeBuyMenu();
  overlay.classList.add('full');
  overlay.innerHTML = html;
  overlay.hidden = false;
  overlay.scrollTop = 0;
}
const hideOverlay = () => (overlay.hidden = true);

type SeatKind = 'human' | AiLevel | 'off';
const SEAT_LABEL: Record<SeatKind, string> = { human: 'Human', easy: 'AI · Easy', normal: 'AI · Normal', hard: 'AI · Hard', veryhard: 'AI · Very hard', off: 'Off' };
const setup = { seats: ['human', 'normal', 'normal', 'normal', 'normal', 'normal'] as SeatKind[] };

function showSetup() {
  clearTimeout(aiTimer);
  // A newer version came out while a game was running: take it now, before the next game starts.
  if (updateReady) { reloadFor(newVersion); return; }
  const seats = setup.seats.map((k, p) => `
    <div class="seat">
      <span class="swatch" style="background:${settings.tribes[p].color}"></span>
      <span class="name">${esc(settings.tribes[p].name)}</span>
      <button data-seat="${p}" class="${k === 'human' || k === 'off' ? k : `ai ${k}`}" aria-haspopup="menu">${SEAT_LABEL[k]}<span class="caret">▾</span></button>
    </div>`).join('');
  showFullScreen(`
    <div class="start">
      <header class="start-hero">
        <button id="start-menu" class="icon-btn start-menu-btn" aria-label="Menu">☰</button>
        <button id="app-icon" class="app-icon-btn" aria-label="About">${appIconSvg()}</button>
        <h1>Project Slay + Defend</h1>
        <div class="sub">Conquer the island, hex by hex.</div>
      </header>
      <section class="start-sheet">
        <div class="label">Players</div>
        <div class="seats">${seats}</div>
        <div class="start-actions">
          <div class="opts-head">
            <span class="label">Game settings</span>
            <button id="opts-reset" class="opts-reset">Reset</button>
          </div>
          <div id="opts-summary" class="opts">${optionsSummary()}</div>
          <button id="start" class="primary">Start game</button>
        </div>
      </section>
    </div>`);
  $('app-icon').onclick = () => showAbout(showSetup);
  $('start-menu').onclick = showStartMenu;
  $('opts-reset').onclick = () => {
    settings.game = { ...DEFAULT_OPTIONS };
    saveSettings(settings);
    showSetup();
  };
  wireOptions();
  overlay.querySelectorAll<HTMLButtonElement>('[data-seat]').forEach((b) => (b.onclick = () => showSeatPicker(b, +b.dataset.seat!)));
  $('start').onclick = () => {
    const seats = setup.seats
      .map((k, tribe) => ({ k, tribe }))
      .filter(({ k }) => k !== 'off')
      .map(({ k, tribe }) => (k === 'human' ? { human: true, tribe } : { human: false, tribe, ai: k as AiLevel }));
    game = newGame(seats, settings.game, (Math.random() * 2 ** 31) | 0, settings.tribes);
    hideOverlay();
    fit();
    onTurnStart();
  };
}

const cap1 = (t: string) => t[0].toUpperCase() + t.slice(1);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const regionsLabel = (r: number) => (r === 0 ? 'Scattered' : `${r} region${r === 1 ? '' : 's'} per tribe`);

type SliderKey = 'trees' | 'startMoney' | 'regions' | 'neutral' | 'specialTiles';

/**
 * Game-settings sliders. Positions 0..max (in `step`s) are numbers; one extra
 * step past `max` means "random", rolled when the game starts.
 */
function sliderDefs(o: GameOptions): Record<SliderKey, { label: string; max: number; step: number; scale: number; fmt: (v: number) => string }> {
  return {
    trees: { label: 'Tree density', max: 80, step: 5, scale: 100, fmt: pct },
    startMoney: { label: 'Start money per region', max: 30, step: 1, scale: 1, fmt: (v) => `${v} coins` },
    regions: { label: 'Starting regions', max: o.size === 'random' ? MAX_REGIONS_ANY : MAX_REGIONS[o.size], step: 1, scale: 1, fmt: regionsLabel },
    neutral: { label: 'Unclaimed land', max: 75, step: 5, scale: 100, fmt: pct },
    specialTiles: { label: 'Special tiles', max: TILE_AMOUNTS.length - 1, step: 1, scale: 1, fmt: (v) => TILE_AMOUNTS[v].name },
  };
}

const showValue = (v: OrRandom, fmt: (v: number) => string) => (v === 'random' ? 'Random' : fmt(v));

/** How many of `n` marks to light for value v of max: none only at 0, all only at max. */
const marks = (v: number, max: number, n = 5) => (v <= 0 ? 0 : Math.max(1, Math.min(n, Math.round((v / max) * n))));

/**
 * The game options as a small picture grid under Game settings on the start screen:
 * trees, coins and hexes lit to show each amount, with the exact value in small print.
 */
function optionsSummary(): string {
  const o = settings.game;
  const dice = '<span class="dice">🎲</span>';
  const row = (lit: number, n: number, glyph: (on: boolean, k: number) => string) =>
    Array.from({ length: n }, (_, k) => glyph(k < lit, k)).join('');
  const color = (k: number) => settings.tribes[k % settings.tribes.length].color;
  const cell = (key: OptKey, label: string, pic: string, value: string) =>
    `<button data-opt="${key}" aria-haspopup="dialog" aria-label="${label}: ${value}"><span class="k">${label}</span><span class="v">${pic}<small>${value}</small></span></button>`;
  const rnd = (key: OptKey, label: string) => cell(key, label, dice, 'Random');
  const sizes = ['small', 'medium', 'large', 'huge'];
  const cells = [
    cell('rules', 'Rules', o.rules === 'classic' ? iconSvg('unit', 1) : iconSvg('unit', 1) + iconSvg('unit', 1, 'scout'), RULESET_NAMES[o.rules]),
    o.size === 'random' ? rnd('size', 'Map')
      : cell('size', 'Map', row(sizes.indexOf(o.size) + 1, 4, (on) => meterGlyph('hex', on, '#cfe3a3')), cap1(o.size)),
    o.trees === 'random' ? rnd('trees', 'Trees') : cell('trees', 'Trees', row(marks(o.trees, 0.8), 5, (on) => meterGlyph('tree', on)), pct(o.trees)),
    o.startMoney === 'random' ? rnd('startMoney', 'Start money')
      : cell('startMoney', 'Start money', row(marks(o.startMoney, 30), 5, (on) => meterGlyph('coin', on)), `${o.startMoney}`),
    o.regions === 'random' ? rnd('regions', 'Regions per tribe')
      : o.regions === 0 ? cell('regions', 'Regions per tribe', row(0, 3, (on) => meterGlyph('hex', on)), 'Scattered')
      : cell('regions', 'Regions per tribe', row(o.regions, o.regions, () => meterGlyph('hex', true, color(0))), `${o.regions}`),
    o.neutral === 'random' ? rnd('neutral', 'Unclaimed land')
      : cell('neutral', 'Unclaimed land', row(5 - marks(o.neutral, 0.75, 4), 5, (on, k) => meterGlyph('hex', true, on ? color(k) : '#b9b4a6')), pct(o.neutral)),
    o.specialTiles === 'random' ? rnd('specialTiles', 'Special tiles')
      : cell('specialTiles', 'Special tiles', TERRAIN_KINDS.map((t, k) => `<span class="${k < +o.specialTiles ? '' : 'off'}">${terrainIconSvg(t)}</span>`).join(''), TILE_AMOUNTS[+o.specialTiles].name),
  ];
  return cells.join('');
}

type OptKey = 'rules' | 'size' | SliderKey;

/**
 * A small popup next to `anchor` (below it, or above when there is no room), closed by a
 * tap outside it. Returns the popup element.
 */
function popover(anchor: HTMLElement, html: string, cls: string): HTMLElement {
  overlay.querySelector('.popover-backdrop')?.remove();
  const back = document.createElement('div');
  back.className = 'popover-backdrop';
  back.innerHTML = `<div class="${cls}">${html}</div>`;
  overlay.append(back);
  const pop = back.firstElementChild as HTMLElement;
  const r = anchor.getBoundingClientRect();
  const h = pop.offsetHeight;
  const w = pop.offsetWidth;
  const top = r.bottom + 4 + h > innerHeight - 8 ? r.top - 4 - h : r.bottom + 4;
  pop.style.top = `${Math.max(8, top)}px`;
  pop.style.left = `${Math.min(innerWidth - 8 - w, Math.max(8, cls === 'seat-picker' ? r.right - w : r.left + r.width / 2 - w / 2))}px`;
  back.onclick = (e) => { if (e.target === back) back.remove(); };
  return pop;
}

/** Each cell of the settings grid opens a popup to change that one setting. */
function wireOptions() {
  overlay.querySelectorAll<HTMLButtonElement>('[data-opt]').forEach((b) => (b.onclick = () => showOptionPicker(b, b.dataset.opt as OptKey)));
}

/** Redraws the settings grid after a change made in a popup that stays open. */
function refreshOptions() {
  const grid = document.getElementById('opts-summary');
  if (!grid) return;
  grid.innerHTML = optionsSummary();
  wireOptions();
}

const RULES_INFO: Record<Ruleset, string> = {
  classic: 'The original game: peasant to knight, every unit moves 4 tiles.',
  multi: 'Adds scouts, raiders, guards, archers and catapults, and upgrades. Peasants and militia move only 3 tiles, trees spread a bit slower.',
};

/** The popup for one setting: buttons for rules and map size, a slider for the rest. */
function showOptionPicker(anchor: HTMLElement, key: OptKey) {
  const o = settings.game;
  const commit = () => saveSettings(settings);
  if (key === 'rules') {
    const pop = popover(anchor, `<div class="pop-title">Rules</div>` + (['classic', 'multi'] as Ruleset[]).map((r) => `
      <button data-v="${r}" class="choice ${o.rules === r ? 'on' : ''}"><b>${RULESET_NAMES[r]}</b><small>${RULES_INFO[r]}</small></button>`).join(''), 'opt-pop');
    pop.querySelectorAll<HTMLButtonElement>('[data-v]').forEach((b) => (b.onclick = () => {
      o.rules = b.dataset.v as Ruleset;
      commit();
      showSetup();
    }));
    return;
  }
  if (key === 'size') {
    const sizes = (['small', 'medium', 'large', 'huge', 'random'] as GameOptions['size'][]).map((z) => z === 'random'
      ? `<button data-v="random" class="dice ${o.size === z ? 'on' : ''}" aria-label="Random">🎲</button>`
      : `<button data-v="${z}" class="${o.size === z ? 'on' : ''}">${cap1(z)}</button>`).join('');
    const pop = popover(anchor, `<div class="pop-title">Map size</div><div class="seg">${sizes}</div>`, 'opt-pop');
    pop.querySelectorAll<HTMLButtonElement>('[data-v]').forEach((b) => (b.onclick = () => {
      o.size = b.dataset.v as GameOptions['size'];
      if (o.regions !== 'random' && o.size !== 'random') o.regions = Math.min(o.regions, MAX_REGIONS[o.size]);
      commit();
      showSetup();
    }));
    return;
  }
  const d = sliderDefs(o)[key];
  const v = o[key];
  const pos = v === 'random' ? d.max + d.step : Math.round(v * d.scale);
  const pop = popover(anchor, `
    <label class="slider"><span>${d.label}</span><b class="pop-val">${showValue(v, d.fmt)}</b>
      <input type="range" min="0" max="${d.max + d.step}" step="${d.step}" value="${pos}"></label>
    <div class="hint">Far right = 🎲 random, rolled when the game starts.${key === 'regions' ? ' 0 = tiles scattered at random.' : ''}</div>`, 'opt-pop');
  const input = pop.querySelector('input')!;
  input.oninput = () => {
    const nv: OrRandom = +input.value > d.max ? 'random' : +input.value / d.scale;
    o[key] = nv;
    pop.querySelector('.pop-val')!.textContent = showValue(nv, d.fmt);
    commit();
    refreshOptions();
  };
}

/** A small menu next to a seat's button to pick Human, an AI level or Off in one tap. */
function showSeatPicker(btn: HTMLElement, p: number) {
  const order: SeatKind[] = p < 2 ? ['human', 'easy', 'normal', 'hard', 'veryhard'] : ['human', 'easy', 'normal', 'hard', 'veryhard', 'off'];
  const menu = popover(btn, order.map((k) => `
    <button role="menuitemradio" aria-checked="${setup.seats[p] === k}" data-k="${k}" class="${k === 'human' || k === 'off' ? k : `ai ${k}`} ${setup.seats[p] === k ? 'current' : ''}">${SEAT_LABEL[k]}</button>`).join(''), 'seat-picker');
  menu.setAttribute('role', 'menu');
  menu.querySelectorAll<HTMLButtonElement>('button').forEach((b) => (b.onclick = () => {
    setup.seats[p] = b.dataset.k as SeatKind;
    showSetup();
  }));
  menu.querySelector<HTMLButtonElement>('.current')?.focus();
}

// ------------------------------------------------------------------ about + install

/** Chrome/Edge/Android hand us this event when the page can be installed. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let installPrompt: InstallPrompt | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e as InstallPrompt;
});
window.addEventListener('appinstalled', () => (installPrompt = null));

const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const isIos = () => !/android/i.test(navigator.userAgent)
  && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

const LIVE_URL = 'https://aendu.github.io/slay-defend/';
const SHARE_ICON = '<svg viewBox="0 0 24 24" class="ui-icon" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** Shares a link to the game (the beta's own link on the beta), or copies it where sharing isn't offered (the button says so). */
async function shareApp() {
  const url = location.hostname.endsWith('github.io') ? location.origin + location.pathname : LIVE_URL;
  const data = { title: 'Slay + Defend', text: 'Grow your territory, pay your army and take the whole island.', url };
  if (navigator.share) {
    try { await navigator.share(data); } catch { /* closed by the user */ }
    return;
  }
  const label = document.querySelector('#about-share span');
  const say = (text: string, ms: number) => {
    if (!label) return;
    label.textContent = text;
    setTimeout(() => (label.textContent = 'Share app'), ms);
  };
  try {
    await navigator.clipboard.writeText(url);
    say('Link copied', 2000);
  } catch {
    say(url, 6000);
  }
}

function showAbout(back: () => void) {
  const installed = isStandalone();
  showOverlay(`
    <div class="about">
      <button id="about-close" class="icon-btn close-x about-x" aria-label="Close">✕</button>
      ${appIconSvg()}
      <h2>Project Slay + Defend</h2>
      <div class="version">Version ${__APP_VERSION__}</div>
      <p>A small strategy game for your phone: grow your territory, pay your army and take the whole island.</p>
      <a href="#" id="about-rules" class="link">How to play</a>
      <div id="install-help" class="hint" hidden></div>
      <div class="stack">
        <button id="install" class="primary" ${installed ? 'disabled' : ''}>${installed ? 'Installed on this device' : 'Install as app'}</button>
        <button id="about-share" class="share-btn">${SHARE_ICON}<span>Share app</span></button>
      </div>
      <p class="made">Made with love by Kramer Künstler</p>
    </div>`);
  $('about-rules').onclick = (e) => {
    e.preventDefault();
    showHowTo(() => showAbout(back));
  };
  $('about-close').onclick = back;
  $('about-share').onclick = shareApp;
  $('install').onclick = async () => {
    const help = $('install-help');
    if (installPrompt) {
      const p = installPrompt;
      installPrompt = null;
      await p.prompt();
      const { outcome } = await p.userChoice;
      if (outcome === 'accepted') return showAbout(back);
      installPrompt = p;
      return;
    }
    help.hidden = false;
    help.innerHTML = isIos()
      ? 'In Safari, tap <b>Share</b> and then <b>Add to Home Screen</b>.'
      : 'Open your browser menu <b>⋮</b> and choose <b>Install app</b> or <b>Add to Home screen</b>.';
  };
}

/** The tutorial videos in public/tutorial/, recorded with tutorial/record.html. */
const TUTORIAL = [
  { file: '1-goal', title: 'The goal', text: 'Clans, territories, capitals and coins.' },
  { file: '2-buy', title: 'Buy units and buildings', text: 'Peasants, huts and towers from the Units and Buildings menus.' },
  { file: '3-move', title: 'Move, merge, clear trees', text: 'Walk through your land, merge units and chop trees.' },
  { file: '4-attack', title: 'Attack and defend', text: 'Red dots, defence and why you must be stronger.' },
  { file: '5-turns', title: 'Turns, wages and trees', text: 'Income, wages, graves and growing trees.' },
];

/** How to play: five short videos, and a link to the detailed rules. */
function showHowTo(back: () => void) {
  showFullScreen(`
    <div class="page">
    <header class="page-head">
      <h2>How to play</h2>
      <button id="back" class="icon-btn close-x" aria-label="Close">✕</button>
    </header>
    <div class="page-body howto">
      <p>Five short videos show everything you need for your first game.</p>
      <ol class="tutorial">
        ${TUTORIAL.map((v, k) => `
        <li>
          <h3>${k + 1}. ${v.title}</h3>
          <p class="hint">${v.text}</p>
          <div class="video">
            <video src="./tutorial/${v.file}.mp4" poster="./tutorial/${v.file}.jpg" controls playsinline preload="none"></video>
            <p class="offline" hidden>The videos need an internet connection.</p>
          </div>
        </li>`).join('')}
      </ol>
      <button id="detailed-rules" class="wide">Detailed rules ›</button>
    </div>
    </div>`);
  const videos = [...document.querySelectorAll<HTMLVideoElement>('.tutorial video')];
  for (const v of videos) {
    // Only one video plays at a time.
    v.addEventListener('play', () => videos.forEach((o) => o !== v && o.pause()));
    v.addEventListener('error', () => {
      v.hidden = true;
      (v.nextElementSibling as HTMLElement).hidden = false;
    });
  }
  $('back').onclick = back;
  $('detailed-rules').onclick = () => showRules(() => showHowTo(back));
}

function showRules(back: () => void) {
  showFullScreen(`
    <div class="page">
    <header class="page-head">
      <button id="back" class="icon-btn back-btn" aria-label="Back to How to play">‹</button>
      <h2>Detailed rules</h2>
    </header>
    <div class="rules page-body">
      <ul>
        <li>Win by owning the whole island.</li>
        <li>Connected tiles of your colour form a <b>territory</b>. Territories of 2+ tiles have a <b>capital</b> 🏠 that holds the money.</li>
        <li>Each turn a territory earns <b>+1 per tile</b> (trees earn nothing) and pays <b>wages</b> for its units. If it can't pay, all its units die.</li>
        <li>Tap a territory, then <b>Units</b> or <b>Buildings</b> to open a menu. A peasant (or a hut) is picked right away: tap a marked tile to place it, or choose something else from the menu. Closing the menu, or tapping a tile outside the territory, puts it back.</li>
        <li>A <b>hut</b> gives +${HUT_INCOME} income per round but no defence. Huts must be built next to your capital or another hut. The first hut in a territory costs ${HUT_BASE_COST}, each one already there adds ${HUT_COST_STEP}.</li>
        <li>Drop units onto each other to <b>merge</b> them into stronger ones.</li>
        <li>Tap a unit, then a tile with a <b>red dot</b> to attack. A tile is defended by the strongest unit, tower, castle or capital on it or next to it (same territory). You need to be <b>stronger</b> to take it.</li>
        <li>Each unit moves <b>once per turn</b>, up to <b>${MOVE_RANGE} tiles</b> through its own territory. Attacking or chopping a tree counts as that move. Merging does not: two unmoved units merge into one that can still move, but merging into a unit that already moved gives a unit that is done. Newly bought units are placed anywhere in the territory and can still move. Chopping a tree earns the territory <b>+${TREE_BONUS} coins</b>.</li>
        <li>Trees spread on your land at the start of your turn: pines inland (next to 2+ pines), palms along the coast (next to a palm). Units who die leave graves that grow into trees; you can build on a grave to clear it. A castle can also be built on top of a tower.</li>
        <li>Long-press any tile to see what it is and its defence. Pinch to zoom, drag to pan.</li>
      </ul>
      <h3>Special tiles</h3>
      <p class="hint">How many there are is set under Game settings on the start screen (tap Special tiles): none, few, some, a lot or random.</p>
      <ul>
        <li>${terrainIconSvg('fort')} A <b>fort</b> gives +${FORT_BONUS} defence to the unit or building on it (that also protects the tiles next to it).</li>
        <li>${terrainIconSvg('field')} A <b>field</b> earns +${FIELD_INCOME} income, and +${FIELD_HUT_INCOME} more with a hut on it. Under a tree it earns nothing.</li>
        <li>${terrainIconSvg('mine')} A <b>gold mine</b> earns +${MINE_INCOME} income while one of your units stands on it at the start of your turn.</li>
      </ul>
      <h3>Multi unit rules</h3>
      <p class="hint">Turn them on under Game settings on the start screen (tap Rules) before starting a game.</p>
      <ul>
        <li><b>Special units</b> are in the lower part of the Units menu. They never merge. A <b>scout</b> moves ${SPECIALS.scout.range} tiles. A <b>raider</b> also moves ${SPECIALS.raider.range} tiles and attacks at ${SPECIALS.raider.attack}, but defends only at ${SPECIALS.raider.defence}. A <b>guard</b> defends at ${SPECIALS.guard.defence} but can't attack and moves only ${SPECIALS.guard.range} tiles.</li>
        <li><b>Archers</b> and <b>catapults</b> shoot instead of attacking: an archer hits a unit or building up to ${SPECIALS.archer.shot} tiles away with strength ${SPECIALS.archer.attack}, a catapult up to ${SPECIALS.catapult.shot} tiles away with strength ${SPECIALS.catapult.attack}, over land and water. What is hit is destroyed (a unit leaves a grave), but the tile stays the enemy's. Shooting is the unit's move. Both defend at 0.</li>
        <li><b>Upgrades:</b> tap a unit, then open Units. A peasant can become a scout, guard or archer; a scout a raider; an archer a catapult. An upgrade costs about ${Math.round((UPGRADE_MARKUP - 1) * 100)}% more in total than buying the unit directly.</li>
        <li>Peasants and militia move only <b>${UNIT_RANGE[1]} tiles</b>.</li>
        <li>Trees spread only with a <b>3 in 4</b> chance per tile.</li>
      </ul>
      <table>
        <tr><th>Unit</th><th>Str.</th><th>Wage</th></tr>
        <tr><td>${iconSvg('unit', 1)} Peasant</td><td>1</td><td>${WAGES[1]}</td></tr>
        <tr><td>${iconSvg('unit', 2)} Militia</td><td>2</td><td>${WAGES[2]}</td></tr>
        <tr><td>${iconSvg('unit', 3)} Swordsman</td><td>3</td><td>${WAGES[3]}</td></tr>
        <tr><td>${iconSvg('unit', 4)} Knight</td><td>4</td><td>${WAGES[4]}</td></tr>
        ${SPECIAL_ORDER.map((k) => `<tr><td>${iconSvg('unit', 1, k)} ${SPECIALS[k].name} (${SPECIALS[k].cost})</td><td>${SPECIALS[k].attack || '–'} / ${SPECIALS[k].defence}</td><td>${SPECIALS[k].wage}</td></tr>`).join('')}
        <tr><td>${iconSvg('tower')} Tower (${TOWER_COST})</td><td>${TOWER_DEFENCE}</td><td>0</td></tr>
        <tr><td>${iconSvg('castle')} Castle (${CASTLE_COST})</td><td>${CASTLE_DEFENCE}</td><td>0</td></tr>
        <tr><td>${iconSvg('hut')} Hut (${HUT_BASE_COST}+)</td><td>0</td><td>+${HUT_INCOME}</td></tr>
        <tr><td>${iconSvg('capital')} Capital</td><td>1</td><td>—</td></tr>
      </table>
    </div>
    </div>`);
  $('back').onclick = back;
}

/** Copies tribe names and colours from settings onto the running game. */
function applyTribes() {
  if (!game) return;
  game.players.forEach((pl, i) => {
    const t = settings.tribes[pl.tribe ?? i];
    pl.name = t.name;
    pl.color = t.color;
  });
  save();
}

/** Tribe names and colours, tile patterns and AI speed. */
function showVisuals(back: () => void) {
  const rows = settings.tribes.map((t, i) => `
    <div class="seat">
      <input type="color" class="color-in" data-color="${i}" value="${t.color}" aria-label="Colour of tribe ${i + 1}">
      <input type="text" class="name-in" data-name="${i}" value="${esc(t.name)}" maxlength="12" aria-label="Name of tribe ${i + 1}">
    </div>`).join('');
  showOverlay(`
    <h2>Visuals</h2>
    <div class="label">Tribes</div>
    ${rows}
    <a href="#" id="set-reset" class="link small">Reset tribes to default</a>
    <div class="label">Tiles</div>
    <label class="toggle"><input type="checkbox" id="set-patterns" ${settings.patterns ? 'checked' : ''}>
      <span>Tile patterns <span class="hint">— helps tell tribes apart without colour</span></span></label>
    <div class="label">Gameplay</div>
    <label class="slider"><span>AI speed</span><b id="v-aispeed">${AI_SPEEDS[settings.aiSpeed].name}</b>
      <input type="range" id="set-aispeed" min="0" max="3" step="1" value="${settings.aiSpeed}"></label>
    <div class="stack">
      <button id="set-done" class="primary">Done</button>
    </div>`);
  const commit = () => {
    saveSettings(settings);
    applyTribes();
  };
  const sp = $('set-aispeed') as HTMLInputElement;
  sp.oninput = () => {
    settings.aiSpeed = +sp.value;
    $('v-aispeed').textContent = AI_SPEEDS[settings.aiSpeed].name;
    commit();
  };
  ($('set-patterns') as HTMLInputElement).onchange = (e) => {
    settings.patterns = (e.target as HTMLInputElement).checked;
    commit();
  };
  overlay.querySelectorAll<HTMLInputElement>('[data-color]').forEach((el) => (el.oninput = () => {
    settings.tribes[+el.dataset.color!].color = el.value;
    commit();
  }));
  overlay.querySelectorAll<HTMLInputElement>('[data-name]').forEach((el) => (el.oninput = () => {
    settings.tribes[+el.dataset.name!].name = el.value.trim() || defaultTribes()[+el.dataset.name!].name;
    commit();
  }));
  $('set-reset').onclick = (e) => {
    e.preventDefault();
    settings.tribes = defaultTribes();
    commit();
    showVisuals(back);
  };
  $('set-done').onclick = () => {
    if (back === showMenu) {
      hideOverlay();
      render();
    } else back();
  };
}

/** Next-turn income − wages of every clan, summed over its territories with a capital. */
function showClans() {
  const g = game!;
  const stats = g.players.map((pl, p) => {
    let inc = 0, wages = 0;
    for (const t of allTerritories(g, p)) {
      if (t.cap < 0) continue;
      inc += income(g, t.tiles);
      wages += upkeep(g, t.tiles);
    }
    return { pl, p, inc, wages, net: inc - wages };
  });
  // Highest net income first; knocked-out clans last.
  stats.sort((a, b) => Number(a.pl.out) - Number(b.pl.out) || b.net - a.net);
  const rows = stats.map(({ pl, p, inc, wages, net }) => {
    return `
      <div class="clan ${pl.out ? 'out' : ''} ${p === g.current ? 'current' : ''}">
        <span class="swatch" style="background:${pl.color}"></span>
        <span class="name">${esc(pl.name)}${pl.human ? '' : ` <span class="tag">AI ${pl.ai ?? 'normal'}</span>`}</span>
        ${pl.out ? '<span class="tag">out</span>' : `
        <span class="h-net ${net < 0 ? 'neg' : 'pos'}">${net < 0 ? '−' : '+'}${Math.abs(net)}</span>
        <span class="h-flow">+${inc} −${wages}</span>`}
      </div>`;
  }).join('');
  showOverlay(`
    <h2>Clans — next turn</h2>
    ${rows}
    <div class="stack"><button id="clans-close" class="primary">Close</button></div>`);
  $('clans-close').onclick = hideOverlay;
}

function showHandoff() {
  const pl = game!.players[game!.current];
  showOverlay(`
    <div class="center">
      <h2>Pass the device to</h2>
      <div class="big-swatch" style="background:${pl.color}"></div>
      <h1>${esc(pl.name)}</h1>
      <div class="stack"><button id="ready" class="primary">I'm ready</button></div>
    </div>`);
  $('ready').onclick = () => {
    hideOverlay();
    render();
  };
}

function showGameOver() {
  const g = game!;
  const w = g.players[g.winner!];
  localStorage.removeItem(SAVE_KEY);
  showOverlay(`
    <div class="center">
      <h2>${w.human ? '🏆 Victory!' : 'Game over'}</h2>
      <div class="big-swatch" style="background:${w.color}"></div>
      <p><b>${esc(w.name)}</b> ${w.human ? 'conquered' : 'took'} the island in ${g.turn} turns.</p>
      <div class="stack"><button id="again" class="primary">New game</button></div>
    </div>`);
  $('again').onclick = showSetup;
}

/** The ☰ menu on the start screen. */
function showStartMenu() {
  showOverlay(`
    <h2>Menu</h2>
    <div class="stack">
      <button id="sm-rules">How to play</button>
      <button id="sm-visuals">Visuals</button>
      <button id="sm-about">About</button>
      <button id="sm-close" class="primary">Close</button>
    </div>`);
  $('sm-rules').onclick = () => showHowTo(showSetup);
  $('sm-visuals').onclick = () => showVisuals(showSetup);
  $('sm-about').onclick = () => showAbout(showSetup);
  $('sm-close').onclick = showSetup;
}

function showMenu() {
  showOverlay(`
    <h2>Menu</h2>
    <div class="stack">
      <button id="resume" class="primary">Resume</button>
      <button id="m-rules">How to play</button>
      <button id="m-visuals">Visuals</button>
      <button id="m-fit">Reset zoom</button>
      <button id="m-new">Quit to main menu</button>
    </div>`);
  $('resume').onclick = hideOverlay;
  $('m-rules').onclick = () => showHowTo(showMenu);
  $('m-visuals').onclick = () => showVisuals(showMenu);
  $('m-fit').onclick = () => {
    hideOverlay();
    fit();
  };
  $('m-new').onclick = showSetup;
}

// ------------------------------------------------------------------ wiring

$('undo-btn').onclick = undo;
$('end-btn').onclick = endTurn;
$('menu-btn').onclick = showMenu;
$('player-chip').addEventListener('click', (e) => {
  if (game && (e.target as HTMLElement).closest('.swatch')) showClans();
});
// Refit only when the width changes (orientation), not when mobile browser bars slide.
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (Math.abs(window.innerWidth - lastWidth) > 40) fit();
  lastWidth = window.innerWidth;
});
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

// Offline support, installability and updates, only on the published site.
const published = import.meta.env.PROD && location.protocol.startsWith('http');
if (published && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

/**
 * Installed apps are resumed from memory rather than reloaded, so they never see a new version by
 * themselves. Each time the app is opened or comes back to the screen, compare the published
 * version.json with our own. On the start screen a newer version is loaded right away; during a
 * game it is loaded the next time the start screen opens.
 */
let newVersion = '';
function reloadFor(version: string) {
  sessionStorage.setItem('reloadedFor', version);
  location.reload();
}
async function checkForUpdate() {
  if (!published || !navigator.onLine) return;
  try {
    const res = await fetch('./version.json', { cache: 'no-store' });
    if (!res.ok) return;
    const { version } = (await res.json()) as { version?: string };
    if (!version || version === __APP_VERSION__) return;
    // Reload at most once per new version, so a stale copy can never cause a reload loop.
    if (sessionStorage.getItem('reloadedFor') === version) return;
    updateReady = true;
    newVersion = version;
    await navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
    if (!overlay.hidden && overlay.querySelector('.start')) reloadFor(version);
  } catch {
    // Offline or the file is missing: try again next time.
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkForUpdate();
});
window.addEventListener('pageshow', (e) => { if (e.persisted) checkForUpdate(); });
checkForUpdate();

showSetup();
