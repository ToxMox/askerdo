import test from 'node:test';
import assert from 'node:assert/strict';
import { longTrack } from '../integration/t3/lab/long-track.mjs';
import { describeDecisions, describeTrack } from '../integration/t3/panel.mjs';
import { finishHeld } from '../integration/t3/ui/desktop.ts';
import { longestChain, mapLayout } from '../integration/t3/ui/trackLines.ts';
import { railCounts, railLayout } from '../integration/t3/ui/stationRail.ts';

test('review coverage is a subset of done, open reviews are a subset of remaining', () => {
  const view = longTrack();
  const track = describeTrack(view);
  const { counts, held, uncovered, coverage, rows } = track.map;
  assert.equal(held, true);
  assert.equal(uncovered, 1);
  assert.equal(coverage[0].id, 'T-276');
  assert.equal(track.done + rows.length, 281);
  assert.equal(rows.length - counts.reviews, 4);
  assert.deepEqual(counts, { running: 0, waiting: 5, ready: 0, reviews: 1, unconfirmed: 0 });
  assert.deepEqual(rows[0].waits, ['after Q4']);
  assert.deepEqual(rows.filter(row => row.look).map(row => row.id), ['T-278']);
  view.review.planned = 'T-281';
  assert.ok(!('reviewPlanned' in describeTrack(view).map));
  assert.equal(track.map.reviewDue, undefined);
  view.review.due = true;
  const due = describeTrack(view);
  assert.equal(due.map.held, false);
  assert.equal(due.map.reviewDue, true);
  assert.equal(due.map.reviewPlanned, 'T-281');
  for (const id of ['T-277', 'T-276', 'T-999', 'Private review']) {
    view.review.planned = id;
    assert.ok(!('reviewPlanned' in describeTrack(view).map), id);
  }
  view.review.planned = 'T-281';
  view.review.uncovered = [];
  const empty = describeTrack(view);
  assert.equal(empty.map.reviewDue, undefined);
  assert.ok(!('reviewPlanned' in empty.map));

  // The station rail counts as Claude's: its four stretches add up to the track, a held finish takes the last station.
  const rail = railCounts(track);
  assert.equal(rail.done + rail.review + rail.work + rail.togo, track.total);
  assert.deepEqual([rail.review, rail.revDone, rail.revOpen, rail.locked, rail.end], [1, track.map.reviewed, 1, true, false]);
  const wide = railLayout(rail, 850), narrow = railLayout(rail, 190), last = railLayout(rail, 90);
  assert.equal(wide.form, 'words');
  assert.ok(wide.width <= 850 && narrow.width <= 190 && last.width <= 90, JSON.stringify([wide.width, narrow.width, last.width]));
  assert.notEqual(narrow.form, 'words');
  assert.equal(last.form, 'fraction');
  for (const layout of [wide, narrow]) {
    const parts = Object.fromEntries(layout.stretches.map(part => [part.key, part]));
    assert.deepEqual(Object.keys(parts), ['done', 'review', 'togo']);
    assert.ok(parts.done.pinks >= 1 && parts.togo.pinks >= 1 && parts.togo.lock);
  }
  // A short track keeps a station a task; in hand reviews ride the bead, not the pink stations to go.
  const small = { ...track, done: 2, total: 6, map: { ...track.map, uncovered: 0, reviewed: 1, held: false, renumbered: 0,
    counts: { ...track.map.counts, running: 1, reviews: 2 }, rows: [{ id: 'T-9', name: 'Check', state: 'running', review: true, waits: [] }] } };
  const few = railCounts(small), drawn = railLayout(few, 300);
  assert.deepEqual([few.done, few.review, few.work, few.togo, few.revOpen, few.end], [2, 0, 1, 3, 1, false]);
  assert.deepEqual(drawn.stretches.map(part => [part.key, part.sides[0] + part.sides[1], part.pinks]), [['done', 2, 1], ['work', 0, 0], ['togo', 3, 1]]);
});

test('map bounds detail, shows names as written, preserves totals and omits raw state', () => {
  const view = longTrack();
  view.tasks = Array.from({ length: 1000 }, (_, i) => ({
    id: 'T-' + (300 + i), name: '/home/private', session: 'other', word: { is: 'unconfirmed', owner: 'hidden' },
  }));
  view.total = view.done + view.tasks.length;
  view.tasks[650].look = true;
  view.tasks[0].word.session = 'hidden';
  view.tasks[1].word.session = 'holder';
  const track = describeTrack(view);
  assert.equal(track.map.rows.length, 500);
  assert.equal(track.map.counts.unconfirmed, 1000);
  assert.equal(track.map.rows[0].name, '/home/private');
  assert.doesNotMatch(JSON.stringify(track), /other|hidden/);
  const paired = describeTrack(view, 'holder');
  assert.equal(paired.map.looks, 1);
  assert.deepEqual(paired.map.rows.filter(row => row.otherSession).map(row => row.id), [view.tasks[0].id]);
  assert.doesNotMatch(JSON.stringify(paired), /holder|hidden/);
  view.tasks[700].review = true;
  Object.assign(view.review, { due: true, planned: view.tasks[700].id });
  const planned = describeTrack(view);
  assert.equal(planned.map.rows.some(row => row.review), false);
  assert.equal(planned.map.reviewPlanned, 'T-1000');
});

test('the chain hides off-track labels', () => {
  const view = longTrack();
  view.critical = { length: 4, path: ['T-999', 'T-277', 'T-278', 'T-279'] };
  view.names = { 'T-999': 'Private sibling work' };
  view.tasks[0].progress = { done: 2, total: 3 };
  const track = describeTrack(view);
  assert.equal(track.facts.chain.total, 4);
  assert.equal(track.facts.chain.tasks.length, 3);
  assert.deepEqual(track.facts.chain.tasks[0], { id: 'T-999', name: '' });
  assert.doesNotMatch(JSON.stringify(track), /Private sibling work/);
  assert.deepEqual(track.map.rows[0].steps, { done: 2, total: 3 });
});

test('a map that cannot be drawn says why, and keeps the review lock', () => {
  // A dropped map says why on a track with tasks, never on an empty one, and carries no list.
  const older = longTrack(); delete older.tasks;
  const short = longTrack(); short.tasks.pop();
  const gaps = [describeTrack(older), describeTrack(short)];
  assert.deepEqual(gaps.map(track => [track.map, track.mapGap]), [[undefined, 'older'], [undefined, 'mismatch']]);
  // The board's review lock outlives the map, and a planned review lifts it only while work is open.
  const lost = (review, patch) => { const view = { ...longTrack(), ...patch, review }; delete view.tasks; return describeTrack(view); };
  const { review } = longTrack();
  for (const [track, held] of [[gaps[1], true], [lost(review), true], [lost({ ...review, planned: 'T-281' }), false],
    [lost({ ...review, planned: 'T-281' }, { done: longTrack().total }), true], [lost({ ...review, locked: false }), false],
    [lost(null), false], [lost(undefined), undefined]]) {
    assert.equal(finishHeld(track), held);
    assert.doesNotMatch(JSON.stringify(track), /T-276|T-281/);
  }
  const none = { ...longTrack(), done: 0, total: 0, readySet: [] }; delete none.tasks;
  assert.equal('mapGap' in describeTrack(none), false);
});

test('omitted rows, waits and reused numbers stay counted', () => {
  const view = longTrack();
  const [old] = view.review.uncovered;
  view.tasks = Array.from({ length: 620 }, (_, i) => ({
    id: 'T-' + (1000 + i), key: 'ab' + String(100000 + i), name: 'Task ' + i, ready: false,
    waitsOn: ['after Q9'], word: { is: [400, 610].includes(i) ? 'unconfirmed' : 'waiting', on: ['after Q9'] },
  }));
  view.tasks[0].word.on = Array.from({ length: 11 }, (_, i) => 'after T-' + (1010 + i));
  view.total = view.done + view.tasks.length;
  const { map } = describeTrack(view);
  const ids = map.rows.map(row => row.id);
  assert.equal(ids.length, 500);
  assert.deepEqual(ids.slice(-2), ['T-1498', 'T-1610']);
  assert.deepEqual([map.rows[0].waits.length, map.rows[0].moreWaits], [8, 3]);
  assert.ok(!('moreWaits' in map.rows[1]));
  // A question can link only to a row the panel loaded.
  const ask = gates => describeDecisions(view, [{ id: 'Q9', key: 'cc000009', kind: 'choice', track: view.id,
    status: 'open', name: 'Focus', gates }]);
  assert.equal(ask(['T-1498']).length, 1);
  for (const id of ['T-1499', 'T-1500', 'T-1609']) assert.deepEqual(ask([id]), [], id);

  Object.assign(view.review, { due: true, uncovered: [old, { id: 'T-1619', name: 'Finished earlier' }] });
  const panel = describeTrack(view), full = describeTrack(view, undefined, Infinity);
  assert.deepEqual([panel.map.uncovered, panel.map.renumbered, panel.map.coverage.map(t => t.id)], [1, 1, [old.id]]);
  assert.deepEqual([full.map.uncovered, full.map.coverage.length, full.map.rows.length], [2, 1, 620]);
  // Two finished tasks with one number are both ambiguous.
  view.review.uncovered = [old, { ...old, name: 'Later work' }];
  const repeated = describeTrack(view);
  assert.deepEqual([repeated.map.renumbered, repeated.map.coverage], [2, []]);
  assert.equal(repeated.map.reviewDue, true);
});

test('the station map draws only given links, keeps rails apart and survives a loop or a crowd', () => {
  const layout = (ids, waits, options) => mapLayout(ids, id => waits[id] ?? [], options);
  // Every link leaves its first task once and reaches its second once, or is counted as left out.
  const check = (result, waits, most = 5) => {
    const left = [], reached = [];
    for (const { stations } of result.lines) for (const { rails } of stations) {
      for (const { at, part, links } of rails) {
        assert.ok(at < most, 'past the last rail');
        for (const [on, to] of links) assert.ok(waits[to].includes(on), 'invented a line');
        if (part === 'out' || part === 'down') left.push(...links.map(String));
        if (part === 'in') reached.push(...links.map(String));
      }
      const through = rails.filter(rail => rail.part === 'through').map(rail => rail.at);
      assert.equal(new Set(through).size, through.length, 'two lines read as one');
    }
    assert.deepEqual([...left].sort(), [...reached].sort());
    assert.equal(new Set(left).size, left.length);
    assert.equal(left.length + result.undrawn, result.links);
    return result.lines.map(line => line.stations.map(row => row.id));
  };
  // Board order alone links nothing.
  assert.deepEqual(layout(['a', 'b', 'c'], {}), { lines: [], alone: ['a', 'b', 'c'], links: 0, undrawn: 0 });
  const waits = { d: ['b', 'c'], b: ['a'], c: ['a'], y: ['x', 'elsewhere'] };
  const fork = layout(['d', 'loose', 'c', 'x', 'b', 'a', 'y'], waits);
  const lines = check(fork, waits);
  assert.equal(fork.links, 5);
  assert.deepEqual(fork.alone, ['loose']);
  assert.equal(lines.length, 2);
  for (const [id, list] of Object.entries(waits)) for (const on of list) for (const line of lines)
    if (line.includes(on)) assert.ok(line.indexOf(on) < line.indexOf(id), on + ' stands above ' + id);
  assert.deepEqual(longestChain(fork, id => waits[id] ?? []).length, 3);
  const loop = { a: ['b'], b: ['a'] };
  assert.deepEqual(check(layout(['a', 'b'], loop), loop), [['a', 'b']]);
  const crowd = {}, ids = [];
  for (let i = 0; i < 9; i++) { ids.push('s' + i); crowd['t' + i] = ['s' + i, 's' + (i + 1) % 9, 's' + (i + 4) % 9]; }
  const dense = layout([...ids, ...Object.keys(crowd)], crowd);
  check(dense, crowd, 6);
  assert.ok(dense.undrawn > 0);
});
