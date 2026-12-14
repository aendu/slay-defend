// The five tutorial videos shown on the How to play page. Each scene is a short scripted
// game on the same small island, filmed with stage.ts. Run with tutorial/vite.record.config.ts.
import { apply, cloneState, defence, handTargets, isLegal, targetsFrom, territoryOf } from '../src/game/rules';
import { Action, GameState, Tile, UNIT_NAMES, WAGES, PEASANT_COST, HUT_INCOME, TOWER_DEFENCE, CASTLE_DEFENCE, Building } from '../src/game/types';
import { buildCost } from '../src/game/rules';
import { PLAYER_COLORS, PLAYER_NAMES } from '../src/game/mapgen';
import {
  badges, banner, camera, card, clearRings, fingerHide, fingerTo, float, glide, holding, hudPulse, icon, MenuItem,
  openMenu, panelIcons, poster, px, record, ring, say, show, tapButton, tapItem, tapTile, turn, wait,
} from './stage';

// ---------------------------------------------------------------- the island

const ROWS = [
  '..AABB...',
  '.AAABBB..',
  '.AAAuBBB.',
  '..AAuCCB.',
  '.DDuCCC..',
  '.DDDCCC..',
  '..DD.CA..',
  '...D.....',
];
const W = ROWS[0].length;
const T = (c: number, r: number) => r * W + c;

type Put = [c: number, r: number, t: Partial<Tile>];
function island(puts: Put[], rows = ROWS): GameState {
  const tiles: Tile[] = rows.join('').split('').map((ch) => ({
    land: ch !== '.', owner: ch === '.' || ch === 'u' ? -1 : 'ABCD'.indexOf(ch), unit: 0, acted: false, feature: null, money: 0,
  }));
  for (const [c, r, t] of puts) Object.assign(tiles[T(c, r)], t);
  const players = [0, 1, 2, 5].map((k, p) => ({ name: PLAYER_NAMES[k], color: PLAYER_COLORS[k], human: p === 0, out: false }));
  return { w: W, h: rows.length, tiles, players, current: 0, turn: 1, hand: null, winner: null, seed: 1, rules: 'classic', v: 2 };
}
const cap = (money = 0): Partial<Tile> => ({ feature: 'capital', money });
const unit = (n: number): Partial<Tile> => ({ unit: n });
const OTHERS: Put[] = [
  [4, 0, unit(1)], [5, 1, cap(10)], [5, 2, { feature: 'tower' }], [6, 1, unit(2)], // Sky
  [5, 4, cap(8)], [4, 4, unit(1)], [6, 5, { feature: 'pine' }], [6, 4, { feature: 'pine' }], // Moss
  [2, 5, cap(6)], [1, 4, unit(2)], [3, 7, { feature: 'palm' }], // Rust
];

function act(g: GameState, a: Action): GameState {
  if (!isLegal(g, a)) throw new Error('Illegal in script: ' + JSON.stringify(a));
  return apply(g, a);
}
/** A copy of g without the unit on tile i (the board while that unit glides). */
function without(g: GameState, i: number): GameState {
  const c = cloneState(g);
  c.tiles[i].unit = 0;
  delete c.tiles[i].special;
  return c;
}
const amberTiles = (g: GameState) => territoryOf(g, T(2, 1));
/** Amber's land plus a ring of tiles around it, for a closer camera. */
function around(g: GameState, tiles: number[]): number[] {
  const set = new Set(tiles);
  for (const i of tiles) for (const n of [-1, 1, -W, W, -W - 1, -W + 1, W - 1, W + 1]) if (g.tiles[i + n]?.land) set.add(i + n);
  return [...set];
}

async function unitMenu(g: GameState, capI: number): Promise<MenuItem[]> {
  const h = g.hand?.kind === 'unit' ? g.hand : null;
  return Promise.all([1, 2, 3, 4].map(async (n) => {
    const current = !!h && h.strength === n;
    return {
      icon: await icon('unit', n), name: UNIT_NAMES[n], info: `Strength ${n} · Wage ${WAGES[n]}`, cost: n * PEASANT_COST, current,
      disabled: !current && !isLegal(g, { t: 'buyUnit', cap: capI, strength: n }),
    };
  }));
}
async function buildMenu(g: GameState, capI: number): Promise<MenuItem[]> {
  const held = g.hand && g.hand.kind !== 'unit' ? g.hand.kind : null;
  const info: Record<Building, string> = { hut: `+${HUT_INCOME} income · Next to capital or a hut`, tower: `Defence ${TOWER_DEFENCE}`, castle: `Defence ${CASTLE_DEFENCE}` };
  return Promise.all((['hut', 'tower', 'castle'] as Building[]).map(async (k) => ({
    icon: await icon(k), name: k[0].toUpperCase() + k.slice(1), info: info[k],
    cost: held === k ? g.hand!.cost! : buildCost(g, capI, k), current: held === k,
    disabled: held !== k && !isLegal(g, { t: 'build', cap: capI, kind: k }),
  })));
}

// ---------------------------------------------------------------- 1. the goal

async function v1(start: () => void) {
  const g = island([[2, 1, cap(18)], [3, 2, unit(1)], [1, 2, { feature: 'palm' }], ...OTHERS]);
  camera(g);
  await show(g);
  say('Every colour is a clan. You play Amber.', '1 / 5 · The goal');
  start();
  await wait(2600);
  say('Your connected tiles form a territory. Tap it.');
  await wait(900);
  await tapTile(T(2, 2));
  const terr = amberTiles(g);
  await show(g, { terr });
  await wait(1800);
  await poster('1-goal');
  say('Its capital keeps the money of the territory.');
  ring(T(2, 1));
  await fingerTo(...offset(px(T(2, 1)), 50, 60));
  await wait(2800);
  clearRings();
  fingerHide();
  say('Each turn, every tile earns +1 coin. Trees earn nothing.');
  for (const i of terr) {
    if (g.tiles[i].feature === 'palm') continue;
    float('+1', i, '#ffe066');
    await wait(160);
  }
  await wait(1800);
  say('Each unit costs wages, every turn.');
  ring(T(3, 2));
  float('−2', T(3, 2), '#ff8a80', 2000);
  await wait(2600);
  clearRings();
  say('9 coins in, 2 out: +7 for this territory each turn.');
  hudPulse(true);
  await wait(3400);
  hudPulse(false);
  say('A lone tile has no capital, so it earns nothing.');
  ring(T(6, 6));
  await fingerTo(...offset(px(T(6, 6)), 40, 50));
  await wait(3000);
  clearRings();
  fingerHide();
  say('Win by taking every tile of the island!');
  await show(g);
  await wait(3200);
}
const offset = ([x, y]: [number, number], dx: number, dy: number): [number, number] => [x + dx, y + dy];

// ---------------------------------------------------------------- 2. buying

async function v2(start: () => void) {
  let g = island([[2, 1, cap(60)], [1, 2, { feature: 'palm' }], ...OTHERS]);
  const c = T(2, 1);
  camera(g, around(g, amberTiles(g)));
  await panelIcons();
  await show(g);
  say('Tap your territory to select it.', '2 / 5 · Buy units and buildings');
  start();
  await wait(1600);
  await tapTile(T(2, 2));
  let terr = amberTiles(g);
  await show(g, { terr });
  await wait(1000);
  say('Tap Units. A peasant is picked right away.');
  await wait(700);
  await tapButton('units');
  g = act(g, { t: 'buyUnit', cap: c });
  openMenu('units', await unitMenu(g, c));
  holding({ btn: 'units', icon: await icon('unit', 1), cost: 10 });
  await show(g, { terr, targets: handTargets(g) });
  await wait(2200);
  say('Tap a marked tile to place it.');
  await wait(800);
  await tapTile(T(3, 2));
  g = act(g, { t: 'place', to: T(3, 2) });
  openMenu(null, null);
  holding(null);
  await show(g, { terr });
  await wait(1500);
  await poster('2-buy');
  say('Want a stronger unit? Pick it in the menu.');
  await tapButton('units');
  g = act(g, { t: 'buyUnit', cap: c });
  openMenu('units', await unitMenu(g, c));
  holding({ btn: 'units', icon: await icon('unit', 1), cost: 10 });
  await show(g, { terr, targets: handTargets(g) });
  await wait(900);
  await tapItem(1);
  g = act(g, { t: 'buyUnit', cap: c, strength: 2 });
  openMenu('units', await unitMenu(g, c));
  holding({ btn: 'units', icon: await icon('unit', 2), cost: 20 });
  await show(g, { terr, targets: handTargets(g) });
  await wait(1300);
  await tapTile(T(3, 3));
  g = act(g, { t: 'place', to: T(3, 3) });
  openMenu(null, null);
  holding(null);
  await show(g, { terr });
  await wait(1000);
  say(`A hut earns +${HUT_INCOME} coins every turn.`);
  await tapButton('buildings');
  g = act(g, { t: 'build', cap: c, kind: 'hut' });
  openMenu('buildings', await buildMenu(g, c));
  holding({ btn: 'buildings', icon: await icon('hut'), cost: g.hand!.cost! });
  await show(g, { terr, targets: handTargets(g) });
  await wait(1500);
  say('Huts go next to your capital or another hut.');
  await wait(1200);
  await tapTile(T(1, 1));
  g = act(g, { t: 'place', to: T(1, 1) });
  openMenu(null, null);
  holding(null);
  await show(g, { terr });
  float(`+${HUT_INCOME}`, T(1, 1), '#ffe066');
  hudPulse(true);
  await wait(1800);
  hudPulse(false);
  say('A tower guards its tile and the tiles around it.');
  await tapButton('buildings');
  g = act(g, { t: 'build', cap: c, kind: 'hut' });
  openMenu('buildings', await buildMenu(g, c));
  holding({ btn: 'buildings', icon: await icon('hut'), cost: g.hand!.cost! });
  await show(g, { terr, targets: handTargets(g) });
  await wait(900);
  await tapItem(1);
  g = act(g, { t: 'build', cap: c, kind: 'tower' });
  openMenu('buildings', await buildMenu(g, c));
  holding({ btn: 'buildings', icon: await icon('tower'), cost: g.hand!.cost! });
  await show(g, { terr, targets: handTargets(g) });
  await wait(1200);
  await tapTile(T(3, 1));
  g = act(g, { t: 'place', to: T(3, 1) });
  openMenu(null, null);
  holding(null);
  await show(g, { terr });
  fingerHide();
  badges([T(3, 1), T(3, 0), T(3, 2), T(2, 1)].map((i) => ({ i, text: String(defence(g, i)) })));
  await wait(3000);
  badges([]);
  say('Every unit costs wages each turn, so buy wisely.');
  terr = amberTiles(g);
  await show(g, { terr });
  hudPulse(true);
  await wait(3200);
}

// ---------------------------------------------------------------- 3. moving, merging, trees

async function v3(start: () => void) {
  let g = island([[2, 1, cap(10)], [2, 3, unit(1)], [1, 2, unit(1)], [3, 1, unit(1)], [3, 0, { feature: 'pine' }], ...OTHERS]);
  camera(g, around(g, amberTiles(g)));
  await panelIcons();
  const terr = () => amberTiles(g);
  await show(g);
  say('Tap a unit to see where it can go.', '3 / 5 · Move, merge, clear trees');
  start();
  await wait(1500);
  await tapTile(T(2, 3));
  await show(g, { sel: T(2, 3), terr: terr(), targets: targetsFrom(g, T(2, 3)) });
  await wait(1600);
  say('Units walk up to 4 tiles through your own land.');
  await wait(1500);
  await tapTile(T(1, 1));
  let next = act(g, { t: 'move', from: T(2, 3), to: T(1, 1) });
  await glide(without(g, T(2, 3)), T(2, 3), T(1, 1), await icon('unit', 1), next, 750, { terr: terr() });
  g = next;
  say('Each unit moves once per turn. Then it rests, greyed out.');
  fingerHide();
  ring(T(1, 1));
  await wait(3000);
  clearRings();
  say('Drop a unit onto another one to merge them.');
  await tapTile(T(1, 2));
  await show(g, { sel: T(1, 2), terr: terr(), targets: targetsFrom(g, T(1, 2)) });
  await wait(1400);
  await tapTile(T(3, 1));
  next = act(g, { t: 'move', from: T(1, 2), to: T(3, 1) });
  await glide(without(g, T(1, 2)), T(1, 2), T(3, 1), await icon('unit', 1), next, 800, { terr: terr() });
  g = next;
  float('1 + 1 = 2', T(3, 1), '#ffe066', 1800);
  fingerHide();
  await wait(2000);
  await poster('3-move');
  say('Merge again for stronger units, with higher wages.');
  card({
    title: 'Merge to grow stronger',
    cols: await Promise.all([1, 2, 3, 4].map(async (n) => ({
      icon: await icon('unit', n), name: UNIT_NAMES[n], lines: [`Strength ${n}`, `Wage ${WAGES[n]}`],
    }))),
  });
  await wait(4800);
  card(null);
  say('Trees earn nothing. Chop one to get +3 coins.');
  await wait(600);
  await tapTile(T(3, 1));
  await show(g, { sel: T(3, 1), terr: terr(), targets: targetsFrom(g, T(3, 1)) });
  await wait(1200);
  await tapTile(T(3, 0));
  next = act(g, { t: 'move', from: T(3, 1), to: T(3, 0) });
  await glide(without(g, T(3, 1)), T(3, 1), T(3, 0), await icon('unit', 2), next, 600, { terr: terr() });
  g = next;
  float('+3', T(3, 0), '#ffe066', 1800, 40);
  fingerHide();
  hudPulse(true);
  await wait(2200);
  hudPulse(false);
  say('Merging is free, but chopping counts as the move.');
  await wait(3400);
}

// ---------------------------------------------------------------- 4. attack and defence

async function v4(start: () => void) {
  let g = island([[2, 1, cap(20)], [3, 1, unit(2)], [2, 2, unit(3)], [1, 2, { feature: 'palm' }], ...OTHERS]);
  const terr = () => amberTiles(g);
  camera(g, around(g, [...amberTiles(g), T(5, 1), T(5, 2), T(6, 1)]));
  await panelIcons();
  const enemy = [T(4, 0), T(5, 0), T(4, 1), T(5, 1), T(5, 2), T(4, 2), T(4, 3)];
  const shields = () => badges(enemy.filter((i) => g.tiles[i].owner !== 0).map((i) => ({ i, text: String(defence(g, i)) })));
  await show(g);
  say('Tap a unit. Red dots mark the tiles it can take.', '4 / 5 · Attack and defend');
  start();
  await wait(1500);
  await tapTile(T(3, 1));
  await show(g, { sel: T(3, 1), terr: terr(), targets: targetsFrom(g, T(3, 1)) });
  await wait(2200);
  fingerHide();
  say('Each tile is defended by the strongest thing on it or next to it.');
  shields();
  await wait(3600);
  await poster('4-attack');
  say('The tower (2) also guards the tiles around it.');
  ring(T(5, 2));
  await wait(3000);
  clearRings();
  say('You must be stronger. Your militia (2) beats a peasant (1).');
  await wait(1400);
  await tapTile(T(4, 0));
  let next = act(g, { t: 'move', from: T(3, 1), to: T(4, 0) });
  await glide(without(g, T(3, 1)), T(3, 1), T(4, 0), await icon('unit', 2), next, 650, { terr: territoryOf(next, T(2, 1)) });
  g = next;
  shields();
  fingerHide();
  await wait(2200);
  say('A swordsman (3) is strong enough for tiles the tower guards.');
  await tapTile(T(2, 2));
  await show(g, { sel: T(2, 2), terr: terr(), targets: targetsFrom(g, T(2, 2)) });
  await wait(1800);
  await tapTile(T(4, 1));
  next = act(g, { t: 'move', from: T(2, 2), to: T(4, 1) });
  await glide(without(g, T(2, 2)), T(2, 2), T(4, 1), await icon('unit', 3), next, 800, { terr: territoryOf(next, T(2, 1)) });
  g = next;
  shields();
  fingerHide();
  await wait(2400);
  badges([]);
  say('Attacking is the unit\'s move. Long-press any tile to see its defence.');
  await show(g);
  await wait(3600);
}

// ---------------------------------------------------------------- 5. turns, wages, trees

async function v5(start: () => void) {
  const rows = ROWS.slice();
  rows[6] = '..DD.AA..';
  let g = island([[2, 1, cap(20)], [3, 2, unit(1)], [1, 2, { feature: 'palm' }], [6, 6, cap(0)], [5, 6, unit(2)], ...OTHERS], rows);
  camera(g);
  await panelIcons();
  const main = () => territoryOf(g, T(2, 1));
  await show(g, { terr: main() });
  say('Done for this turn? Tap End turn.', '5 / 5 · Turns, wages and trees');
  start();
  await wait(1800);
  await tapButton('end');
  fingerHide();
  // The other clans play.
  g = cloneState(g);
  g.current = 1;
  await show(g);
  banner('The other clans play…');
  await wait(700);
  let next = cloneState(g);
  next.tiles[T(6, 1)].unit = 0;
  Object.assign(next.tiles[T(4, 2)], { owner: 1, unit: 2 });
  await glide(without(g, T(6, 1)), T(6, 1), T(4, 2), await icon('unit', 2), next, 900);
  g = next;
  await wait(500);
  g = cloneState(g);
  g.current = 3;
  await show(g);
  next = cloneState(g);
  next.tiles[T(1, 4)].unit = 0;
  Object.assign(next.tiles[T(3, 4)], { owner: 3, unit: 2 });
  await glide(without(g, T(1, 4)), T(1, 4), T(3, 4), await icon('unit', 2), next, 900);
  g = next;
  await wait(600);
  banner(null);
  // Amber's next turn: income and wages.
  g = cloneState(g);
  g.current = 0;
  g.turn = 2;
  turn(2);
  for (const t of g.tiles) t.acted = false;
  await show(g, { terr: main() });
  say('Your turn starts: each territory earns its income and pays its wages.');
  await wait(900);
  float('+9', offset(px(T(2, 1)), -30, -20), '#9be7a5', 2000, 40);
  float('−2', T(3, 2), '#ff8a80', 2000, 40);
  g = cloneState(g);
  g.tiles[T(2, 1)].money += 7;
  await show(g, { terr: main() });
  hudPulse(true);
  await wait(3000);
  hudPulse(false);
  await poster('5-turns');
  say('This territory earns 2 but has to pay 6.');
  const small = territoryOf(g, T(6, 6));
  await show(g, { terr: small });
  ring(T(5, 6));
  ring(T(6, 6));
  hudPulse(true);
  await wait(3200);
  hudPulse(false);
  clearRings();
  say('It can\'t pay, so all its units die and leave graves.');
  g = cloneState(g);
  Object.assign(g.tiles[T(5, 6)], { unit: 0, feature: 'grave' });
  await show(g, { terr: small });
  float('✗', T(5, 6), '#ff8a80', 1800, 44);
  await wait(3400);
  say('Next turn, graves turn into trees, and trees spread over free land.');
  turn(3);
  g = cloneState(g);
  g.turn = 3;
  g.tiles[T(5, 6)].feature = 'palm';
  g.tiles[T(1, 1)].feature = 'palm';
  await show(g);
  ring(T(5, 6));
  ring(T(1, 1));
  await wait(3800);
  clearRings();
  say('Grow your land, pay your army and take the whole island!');
  await show(g, { terr: main() });
  await wait(3400);
}

// ---------------------------------------------------------------- controls

export const SCENES: [string, (start: () => void) => Promise<void>][] = [
  ['1-goal', v1], ['2-buy', v2], ['3-move', v3], ['4-attack', v4], ['5-turns', v5],
];

const status = document.getElementById('status')!;
async function run(names: string[], save: boolean) {
  for (const [name, scene] of SCENES) {
    if (!names.includes(name)) continue;
    status.textContent = `${save ? 'Recording' : 'Playing'} ${name}…`;
    await record(name, scene, save);
  }
  status.textContent = 'Done';
}
const buttons = document.getElementById('buttons')!;
for (const [name] of SCENES) {
  for (const save of [false, true]) {
    const b = document.createElement('button');
    b.textContent = `${save ? 'Record' : 'Play'} ${name}`;
    b.onclick = () => run([name], save);
    buttons.append(b, save ? document.createElement('br') : '');
  }
}
const all = document.createElement('button');
all.textContent = 'Record all';
all.onclick = () => run(SCENES.map(([n]) => n), true);
buttons.append(all);
Object.assign(window, { run, SCENES });
