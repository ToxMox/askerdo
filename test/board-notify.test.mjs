/* This PC's side of a board that sends notifications. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createBoardNotify } from '../lib/board-notify.mjs';
import { changeDestinations, markMoved, readDestinations } from '../lib/destinations.mjs';
import { boardKeysFile, keptBoardFile, rememberedIn } from '../lib/notify-keys.mjs';
import { openKeys } from '../server/notify/keys.mjs';
import { seal } from '../server/notify/seal.mjs';
import { sendKeys } from '../lib/notify-cli.mjs';
import { openDb } from '../server/db.mjs';
import { migrate } from '../server/migrate.mjs';
import { createApi } from '../server/api.mjs';
import { runVerb } from '../server/verbs/index.mjs';
import { tempDir } from './helpers/sandbox.mjs';

/* a board whose sends go nowhere but `sent` */
function realBoard(t) {
  const db = openDb(':memory:');
  migrate(db);
  const sent = [];
  const api = createApi({ db, notify: { fetch: async (url, o) => { sent.push({ url, auth: o.headers.Authorization }); return new Response('{"id":"n1"}', { status: 200 }); } } });
  t.after(() => api.close());
  return { db, sent, call: async (name, input) => runVerb(db, name, input, { pc: 'studio' }) };
}

function pc(t, call, settings = { on: true, quietFrom: '', quietTo: '', categories: {} }) {
  const root = tempDir('nd-notify-', t);
  mkdirSync(join(root, 'board'), { recursive: true });
  const url = 'http://127.0.0.1:1';
  const own = {
    list: () => readDestinations(root), moved: (id, to) => markMoved(root, id, to), back: (id) => markMoved(root, id, null),
    drop: (id) => changeDestinations(root, { op: 'remove', id }),
  };
  const here = () => ({ mac: false, places: own.list().filter((d) => !d.movedTo).map((d) => ({ name: d.name, kind: d.kind, away: false })), settings });
  const side = createBoardNotify({ board: url, file: keptBoardFile(root), call, me: () => 'studio', here, own, remembered: rememberedIn(boardKeysFile(root)) });
  t.after(() => side.stop());
  return { root, side, own, url };
}

const settled = async (check) => { for (let i = 0; i < 100 && !check(); i += 1) await new Promise((r) => setTimeout(r, 10)); return check(); };

test('a PC sends by itself on an older board, and stops once the board has a place', async (t) => {
  const older = pc(t, async () => { throw Object.assign(new Error('no such verb'), { status: 404 }); });
  await older.side.sync();
  assert.deepEqual([older.side.on, older.side.sendsItself], [false, true]);

  const board = realBoard(t);
  const { side } = pc(t, board.call);
  await side.sync();
  assert.deepEqual([side.on, side.sendsItself], [true, true], 'the board draws the popups, and its first place is still to come');
  const { publicKey } = (await board.call('notifyView', {})).sealing;
  await board.call('notifyPlace', { op: 'add', place: { kind: 'ntfy', name: 'Phone' }, keys: { topic: seal(publicKey, 'ntfy', 'topic', 'poster-shop') } });
  await side.sync();
  assert.equal(side.sendsItself, false);
});

test('a PC whose own notifications were off joins quietly, and is left as it is where the board knows it already', async (t) => {
  const board = realBoard(t);
  await board.call('notifySet', { on: true });
  const off = { on: false, quietFrom: '', quietTo: '', categories: {} };
  const on = async () => (await board.call('notifyView', {})).popup.pcs[0].on;
  await pc(t, board.call, off).side.sync();
  assert.equal(await on(), false);
  /* switched on there, and the board is at another address now */
  await board.call('notifySet', { popup: { pcs: { studio: { on: true } } } });
  await pc(t, board.call, off).side.sync();
  assert.equal(await on(), true);
});

test('the press moves each place once; this PC keeps its copy until the board sent something, and takes it back from a board that lost it', async (t) => {
  const board = realBoard(t);
  const { side, root, own } = pc(t, board.call);
  const { destination } = changeDestinations(root, { op: 'add', destination: { kind: 'ntfy', name: 'Phone', topic: 'poster-shop', token: 'made-up', events: ['handoff'] } });
  await side.sync();
  assert.equal((await board.call('notifyView', {})).places.length, 0, 'nothing moves without the press');

  await board.call('notifySet', { move: 'studio' });
  await side.sync();
  assert.ok(await settled(() => own.list()[0].movedTo));
  let v = await board.call('notifyView', {});
  assert.deepEqual([v.places.length, v.ticks[v.places[0].id]], [1, ['handoff']]);

  /* a move cut short before this PC wrote it down goes on by itself, onto the same place */
  markMoved(root, destination.id, null);
  await side.sync();
  assert.ok(await settled(() => own.list()[0].movedTo));
  v = await board.call('notifyView', {});
  assert.equal(v.places.length, 1);

  await side.sync();
  assert.equal(own.list().length, 1, 'nothing was sent from there yet');
  assert.equal((await board.call('notifyTest', { id: v.places[0].id })).ok, true);
  assert.equal(board.sent.at(-1).auth, 'Bearer made-up');
  await side.sync();
  assert.equal(own.list().length, 0);

  const empty = realBoard(t);
  const other = pc(t, empty.call);
  changeDestinations(other.root, { op: 'add', destination: { kind: 'ntfy', name: 'Phone', topic: 'poster-shop' } });
  markMoved(other.root, other.own.list()[0].id, { id: 'd-0000aa', version: 99 });
  await other.side.sync();
  assert.equal(other.own.list()[0].movedTo, undefined);
});

test("a moved board's keys go over sealed for the new one, and never in the clear", async (t) => {
  const board = realBoard(t);
  const { root, url } = pc(t, board.call);
  const dir = join(root, 'board-host');
  const old = openKeys({ dir: join(dir, 'private') });
  const { publicKey } = (await board.call('notifyView', {})).sealing;
  /* the copy restored there has the place and not its keys */
  const { id } = await board.call('notifyPlace', { op: 'add', place: { kind: 'ntfy', name: 'Phone' }, keys: { topic: seal(publicKey, 'ntfy', 'topic', 'x') } });
  old.put(id, 'ntfy', { topic: 'poster-shop', token: 'made-up-old' }, '2027-01-01T00:00:00Z');
  const passed = [];
  const call = (name, input) => { passed.push(JSON.stringify(input)); return board.call(name, input); };
  assert.deepEqual(await sendKeys({ from: { dir, file: join(root, 'none') }, url, root, call }), { moved: 1, left: 0 });
  assert.ok(!passed.join().includes('made-up-old'));
  await board.call('notifyTest', { id });
  assert.equal(board.sent.at(-1).auth, 'Bearer made-up-old');
});
