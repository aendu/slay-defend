import { describe, expect, it } from 'vitest';
import { nextAction } from './ai';
import { neighbors } from './hex';
import { DEFAULT_OPTIONS, MAP_SIZES, newGame } from './mapgen';
import { allTerritories, apply, defence, handTargets, hutCost, income, startTurn, targetsFrom, upgradePrice } from './rules';
import { AiLevel, GameState, Ruleset, Special, SPECIALS, Tile } from './types';

/** Builds a w×h all-land board from a row-per-line string of owner digits ('.' = water). */
function board(rows: string[], rules: Ruleset = 'classic'): GameState {
  const h = rows.length, w = rows[0].length;
  const tiles: Tile[] = [];
  for (const row of rows) {
    for (const ch of row) {
      tiles.push({ land: ch !== '.', owner: ch === '.' ? -1 : +ch, unit: 0, acted: false, feature: null, money: 0 });
    }
  }
  return {
    w, h, tiles, current: 0, turn: 1, hand: null, winner: null, seed: 1, rules,
    players: [0, 1, 2].map((p) => ({ name: `P${p}`, color: '#000', human: true, out: false })),
  };
}
const idx = (s: GameState, c: number, r: number) => r * s.w + c;

describe('defence', () => {
  it('is the max of own and same-owner neighbours', () => {
    const s = board(['0011', '0011', '0011']);
    s.tiles[idx(s, 3, 0)].unit = 2;
    // (2,1) on odd row neighbours (3,0)
    expect(defence(s, idx(s, 2, 1))).toBe(2);
    s.tiles[idx(s, 2, 2)].feature = 'tower';
    expect(defence(s, idx(s, 2, 1))).toBe(2);
    expect(defence(s, idx(s, 2, 0))).toBe(2);
  });
});

describe('attack and capitals', () => {
  it('captures a weaker tile and merges territories, pooling money into the larger capital', () => {
    // Player 0 owns a big territory left and a small one right, split by a player-1 column.
    const s = board(['00100', '00100', '00100']);
    s.tiles[idx(s, 0, 0)].feature = 'capital';
    s.tiles[idx(s, 0, 0)].money = 20;
    s.tiles[idx(s, 4, 0)].feature = 'capital';
    s.tiles[idx(s, 4, 0)].money = 7;
    s.tiles[idx(s, 2, 0)].feature = 'capital';
    s.tiles[idx(s, 1, 1)].unit = 2;
    const target = idx(s, 2, 1);
    expect(targetsFrom(s, idx(s, 1, 1)).get(target)).toBe('attack');
    const after = apply(s, { t: 'move', from: idx(s, 1, 1), to: target });
    const terrs = allTerritories(after, 0);
    const big = terrs.find((t) => t.tiles.length > 5)!;
    expect(big.cap).toBe(idx(s, 0, 0));
    expect(after.tiles[big.cap].money).toBe(27);
    expect(after.tiles[idx(s, 4, 0)].feature).toBe(null);
  });

  it('cannot take a tile defended by equal strength', () => {
    const s = board(['0011', '0011']);
    s.tiles[idx(s, 1, 0)].unit = 1;
    s.tiles[idx(s, 2, 0)].unit = 1;
    expect(targetsFrom(s, idx(s, 1, 0)).has(idx(s, 2, 0))).toBe(false);
  });
});

describe('economy', () => {
  it('pays income minus wages and kills units on bankruptcy', () => {
    const s = board(['000', '111']);
    s.tiles[0].feature = 'capital';
    s.tiles[0].money = 0;
    s.tiles[1].unit = 2; // wage 6 > income 3
    startTurn(s);
    expect(s.tiles[1].unit).toBe(0);
    expect(s.tiles[1].feature).toBe('grave');
    expect(s.tiles[0].money).toBe(0);
  });

  it('classic: always grows a pine next to two pines', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const s = board(['.....', '.000.', '.000.', '.000.', '.....']);
      s.seed = seed;
      s.tiles[idx(s, 1, 1)].feature = 'pine';
      s.tiles[idx(s, 2, 1)].feature = 'pine';
      startTurn(s);
      expect(s.tiles[idx(s, 2, 2)].feature).toBe('pine');
    }
  });

  it('multi unit: grows pines next to two pines, about 3 times in 4', () => {
    let grown = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const s = board(['.....', '.000.', '.000.', '.000.', '.....'], 'multi');
      s.seed = seed;
      s.tiles[idx(s, 1, 1)].feature = 'pine';
      s.tiles[idx(s, 2, 1)].feature = 'pine';
      startTurn(s);
      const f = s.tiles[idx(s, 2, 2)].feature; // (2,2) touches (1,1) and (2,1)
      expect(f === 'pine' || f === null).toBe(true);
      if (f === 'pine') grown++;
    }
    expect(grown / 400).toBeGreaterThan(0.68);
    expect(grown / 400).toBeLessThan(0.82);
  });
});

describe('movement', () => {
  it('a unit moves once per turn', () => {
    let s = board(['0000000', '1111111']);
    s.tiles[0].feature = 'capital';
    s.tiles[1].unit = 1;
    s = apply(s, { t: 'move', from: 1, to: 2 });
    expect(s.tiles[2].unit).toBe(1);
    expect(targetsFrom(s, 2).size).toBe(0);
  });

  it('reaches at most 4 tiles, attacks count as the last step', () => {
    const s = board(['00000000', '........', '11111111']);
    s.tiles[0].feature = 'capital';
    s.tiles[7].feature = null;
    const t = targetsFrom({ ...s, tiles: s.tiles.map((x, i) => (i === 1 ? { ...x, unit: 3 } : x)) }, 1);
    expect(t.has(5)).toBe(true); // 4 steps
    expect(t.has(6)).toBe(false); // 5 steps
  });

  it('attack range: enemy 4 steps away yes, 5 no', () => {
    const s = board(['00000011', '........']);
    s.tiles[0].feature = 'capital';
    s.tiles[2].unit = 3; // (2,0): enemy at (6,0) is 4 steps
    expect(targetsFrom(s, 2).get(6)).toBe('attack');
    const s2 = board(['00000011', '........']);
    s2.tiles[0].feature = 'capital';
    s2.tiles[1].unit = 3; // 5 steps
    expect(targetsFrom(s2, 1).has(6)).toBe(false);
  });

  it('multi unit: peasants and militia move only 3 tiles; classic: 4', () => {
    for (const strength of [1, 2]) {
      const s = board(['00000011', '........'], 'multi');
      s.tiles[0].feature = 'capital';
      s.tiles[3].unit = strength; // enemy at (6,0) is 3 steps
      expect(targetsFrom(s, 3).get(6)).toBe('attack');
      const s2 = board(['00000011', '........'], 'multi');
      s2.tiles[0].feature = 'capital';
      s2.tiles[2].unit = strength; // 4 steps
      expect(targetsFrom(s2, 2).has(6)).toBe(false);
      const s3 = board(['00000011', '........']);
      s3.tiles[0].feature = 'capital';
      s3.tiles[2].unit = strength; // 4 steps, classic
      expect(targetsFrom(s3, 2).get(6)).toBe('attack');
    }
  });

  it('merging two unmoved units keeps the move; merging into a moved unit does not', () => {
    let s = board(['0000000', '1111111']);
    s.tiles[0].feature = 'capital';
    s.tiles[1].unit = 1;
    s.tiles[2].unit = 1;
    s = apply(s, { t: 'move', from: 1, to: 2 });
    expect(s.tiles[2].unit).toBe(2);
    expect(s.tiles[2].acted).toBe(false);
    expect(targetsFrom(s, 2).size).toBeGreaterThan(0);

    let m = board(['0000000', '1111111']);
    m.tiles[0].feature = 'capital';
    m.tiles[1].unit = 1;
    m.tiles[3].unit = 1;
    m = apply(m, { t: 'move', from: 3, to: 4 }); // this one has now moved
    m = apply(m, { t: 'move', from: 1, to: 4 }); // merge into it
    expect(m.tiles[4].unit).toBe(2);
    expect(m.tiles[4].acted).toBe(true);
  });

  it('units placed from hand can still move', () => {
    let s = board(['000', '111']);
    s.tiles[0].feature = 'capital';
    s.tiles[0].money = 10;
    s = apply(s, { t: 'buyUnit', cap: 0 });
    s = apply(s, { t: 'place', to: 1 });
    expect(s.tiles[1].acted).toBe(false);
    expect(targetsFrom(s, 1).size).toBeGreaterThan(0);
  });
});

describe('trees', () => {
  it('chopping a tree pays the territory 3 coins', () => {
    let s = board(['000', '111']);
    s.tiles[0].feature = 'capital';
    s.tiles[0].money = 0;
    s.tiles[1].unit = 1;
    s.tiles[2].feature = 'pine';
    s = apply(s, { t: 'move', from: 1, to: 2 });
    expect(s.tiles[2].feature).toBe(null);
    expect(s.tiles[0].money).toBe(3);
  });
});

describe('huts', () => {
  it('swapping a held tower for a hut settles the price; hut cost grows with huts already there', () => {
    let s = board(['0000', '1111']);
    s.tiles[0].feature = 'capital';
    s.tiles[0].money = 40;
    s = apply(s, { t: 'build', cap: 0, kind: 'tower' });
    expect(s.tiles[0].money).toBe(25);
    s = apply(s, { t: 'build', cap: 0, kind: 'hut' }); // swap: tower refunded, hut 12 charged
    expect(s.hand?.kind).toBe('hut');
    expect(s.tiles[0].money).toBe(28);
    s = apply(s, { t: 'place', to: 1 });
    expect(s.tiles[1].feature).toBe('hut');
    expect(hutCost(s, 0)).toBe(14);
    s = apply(s, { t: 'build', cap: 0, kind: 'hut' });
    expect(s.tiles[0].money).toBe(14);
    // Only tiles touching the capital (0) or the hut (1) are allowed: 2 yes, 3 no.
    expect(handTargets(s).has(2)).toBe(true);
    expect(handTargets(s).has(3)).toBe(false);
    s = apply(s, { t: 'cancelHand' });
    expect(s.tiles[0].money).toBe(28);
  });

  it('adds 4 income and gives no defence', () => {
    const s = board(['0000', '1111']);
    s.tiles[0].feature = 'capital';
    s.tiles[1].feature = 'hut';
    expect(income(s, [0, 1, 2, 3])).toBe(4 + 4);
    // Hut on (2,0): neither it nor its neighbours defend anything.
    s.tiles[1].feature = null;
    s.tiles[2].feature = 'hut';
    expect(defence(s, 2)).toBe(0);
    expect(defence(s, 3)).toBe(0);
  });
});

describe('towers and castles', () => {
  it('buildings go on graves; a castle may replace a tower, a tower may not', () => {
    let s = board(['0000', '1111']);
    s.tiles[0].feature = 'capital';
    s.tiles[0].money = 100;
    s.tiles[1].feature = 'grave';
    s.tiles[2].feature = 'tower';
    s.tiles[3].feature = 'pine';
    for (const kind of ['hut', 'tower', 'castle'] as const) {
      const held = apply(s, { t: 'build', cap: 0, kind });
      expect(handTargets(held).has(1)).toBe(true); // grave
      expect(handTargets(held).has(2)).toBe(kind === 'castle'); // tower
      expect(handTargets(held).has(3)).toBe(false); // tree
    }
    s = apply(apply(s, { t: 'build', cap: 0, kind: 'castle' }), { t: 'place', to: 2 });
    expect(s.tiles[2].feature).toBe('castle');
    expect(s.tiles[0].money).toBe(100 - 32);
    s = apply(apply(s, { t: 'build', cap: 0, kind: 'hut' }), { t: 'place', to: 1 });
    expect(s.tiles[1].feature).toBe('hut');
  });

  it('tower defends at 2, castle at 3 and costs 32', () => {
    let s = board(['0000', '1111']);
    s.tiles[0].feature = 'capital';
    s.tiles[0].money = 31;
    expect(apply(s, { t: 'build', cap: 0, kind: 'castle' })).toBe(s); // too poor
    s.tiles[0].money = 32;
    s = apply(s, { t: 'build', cap: 0, kind: 'castle' });
    expect(s.tiles[0].money).toBe(0);
    s = apply(s, { t: 'place', to: 2 });
    expect(s.tiles[2].feature).toBe('castle');
    expect(defence(s, 3)).toBe(3);
    s.tiles[2].feature = 'tower';
    expect(defence(s, 3)).toBe(2);
  });
});

describe('buying', () => {
  it('buys, upgrades and places a unit', () => {
    let s = board(['000', '111']);
    s.tiles[0].feature = 'capital';
    s.tiles[0].money = 25;
    s = apply(s, { t: 'buyUnit', cap: 0 });
    s = apply(s, { t: 'buyUnit', cap: 0 });
    expect(s.hand?.strength).toBe(2);
    expect(s.tiles[0].money).toBe(5);
    s = apply(s, { t: 'place', to: 1 });
    expect(s.tiles[1].unit).toBe(2);
    expect(s.hand).toBe(null);
  });
});

describe('map generation options', () => {
  const seats = Array.from({ length: 4 }, () => ({ human: false }));
  const landOf = (s: GameState) => s.tiles.filter((t) => t.land);

  it('leaves the requested share of land unclaimed', () => {
    const s = newGame(seats, { neutral: 0.5, regions: 1 }, 3);
    const land = landOf(s);
    const free = land.filter((t) => t.owner < 0).length / land.length;
    expect(free).toBeGreaterThan(0.45);
    expect(free).toBeLessThan(0.55);
    // Unclaimed land never gets a capital.
    expect(land.some((t) => t.owner < 0 && t.feature === 'capital')).toBe(false);
  });

  it('gives each tribe the requested number of compact regions with start money', () => {
    const s = newGame(seats, { size: 'medium', regions: 3, neutral: 0.2, startMoney: 17, trees: 0 }, 5);
    for (let p = 0; p < 4; p++) {
      const terrs = allTerritories(s, p);
      expect(terrs.length).toBe(3);
      if (p > 0) for (const t of terrs) expect(s.tiles[t.cap].money).toBe(17); // player 0 already got income
    }
  });

  it('random options are rolled into valid values', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const s = newGame(seats, { trees: 'random', startMoney: 'random', regions: 'random', neutral: 'random' }, seed);
      const land = landOf(s);
      const free = land.filter((t) => t.owner < 0).length / land.length;
      expect(free).toBeLessThanOrEqual(0.76);
      for (const t of land) if (t.feature === 'capital') expect(t.money).toBeGreaterThanOrEqual(0);
      for (let p = 0; p < 4; p++) expect(allTerritories(s, p).length).toBeGreaterThan(0);
    }
  });

  it('defaults: every option random, classic rules; a random size is one of the four', () => {
    expect(DEFAULT_OPTIONS).toMatchObject({ size: 'random', trees: 'random', startMoney: 'random', regions: 'random', neutral: 'random', rules: 'classic', specialTiles: 'random' });
    const widths = new Set<number>();
    for (let seed = 1; seed <= 20; seed++) {
      const s = newGame(seats, {}, seed);
      expect(s.rules).toBe('classic');
      expect(Object.values(MAP_SIZES).some(([w, h]) => w === s.w && h === s.h)).toBe(true);
      widths.add(s.w);
    }
    expect(widths.size).toBeGreaterThan(2);
  });

  it('the island is one connected piece with a ragged coast', () => {
    for (const size of ['small', 'medium', 'large', 'huge'] as const) {
      for (let seed = 1; seed <= 5; seed++) {
        const s = newGame(seats, { size }, seed);
        const land = s.tiles.map((t, i) => (t.land ? i : -1)).filter((i) => i >= 0);
        const reach = new Set([land[0]]);
        const queue = [land[0]];
        for (let k = 0; k < queue.length; k++) {
          for (const n of neighbors(queue[k], s.w, s.h)) if (s.tiles[n].land && !reach.has(n)) { reach.add(n); queue.push(n); }
        }
        expect(reach.size).toBe(land.length);
        const coast = land.filter((i) => neighbors(i, s.w, s.h).some((n) => !s.tiles[n].land)).length;
        expect(coast / land.length).toBeGreaterThan(0.4); // was about 0.3–0.5 before the bays and lakes
      }
    }
  });

  it('every starting region is big enough for a capital, even with lots of unclaimed land', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = newGame(Array.from({ length: 6 }, () => ({ human: false })), { size: seed % 2 ? 'small' : 'random' }, seed);
      for (const t of allTerritories(s)) if (t.owner >= 0) {
        expect(t.tiles.length).toBeGreaterThanOrEqual(2);
        expect(t.cap).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('tree density 0 and 80%', () => {
    const none = newGame(seats, { trees: 0 }, 2);
    expect(landOf(none).some((t) => t.feature === 'pine' || t.feature === 'palm')).toBe(false);
    const lots = newGame(seats, { trees: 0.8, regions: 1, neutral: 0 }, 2);
    const treeShare = landOf(lots).filter((t) => t.feature === 'pine' || t.feature === 'palm').length / landOf(lots).length;
    expect(treeShare).toBeGreaterThan(0.6);
  });
});

describe('AI self-play', () => {
  it('finishes or progresses games without errors', () => {
    for (let seed = 1; seed <= 6; seed++) {
      let s = newGame(Array.from({ length: 6 }, () => ({ human: false })), { size: 'small' }, seed);
      let guard = 0;
      while (s.winner === null && s.turn < 120 && guard++ < 60000) {
        const a = nextAction(s);
        const next = apply(s, a);
        s = next === s ? apply(s, { t: 'endTurn' }) : next;
      }
      expect(guard).toBeLessThan(60000);
      // Capitals always valid: exactly one per territory of 2+ tiles.
      for (const t of allTerritories(s)) {
        const caps = t.tiles.filter((i) => s.tiles[i].feature === 'capital').length;
        expect(caps).toBe(t.tiles.length >= 2 ? 1 : 0);
      }
      console.log(`seed ${seed}: winner=${s.winner} turn=${s.turn}`);
    }
  });
});

describe('AI levels', () => {
  function play(levels: AiLevel[], seed: number, size: 'small' | 'medium' = 'small') {
    let s = newGame(levels.map((ai) => ({ human: false, ai })), { size }, seed);
    let guard = 0;
    while (s.winner === null && s.turn < 150 && guard++ < 80000) {
      const next = apply(s, nextAction(s));
      s = next === s ? apply(s, { t: 'endTurn' }) : next;
    }
    return s;
  }

  it('each level plays a full game without getting stuck', () => {
    for (const lvl of ['easy', 'normal', 'hard', 'veryhard'] as const) {
      const s = play([lvl, lvl, lvl, lvl], 7);
      expect(s.turn).toBeGreaterThan(1);
    }
  }, 120000);

  /** 1v1 games on small maps, each seed played from both seats; counts games won outright by turn 80. */
  function duel(a: AiLevel, b: AiLevel, seeds: number) {
    const wins = { a: 0, b: 0 };
    for (let seed = 1; seed <= seeds; seed++) {
      for (const order of [[a, b], [b, a]] as const) {
        let s = newGame(order.map((ai) => ({ human: false, ai })), { size: 'small' }, 300 + seed);
        let guard = 0;
        while (s.winner === null && s.turn <= 80 && guard++ < 40000) {
          const next = apply(s, nextAction(s));
          s = next === s ? apply(s, { t: 'endTurn' }) : next;
        }
        if (s.winner !== null) wins[order[s.winner] === a ? 'a' : 'b']++;
      }
    }
    return wins;
  }

  it('each level beats the one below it', () => {
    const results = (['easy', 'normal', 'hard'] as const).map((lo, k) => {
      const hi = (['normal', 'hard', 'veryhard'] as const)[k];
      const w = duel(hi, lo, 8);
      return { hi, lo, hiWins: w.a, loWins: w.b };
    });
    console.log('games won outright, 16 per pair', results);
    for (const r of results) expect(r.hiWins).toBeGreaterThan(2 * r.loWins);
  }, 300000);

  it('cloneState copies deeply', async () => {
    const { cloneState } = await import('./rules');
    const s = newGame(Array.from({ length: 2 }, () => ({ human: false, ai: 'normal' as const })), { size: 'small', rules: 'multi', specialTiles: 2 }, 5);
    const land = s.tiles.findIndex((t) => t.land && !t.terrain);
    s.tiles[land].special = 'archer';
    expect(s.tiles.some((t) => t.terrain)).toBe(true);
    const c = cloneState(s);
    c.tiles[0].owner = 99;
    c.players[0].out = !c.players[0].out;
    expect(s.tiles[0].owner).not.toBe(99);
    expect(s.players[0].out).not.toBe(c.players[0].out);
    expect(cloneState(s)).toEqual(s);
  });

});


describe('special units', () => {
  /** Player 0 owns the left part (capital at 0,0 with money), player 1 the right column. */
  function field(money = 100) {
    const s = board(['000000001', '000000001', '000000001'], 'multi');
    s.tiles[idx(s, 0, 0)].feature = 'capital';
    s.tiles[idx(s, 0, 0)].money = money;
    s.tiles[idx(s, 8, 0)].feature = 'capital';
    return s;
  }
  const cap = (s: GameState) => idx(s, 0, 0);

  it('hiring pays the price and refunds it on cancel', () => {
    const s = field(50);
    const a = apply(s, { t: 'hire', cap: cap(s), kind: 'raider' });
    expect(a.tiles[cap(s)].money).toBe(10);
    expect(a.hand).toMatchObject({ kind: 'unit', special: 'raider' });
    expect(apply(a, { t: 'cancelHand' }).tiles[cap(s)].money).toBe(50);
    expect(apply(field(39), { t: 'hire', cap: cap(s), kind: 'raider' }).hand).toBe(null);
  });

  it('can\'t be hired under classic rules', () => {
    const s = { ...field(100), rules: 'classic' as const };
    for (const kind of ['scout', 'guard', 'raider'] as const) expect(apply(s, { t: 'hire', cap: cap(s), kind })).toBe(s);
  });

  it('the AI plays multi-unit games without errors', () => {
    for (let seed = 1; seed <= 3; seed++) {
      const levels: AiLevel[] = ['easy', 'normal', 'hard', 'veryhard'];
      let s = newGame(levels.map((ai) => ({ human: false, ai })), { size: 'small', rules: 'multi' }, seed);
      expect(s.rules).toBe('multi');
      let guard = 0;
      while (s.winner === null && s.turn < 80 && guard++ < 60000) {
        const next = apply(s, nextAction(s));
        s = next === s ? apply(s, { t: 'endTurn' }) : next;
      }
      expect(guard).toBeLessThan(60000);
    }
  }, 120000);

  it('a scout moves twice as far as a peasant', () => {
    const s = field();
    s.tiles[idx(s, 0, 1)].unit = 1;
    s.tiles[idx(s, 0, 1)].special = 'scout';
    s.tiles[idx(s, 0, 2)].unit = 1;
    const far = idx(s, 7, 1);
    expect(targetsFrom(s, idx(s, 0, 1)).get(far)).toBe('move');
    expect(targetsFrom(s, idx(s, 0, 2)).has(idx(s, 7, 2))).toBe(false);
    const moved = apply(s, { t: 'move', from: idx(s, 0, 1), to: far });
    expect(moved.tiles[far].special).toBe('scout');
    expect(moved.tiles[idx(s, 0, 1)].special).toBeUndefined();
  });

  it('a guard defends at 3 but never attacks', () => {
    const s = field();
    const g = idx(s, 7, 1);
    s.tiles[g].unit = 3;
    s.tiles[g].special = 'guard';
    expect([...targetsFrom(s, g).values()]).not.toContain('attack');
    expect(defence(s, idx(s, 7, 0))).toBe(3);
  });

  it('a raider attacks at 4 but defends at 1', () => {
    const s = field();
    const r = idx(s, 7, 1);
    s.tiles[r].unit = 1;
    s.tiles[r].special = 'raider';
    s.tiles[idx(s, 8, 1)].unit = 3; // a swordsman
    expect(targetsFrom(s, r).get(idx(s, 8, 1))).toBe('attack');
    expect(defence(s, r)).toBe(1);
  });

  it('special units never merge, and pay their own wage', () => {
    const s = field();
    s.tiles[idx(s, 1, 1)].unit = 1;
    s.tiles[idx(s, 1, 1)].special = 'scout';
    s.tiles[idx(s, 2, 1)].unit = 1;
    expect(targetsFrom(s, idx(s, 1, 1)).has(idx(s, 2, 1))).toBe(false);
    expect(targetsFrom(s, idx(s, 2, 1)).has(idx(s, 1, 1))).toBe(false);
    s.current = 1;
    const before = s.tiles[cap(s)].money;
    s.current = 0;
    startTurn(s);
    const terr = allTerritories(s, 0)[0].tiles;
    expect(s.tiles[cap(s)].money - before).toBe(income(s, terr) - 3 - 2);
  });
});

describe('buying a unit outright', () => {
  it('buys the chosen strength, swapping out what was held', () => {
    const s = board(['0001', '0001']);
    s.tiles[0].feature = 'capital';
    s.tiles[0].money = 35;
    const a = apply(s, { t: 'buyUnit', cap: 0, strength: 3 });
    expect(a.hand).toMatchObject({ kind: 'unit', strength: 3 });
    expect(a.tiles[0].money).toBe(5);
    const b = apply(a, { t: 'buyUnit', cap: 0, strength: 2 });
    expect(b.tiles[0].money).toBe(15);
    expect(apply(s, { t: 'buyUnit', cap: 0, strength: 4 }).hand).toBe(null);
  });
});

describe('special tiles', () => {
  it('a fort adds 1 defence to what stands or is built on it, and to its neighbours through it', () => {
    const s = board(['0000', '1111']);
    s.tiles[0].feature = 'capital';
    const fort = 1;
    s.tiles[fort].terrain = 'fort';
    expect(defence(s, fort)).toBe(1); // empty fort: only the capital next to it
    s.tiles[fort].unit = 2;
    expect(defence(s, fort)).toBe(3);
    expect(defence(s, 2)).toBe(3); // neighbour protected by the unit on the fort
    s.tiles[fort].unit = 0;
    s.tiles[fort].feature = 'tower';
    expect(defence(s, fort)).toBe(3);
    s.tiles[fort].feature = 'hut';
    expect(defence(s, fort)).toBe(1);
    s.tiles[fort].feature = 'castle';
    expect(defence(s, fort)).toBe(4);
  });

  it('a field earns 1 more, 3 more with a hut, nothing under a tree', () => {
    const s = board(['00', '..']);
    expect(income(s, [1])).toBe(1);
    s.tiles[1].terrain = 'field';
    expect(income(s, [1])).toBe(2);
    s.tiles[1].feature = 'hut';
    expect(income(s, [1])).toBe(1 + 1 + 4 + 2);
    s.tiles[1].feature = 'pine';
    expect(income(s, [1])).toBe(0);
  });

  it('a gold mine earns 5 more only with a unit on it', () => {
    const s = board(['00', '..']);
    s.tiles[1].terrain = 'mine';
    expect(income(s, [1])).toBe(1);
    s.tiles[1].unit = 1;
    expect(income(s, [1])).toBe(6);
  });

  it('follow the amount setting: none, few, some, a lot, random', () => {
    const seats = Array.from({ length: 4 }, () => ({ human: false }));
    const count = (amount: number | 'random') => newGame(seats, { size: 'medium', specialTiles: amount }, 4).tiles.filter((t) => t.terrain).length;
    const [none, few, some, lots] = [0, 1, 2, 3].map(count);
    expect(none).toBe(0);
    expect(few).toBeGreaterThan(0);
    expect(some).toBeGreaterThan(few);
    expect(lots).toBeGreaterThan(some);
    // A random amount is one of the four and doesn't change the island itself.
    expect([none, few, some, lots]).toContain(count('random'));
    const land = (amount: number | 'random') => newGame(seats, { size: 'medium', specialTiles: amount }, 4).tiles.map((t) => t.land).join();
    expect(land('random')).toBe(land(0));
    const on = newGame(seats, { size: 'medium', specialTiles: 2 }, 4);
    for (const kind of ['fort', 'field', 'mine'] as const) expect(on.tiles.some((t) => t.land && t.terrain === kind)).toBe(true);
    // Fields and mines start clear (only the first turn's tree spread can reach a few).
    const farm = on.tiles.filter((t) => t.terrain === 'mine' || t.terrain === 'field');
    expect(farm.filter((t) => t.feature === 'pine' || t.feature === 'palm').length).toBeLessThan(farm.length / 4);
  });

  it('the AI plays games with special tiles and mans gold mines', () => {
    let manned = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const levels: AiLevel[] = ['easy', 'normal', 'hard', 'veryhard'];
      let s = newGame(levels.map((ai) => ({ human: false, ai })), { size: 'small', specialTiles: 2, rules: 'multi' }, seed);
      let guard = 0;
      while (s.winner === null && s.turn < 60 && guard++ < 60000) {
        const next = apply(s, nextAction(s));
        s = next === s ? apply(s, { t: 'endTurn' }) : next;
        if (s.tiles.some((t) => t.terrain === 'mine' && t.unit)) manned++;
      }
      expect(guard).toBeLessThan(60000);
    }
    expect(manned).toBeGreaterThan(0);
  }, 120000);
});

describe('ranged units and upgrades', () => {
  /** Player 0 owns columns 0–7 (capital at 0,0), player 1 column 8 (capital at 8,0). */
  function field(money = 100) {
    const s = board(['000000001', '000000001', '000000001'], 'multi');
    s.tiles[idx(s, 0, 0)].feature = 'capital';
    s.tiles[idx(s, 0, 0)].money = money;
    s.tiles[idx(s, 8, 0)].feature = 'capital';
    return s;
  }
  const put = (s: GameState, c: number, r: number, special: Special) => {
    const t = s.tiles[idx(s, c, r)];
    t.unit = 1;
    t.special = special;
    return idx(s, c, r);
  };

  it('an archer shoots 2 tiles, kills the unit and leaves the tile to its owner', () => {
    const s = field();
    const enemy = idx(s, 8, 1);
    s.tiles[enemy].unit = 1;
    const archer = put(s, 6, 1, 'archer');
    expect(targetsFrom(s, archer).get(enemy)).toBe('shoot');
    const after = apply(s, { t: 'move', from: archer, to: enemy });
    expect(after.tiles[enemy]).toMatchObject({ unit: 0, owner: 1, feature: 'grave' });
    expect(after.tiles[archer]).toMatchObject({ unit: 1, special: 'archer', acted: true });
    // Three tiles away is out of reach.
    const far = field();
    far.tiles[enemy].unit = 1;
    expect(targetsFrom(far, put(far, 5, 1, 'archer')).has(enemy)).toBe(false);
  });

  it('a catapult shoots 3 tiles at strength 5 and knocks down a castle', () => {
    const s = field();
    const castle = idx(s, 8, 2);
    s.tiles[castle].feature = 'castle';
    const cat = put(s, 5, 2, 'catapult');
    expect(targetsFrom(s, cat).get(castle)).toBe('shoot');
    expect(apply(s, { t: 'move', from: cat, to: castle }).tiles[castle]).toMatchObject({ feature: null, owner: 1 });
    // An archer (strength 2) can't hurt a castle (defence 3).
    const s2 = field();
    s2.tiles[castle].feature = 'castle';
    expect(targetsFrom(s2, put(s2, 7, 2, 'archer')).has(castle)).toBe(false);
  });

  it('archers and catapults defend at 0 and never capture', () => {
    const s = field();
    const archer = put(s, 7, 1, 'archer');
    s.tiles[idx(s, 0, 0)].feature = null; // no capital nearby to protect it
    expect(defence(s, archer)).toBe(0);
    expect([...targetsFrom(s, archer).values()]).not.toContain('attack');
  });

  it('the raider moves 8 tiles and the guard costs 4 a turn', () => {
    expect(SPECIALS.raider.range).toBe(8);
    expect(SPECIALS.guard).toMatchObject({ cost: 24, wage: 4 });
  });

  it('upgrades cost about 20% more in total and follow the paths', () => {
    const s = field(100);
    const at = idx(s, 3, 1);
    s.tiles[at].unit = 1;
    expect(upgradePrice(s, at, 'scout')).toBe(Math.round(15 * 1.2 - 10)); // 8
    expect(upgradePrice(s, at, 'archer')).toBe(Math.round(20 * 1.2 - 10)); // 14
    expect(upgradePrice(s, at, 'raider')).toBe(null); // a peasant goes through the scout first
    let u = apply(s, { t: 'upgrade', at, kind: 'scout' });
    expect(u.tiles[at]).toMatchObject({ unit: 1, special: 'scout' });
    expect(u.tiles[idx(s, 0, 0)].money).toBe(92);
    u = apply(u, { t: 'upgrade', at, kind: 'raider' });
    expect(u.tiles[at].special).toBe('raider');
    expect(u.tiles[idx(s, 0, 0)].money).toBe(92 - Math.round(40 * 1.2 - 15));
    // Militia can't be upgraded, and nothing works under classic rules.
    const m = field(100);
    m.tiles[at].unit = 2;
    expect(upgradePrice(m, at, 'scout')).toBe(null);
    const c = { ...field(100), rules: 'classic' as const };
    c.tiles[at].unit = 1;
    expect(apply(c, { t: 'upgrade', at, kind: 'scout' })).toBe(c);
  });
});
