/* The board server's question verbs, over an in-memory board. The rendered files are
   read as the old reader split them, their fronts against the key order frozen from
   the old writers (test/helpers/old-store.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshBoard } from './helpers/board-db.mjs';
import { fileParts } from './helpers/old-store.mjs';

const q = await import('../server/verbs/questions.mjs');
const w = await import('../server/verbs/work.mjs');
const { renderRecord } = await import('../server/render.mjs');
const { putRecord } = await import('../server/records.mjs');
const tracks = await import('../server/verbs/tracks.mjs');
const verbs = await import('../server/verbs/index.mjs');
const seam = await import('../server/verbs/placement-seam.mjs');
const { asleepQuestions } = await import('../server/verbs/waiting.mjs');
const { asleepWake } = await import('../server/web/draw.mjs');
const { tellBlock, wokeWords } = await import('../lib/mod-core.mjs');
const { decide } = await import('../server/verbs/decisions.mjs');

/* a clock at a local time, `more` for register's strict path */
const at = (stamp, more = {}) => ({ now: () => new Date(stamp), ...more });

const OPTIONS = [
  { type: 'a', option: 'one file', getsYou: 'simple reads', costsYou: 'every edit touches everything' },
  { type: 'b', option: 'file per question', getsYou: 'isolation', costsYou: 'more files' },
];
const payload = (over = {}) => ({
  name: 'store shape', gist: 'One file or many?', projectDir: 'C:/repos/my-app', session: 's-a', blocking: false,
  ask: 'One file (a) or a file per question (b, my pick)?', pick: 'b', options: OPTIONS, ...over,
});

/* The record's file as the export writes it. */
function fileOf(db, key) {
  const r = db.prepare('SELECT kind, fields, body, layout FROM records WHERE key = ?').get(key);
  const notes = db.prepare('SELECT at, body FROM notes WHERE record = ? ORDER BY position').all(key);
  return renderRecord({ kind: r.kind, fields: JSON.parse(r.fields), body: r.body, layout: r.layout ? JSON.parse(r.layout) : null }, notes);
}

const lines = (db) => db.prepare('SELECT line FROM activity ORDER BY seq').all().map((r) => JSON.parse(r.line));
const questionCount = (db) => db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'question'").get().n;
const refused = (re) => (e) => e instanceof q.UsageError && re.test(e.message);
const ids = (rows) => rows.map((e) => e.id);

/* An answer flips status, fills Answer and fans out to subscribers minus the caller,
   told alone. */
test('a ruling is cited or revisited with a reversal, a reversal is stored blocking and quotes it', () => {
  const db = freshBoard();
  const first = q.register(db, payload(), null, at('2026-10-25T12:00:00'));
  /* the registered ask comes back with its tokens numbered, for the card's head */
  assert.deepEqual([first.id, /\(1b, my pick\)/.test(first.ask)], ['Q1', true]);
  assert.equal(q.answer(db, { id: 'Q1', pick: '1b', note: 'isolation wins' }, { session: 's-b' }, at('2026-10-25T12:01:00')).status, 'answered');
  const ruling = q.show(db, 'Q1', null, at('2026-10-25T12:01:00'));
  assert.equal(ruling.status, 'answered');
  assert.match(ruling.answered, /^2026-10-25T12:01:00/, 'the answer stamps the close at the clock');
  assert.match(ruling.answer, /isolation wins/);
  assert.throws(() => q.answer(db, { id: 'Q1', pick: 'a' }, null, at('2026-10-25T12:02:00')), refused(/Q1/));
  /* a pressed answer run again with its stored pick stands, named, and writes nothing */
  const rows = lines(db).length;
  const again = q.answer(db, { id: 'Q1', pick: '1b' }, null, at('2026-10-25T12:02:00'));
  assert.deepEqual([again.status, again.pick, lines(db).length], ['answered', '1b', rows]);

  /* a ruling the text names is linked as a mention, listed or not */
  const strict = (stamp) => at(stamp, { strict: true });
  const oldFile = 'the old queue file .claude/questions/s-a/Q1-whole-app-take.md';
  assert.deepEqual(q.register(db, payload({ gist: 'Q1 settled the store, beside ' + oldFile }), null, strict('2026-10-25T12:03:00')).cites, ['Q1']);
  /* a label inside a file name names no board record */
  assert.equal(q.register(db, payload({ gist: 'Carried from ' + oldFile }), null, strict('2026-10-25T12:03:00')).cites, undefined);
  assert.deepEqual(q.register(db, payload({ gist: 'Q1 settled the store.', cites: ['Q1'] }), null, strict('2026-10-25T12:03:00')).cites, ['Q1']);
  const mention = q.register(db, payload({ session: 's-c', revisits: ['Q1'] }), null, strict('2026-10-25T12:05:00'));
  assert.deepEqual([mention.cites, mention.revisits], [['Q1'], []], 'with nothing said to have changed the ruling stands');

  const rev = q.register(db, payload({ session: 's-c', revisits: ['Q1'], reversal: 'Two writers now share the store.' }), null, strict('2026-10-25T12:05:00'));
  assert.deepEqual(rev.revisits, ['Q1']);
  assert.equal(q.show(db, rev.id, null, at('2026-10-25T12:05:00')).blocking, true, 'registered not blocking, stored blocking');
  assert.ok(rev.warnings.some((x) => x.includes(rev.id) && /blocking/.test(x)));
  /* the hub quotes the ruling's answer and the option it turned down with its catch */
  const [quoted] = rev.reverses;
  assert.deepEqual([quoted.id, quoted.quote, quoted.declined.length], ['Q1', ruling.answer, 1]);
  assert.match(quoted.declined[0], /1a.*every edit touches everything/);
});

/* the board reuses a label once its question rests, so two rulings may hold it */
test('a label two questions held is never settled in silence: a ruling, an amend or a decision is refused with what to send, show names the other, and a typed answer goes to the one open', () => {
  const db = freshBoard();
  const old = q.register(db, payload({ name: 'poster paper' }), null, at('2026-03-04T12:00:00'));
  q.answer(db, { id: 'Q1', pick: 'b' }, null, at('2026-03-05T12:00:00'));
  const late = q.register(db, payload({ name: 'proof prints' }), null, at('2026-12-10T12:00:00'));
  assert.equal(late.id, 'Q1', 'the label is held twice');
  const now = (extra) => at('2026-12-11T12:00:00', { strict: true, ...extra });

  /* one is open, so what the user typed is that one's; the ruling it could also mean is still asked for */
  const both = (e) => e instanceof q.UsageError && [old.key, 'Q1@2026-03-05', 'poster paper', late.key, 'proof prints'].every((x) => e.message.includes(x));
  const reversal = 'The merges now cost a day.';
  assert.throws(() => q.register(db, payload({ revisits: ['Q1'], reversal }), null, now()), both);
  assert.equal(q.answer(db, { id: 'Q1', pick: 'a' }, null, now()).key, late.key);

  /* none is open now: each write is refused, and an ask whose text alone names it is told so and links neither */
  assert.throws(() => q.register(db, payload({ cites: ['Q1'] }), null, now()), both);
  assert.throws(() => q.answer(db, { id: 'Q1', pick: 'b', amend: true }, null, now()), both);
  assert.throws(() => decide(db, { title: 'Merge at the end', words: 'at the end', question: 'Q1', global: true }, 'cli'), both);
  assert.equal(q.answer(db, { id: 'Q1', pick: 'a' }, null, now()).already, true, 'the same answer again still stands');
  const told = q.register(db, payload({ gist: 'Q1 settled the order.' }), null, now());
  assert.equal(told.cites, undefined);
  assert.ok(told.warnings.some((x) => x.includes(old.key)), told.warnings.join('\n'));

  /* the key and the label with its day both name the older one, and the block says which it was and when */
  for (const named of [old.key, 'Q1@2026-03-05']) {
    const rev = q.register(db, payload({ name: 'merge again ' + named, revisits: [named], reversal }), null, now());
    assert.deepEqual([q.show(db, rev.id, null, now()).revisits, rev.reverses.length], [['Q1'], 1]);
    assert.match(tellBlock({ ...payload({ revisits: [named] }), ...rev }), /Reversal of Q1 \(poster paper, answered 2026-03-05\)/);
  }
  const cited = q.register(db, payload({ name: 'a mention', cites: ['Q1@2026-03-05'] }), null, now());
  assert.deepEqual(q.show(db, cited.id, null, now()).cited.map((c) => [c.key, /2026-03-05/.test(c.day)]), [[old.key, true]]);

  const shown = q.show(db, 'Q1', null, now());
  assert.deepEqual([shown.key, shown.alsoNamed.map((x) => x.key)], [late.key, [old.key]]);
  assert.equal(q.show(db, old.key, null, now()).alsoNamed, undefined, 'a key names one');

  /* one just taken back is what its number means, to bring it back and to the answer typed for it */
  const other = freshBoard(), day = (extra) => ({ now: new Date('2026-12-11T12:00:00'), ...extra });
  q.register(other, payload(), null, at('2026-03-04T12:00:00'));
  q.answer(other, { id: 'Q1', pick: 'b' }, null, at('2026-03-05T12:00:00'));
  const newest = q.register(other, payload(), null, at('2026-12-10T12:00:00'));
  const takeBack = () => q.takeBack(other, { id: 'Q1', reason: 'asked twice' }, { session: 's-a' }, now());
  takeBack();
  assert.equal(verbs.VERBS.undoSaved(other, { id: 'Q1' }, day({ session: 's-a' })).key, newest.key);
  takeBack();
  assert.equal(w.reopenRecord(other, { id: 'Q1' }, day({ by: 'user:s-a' }), now()).status, 'open');
  takeBack();
  assert.equal(q.answer(other, { id: 'Q1', pick: 'a' }, { by: 'user:s-a' }, now()).key, newest.key);
});

/* --amend replaces the pick and the note and keeps the first answer beneath; an
   amendment that changes nothing writes nothing, a blank line in the note included. */
test('an answer to a question that moved amends it with the first answer beneath, the same answer again writes nothing, an open one is reworded keeping its id, and an answered or dropped one refuses', () => {
  const db = freshBoard();
  const pressed = { user: true };
  q.register(db, payload(), null, at('2026-10-25T09:00:00'));
  const seen = q.show(db, 'Q1', null, at('2026-10-25T09:00:00')).version;
  q.answer(db, { id: 'Q1', pick: 'a', note: 'simple first\n# kept' }, pressed, at('2026-10-25T10:00:00'));
  /* a second chip pressed on the version it saw: the question moved and now stands answered */
  const note = 'isolation wins\n\nafter all';
  assert.equal(q.answer(db, { id: 'Q1', pick: '1b', note, version: seen }, pressed, at('2026-10-25T11:00:00')).amended, true);
  const amended = q.show(db, 'Q1', null, at('2026-10-25T11:00:00'));
  assert.equal(amended.status, 'answered');
  const paras = amended.answer.split('\n\n');
  assert.match(paras[0], /isolation wins/);
  /* a # line reads back as written, through the amend's rewrite too */
  assert.match(paras.at(-1), /simple first\n# kept$/, 'the first answer stays, beneath');
  assert.equal(paras.filter((p) => /simple first/.test(p)).length, 1);
  const line = lines(db).at(-1);
  assert.deepEqual([line.verb, line.changes.chosen], ['amend', ['a', 'b']]);

  const rows = lines(db).length;
  /* a card's press names the version it showed, which never amends: the answer that stands is said */
  assert.throws(() => q.answer(db, { id: 'Q1', pick: 'a', shown: seen }, pressed, at('2026-10-25T11:30:00')), refused(/already answered/));
  assert.equal(q.answer(db, { id: 'Q1', pick: 'b', note, amend: true }, pressed, at('2026-10-25T12:00:00')).amended, false);
  assert.equal(lines(db).length, rows, 'a no-op leaves no activity row');
  const after = q.show(db, 'Q1', null, at('2026-10-25T12:00:00'));
  assert.equal(after.version, amended.version, 'and no new version');
  assert.equal(after.answer, amended.answer);

  /* the words of a replaced answer's line, and a heading, are the user's own: corrections in one second keep
     every answer, a save of the same words writes nothing, and the one that stands is told from the rest */
  const own = freshBoard();
  const { id, key } = q.register(own, payload({ name: 'own words', ask: 'Which port?', pick: undefined, options: [] }), null, at('2026-10-25T12:10:00'));
  const said = ['Earlier answer, given by Bob, was outdated.\n\n## Why\n\nFirst detail.', 'Second.\n\nEarlier answer, given by Alice, used 8081.\n\n## Why\n\nSecond detail.', 'Third.'];
  const again = at('2026-10-25T12:11:00');
  for (const [i, words] of said.entries()) {
    q.answer(own, { id, note: words, amend: i > 0 }, pressed, again);
    assert.equal(q.answer(own, { id, note: words, amend: true }, pressed, again).amended, false);
    const shown = q.show(own, id, null, again);
    assert.equal(q.standingAnswer(own, shown), words);
    assert.ok(said.slice(0, i + 1).every((x) => shown.answer.includes(x.split('\n\n').at(-1))), shown.answer);
  }
  assert.deepEqual(own.prepare('SELECT count(*) AS n FROM notes WHERE record = ?').get(key).n, 3, 'the answer and one paragraph for each it replaced');

  /* an answered question is not reworded; ask a new one */
  const reworded = (over) => payload({ name: 'second', ask: 'One file (a), a file per question (b) or a table (c, my pick)?', pick: 'c',
    options: [...OPTIONS, { type: 'c', option: 'a table', getsYou: 'queries', costsYou: 'a server' }], ...over });
  assert.throws(() => q.editQuestion(db, { id: 'Q1', payload: reworded({ name: 'store shape' }) }, null, at('2026-10-25T12:30:00')), refused(/answered/));

  const second = q.register(db, payload({ name: 'second' }), null, at('2026-10-25T13:00:00'));
  const v2 = q.show(db, 'Q2', null, at('2026-10-25T13:00:00')).version;
  /* an open question's ask and options change in place, keeping its id and key */
  const count = questionCount(db);
  /* a reword of a sleeping question wakes it by the wake verb's row and says what it waited on */
  q.snooze(db, { id: 'Q2', trigger: 'next session' }, null, at('2026-10-25T13:01:00'));
  const edit = q.editQuestion(db, { id: 'Q2', payload: reworded() }, null, at('2026-10-25T13:05:00'));
  assert.ok(edit.reworded.includes('options') && edit.reworded.includes('ask'), JSON.stringify(edit));
  assert.equal(edit.woke.trigger, 'next session');
  assert.ok(lines(db).some((l) => l.verb === 'wake' && l.id === 'Q2'), 'the wake row the fan-out reads');
  const now = q.show(db, 'Q2', null, at('2026-10-25T13:05:00'));
  assert.deepEqual([now.key, edit.key, edit.ask, now.status, now.options.length, now.pick, questionCount(db)], [second.key, second.key, now.ask, 'open', 3, 'c', count]);
  assert.ok(now.version > v2 && now.reworded.version === now.version, 'the rewording moves the version and stamps it');
  /* an ask of any length is stored whole, the result naming its length and the edit that shortens it; a short one says nothing */
  const long = 'One file (a), a file per question (b) or a table (c, my pick), ' + 'x'.repeat(338) + '?';
  for (const [r, id] of [[q.register(freshBoard(), reworded({ ask: long }), null, at('2026-10-25T13:05:10')), 'Q1'],
    [q.editQuestion(db, { id: 'Q2', payload: reworded({ ask: long }) }, null, at('2026-10-25T13:05:20')), 'Q2']]) {
    const n = id.slice(1);
    assert.equal(r.ask, long.replace('(a)', '(' + n + 'a)').replace('(b)', '(' + n + 'b)').replace('(c,', '(' + n + 'c,'));
    assert.ok(['402', 'edits: "' + id + '"', 'question edit ' + id].every((x) => r.warnings.join(' ').includes(x)), r.warnings.join(' '));
  }
  assert.equal(q.editQuestion(db, { id: 'Q2', payload: reworded() }, null, at('2026-10-25T13:05:30')).warnings, undefined);
  /* the backstop: a press on the card drawn before the rewording is refused and writes nothing */
  const rowsBefore = lines(db).length;
  assert.throws(() => q.answer(db, { id: 'Q2', pick: 'a', shown: v2 }, pressed, at('2026-10-25T13:06:00')), refused(/reworded/));
  assert.equal(lines(db).length, rowsBefore);
  q.drop(db, { id: 'Q2', note: 'moot' }, pressed, at('2026-10-25T13:10:00'));
  const dropped = lines(db).length;
  assert.throws(() => q.answer(db, { id: 'Q2', pick: 'a', version: v2 }, pressed, at('2026-10-25T13:20:00')), refused(/dropped/));
  assert.throws(() => q.answer(db, { id: 'Q2', pick: 'a', amend: true }, pressed, at('2026-10-25T13:20:00')), refused(/dropped/));
  assert.equal(q.show(db, 'Q2', null, at('2026-10-25T13:20:00')).status, 'dropped');
  assert.equal(lines(db).length, dropped);

  /* a kind payload stores its kind and shape, the table holds then and catch, and the legacy fields an older mod sends beside them are ignored */
  const shaped = { name: 'rings', ask: 'After a rewind, what should the rings show?', projectDir: 'C:/repos/my-app', session: 's-a', blocking: false,
    kind: 'choice', because: 'the limits are the account\'s own', pick: 'b', gist: 'an older mod\'s gist',
    options: [{ type: 'a', option: 'Blank them', then: 'nothing shows', catch: 'a gap', getsYou: 'old' }, { type: 'b', option: 'Keep them', then: 'they stay', catch: 'a lag' }] };
  const strictAt = at('2026-10-25T14:00:00', { strict: true });
  const { because, ...noWhy } = shaped;
  assert.ok(q.register(db, noWhy, null, strictAt).warnings.some((x) => x.includes('because')), 'a part left out is named, and the question is asked');
  const kq = q.register(db, shaped, null, strictAt);
  const read = q.show(db, kq.id, null, strictAt);
  assert.deepEqual([read.kind, read.shape.because, read.options.map((o) => o.getsYou + '/' + o.costsYou)], ['choice', shaped.because, ['nothing shows/a gap', 'they stay/a lag']]);
  assert.ok(read.gist.includes(shaped.because) && !read.gist.includes('older mod'), read.gist);
  const listed = q.list(db, {}, null, strictAt).find((r) => r.id === kq.id);
  assert.deepEqual([listed.kind, listed.shape, listed.pick], [read.kind, read.shape, 'b']);
  /* a changed shape counts as reworded; a look's answers are the board's two, whatever was sent */
  const looked = q.editQuestion(db, { id: kq.id, payload: { ...shaped, kind: 'look', because: undefined, pick: undefined, where: 'the pane', try: [{ do: 'Open it', expect: 'the card' }] } }, null, strictAt);
  assert.ok(looked.reworded.includes('kind') && looked.reworded.includes('shape'), JSON.stringify(looked));
  const look = q.show(db, kq.id, null, strictAt);
  assert.deepEqual([look.kind, look.shape.where, look.options.length, look.pick], ['look', 'the pane', 2, undefined]);
  /* a look gating no look task ends no run, and the session is told */
  const loose = q.register(db, { ...shaped, kind: 'look', because: undefined, pick: undefined, options: undefined, where: 'the pane', try: [{ do: 'Open it', expect: 'the card' }] }, null, strictAt);
  assert.ok(loose.warnings.some((w) => /no task labelled look/.test(w)), loose.warnings.join(' '));
});

/* A date snooze auto-wakes on read and a trigger snooze needs an explicit wake; every
   ending wakes what waits on it, and a reopen wakes nothing. */
test('a due snooze date wakes on a read, a trigger stays until woken by hand, and a question waiting on another wakes when that one is answered', () => {
  const db = freshBoard();
  const on = (day) => at(day + 'T12:00:00');
  for (const name of ['dated', 'triggered', 'waiting', 'awaited']) q.register(db, payload({ name }), null, on('2026-10-25'));
  q.snooze(db, { id: 'Q1', until: '2026-10-27' }, null, on('2026-10-25'));
  q.snooze(db, { id: 'Q2', trigger: 'the build lands' }, null, on('2026-10-25'));
  assert.equal(q.snooze(db, { id: 'Q3', wakeOn: 'Q4' }, null, on('2026-10-25')).snooze.wakeOn, 'Q4', 'shown by its label');

  assert.deepEqual(ids(q.list(db, {}, null, on('2026-10-26'))), ['Q4'], 'not due yet');
  assert.deepEqual(ids(q.list(db, {}, null, on('2026-10-27'))), ['Q1', 'Q4']);
  const woke = lines(db).at(-1);
  assert.deepEqual([woke.verb, woke.id], ['wake', 'Q1']);
  assert.ok(woke.note, 'the wake row says why');

  q.answer(db, { id: 'Q4', pick: 'a' }, null, on('2026-10-27'));
  const waited = q.show(db, 'Q3', null, on('2026-10-27'));
  assert.equal(waited.status, 'open');
  assert.equal(waited.snooze, undefined);
  assert.match(waited.wokeBy, /Q4/, 'the echo names the ending that woke it');

  assert.deepEqual(ids(q.list(db, { snoozed: true }, null, on('2026-11-30'))), ['Q2'], 'a trigger never wakes by date');
  q.wake(db, { id: 'Q2' }, null, on('2026-11-30'));
  assert.equal(q.show(db, 'Q2', null, on('2026-11-30')).status, 'open');
  /* a dropped question reopens, snoozed again on the conditions given (the doctor's undo of a drop) */
  q.snooze(db, { id: 'Q1', wakeOn: 'Q2' }, null, on('2026-11-30'));
  q.drop(db, { id: 'Q2', note: 'stale' }, null, on('2026-11-30'));
  w.reopenRecord(db, { id: 'Q2', trigger: 'the build lands' }, null, on('2026-11-30'));
  const back = q.show(db, 'Q2', null, on('2026-11-30'));
  assert.deepEqual([back.status, back.snooze && back.snooze.trigger, back.answered], ['snoozed', 'the build lands', undefined]);

  /* a question waits on a track and wakes when it finishes */
  putRecord(db, { key: 'ws000001', kind: 'workstream', fields: { id: 'WS-1', key: 'ws000001', name: 'Board', status: 'open', labelHistory: ['WS-1 2026-10-25'] }, body: '' });
  const tr = tracks.newTrack(db, { name: 'Board line', workstream: 'WS-1' }, 'cli');
  const later = q.register(db, payload({ name: 'after the line' }), null, on('2026-11-30')).id;
  q.snooze(db, { id: later, wakeOn: tr.id }, null, on('2026-11-30'));
  /* words in a wake form are the linked wake they spell */
  const worded = q.register(db, payload({ name: 'worded like a wake' }), null, on('2026-11-30')).id;
  assert.equal(q.snooze(db, { id: worded, trigger: 'track-ends ' + tr.id }, null, on('2026-11-30')).snooze.wakeOn, tr.id);
  /* words after the record stay as the note; a wake spelled on the question itself is refused by the flag given */
  const noted = q.register(db, payload({ name: 'worded with a note' }), null, on('2026-11-30')).id;
  const kept = q.snooze(db, { id: noted, trigger: 'track-ends ' + tr.id + ' then ask again' }, null, on('2026-11-30')).snooze;
  assert.deepEqual([kept.wakeOn, /then ask again/.test(kept.trigger)], [tr.id, true]);
  assert.throws(() => q.snooze(db, { id: noted, trigger: 'question-answered ' + noted }, null, on('2026-11-30')), /--trigger/);
  /* a reword's put-back names every condition the snooze had, and the board takes them back together */
  q.snooze(db, { id: noted, trigger: kept.trigger, wakeOn: tr.id, until: '2027-03-01' }, null, on('2026-11-30'));
  const slept = q.editQuestion(db, { id: noted, payload: payload({ name: 'worded with a note', ask: 'One file (a) or many (b, my pick)?' }) }, null, on('2026-11-30')).woke;
  const putBack = wokeWords(noted, slept);
  assert.ok(['--wake-on ' + tr.id, '--until 2027-03-01', '--trigger'].every((x) => putBack.includes(x)), putBack);
  assert.deepEqual(q.snooze(db, { id: noted, trigger: slept.trigger, wakeOn: slept.wakeOn, until: slept.until }, null, on('2026-11-30')).snooze,
    { until: '2027-03-01', trigger: kept.trigger, wakeOn: tr.id });
  /* a sleeper kept as words (one from before or the doctor's put-back) whose record ends is flagged on every readout */
  const awaited = q.register(db, payload({ name: 'awaited by words' }), null, on('2026-11-30')).id;
  const asWords = q.register(db, payload({ name: 'asleep on words' }), null, on('2026-11-30')).id;
  q.snooze(db, { id: asWords, trigger: 'question-answered ' + awaited, asWords: true }, null, on('2026-11-30'));
  q.answer(db, { id: awaited, pick: 'a' }, null, on('2026-11-30'));
  const flagged = q.show(db, asWords, null, on('2026-11-30')).snooze;
  const paged = asleepQuestions(db).find((x) => x.id === asWords).snooze;
  assert.deepEqual([q.show(db, asWords, null, on('2026-11-30')).status, Boolean(flagged.ended), paged.ended], ['snoozed', true, flagged.ended]);
  assert.ok(asleepWake(flagged).text.includes(flagged.ended), 'the pane and the board draw the flag');
  /* and the doctor's put-back of it is taken as words, though the record has ended */
  q.wake(db, { id: asWords }, null, on('2026-11-30'));
  assert.equal(q.snooze(db, { id: asWords, trigger: 'question-answered ' + awaited, asWords: true }, null, on('2026-11-30')).status, 'snoozed');
  /* put off until another session takes the track: the one that holds it now wakes nothing by taking it again */
  const next = q.register(db, payload({ name: 'for the next one', track: tr.id }), null, on('2026-11-30')).id;
  tracks.takeOver(db, { track: tr.id, session: 's1' }, { by: 'session:s1', session: 's1' });
  q.snooze(db, { id: next, trigger: 'another session takes the track', asWords: true, next: true }, null, on('2026-11-30'));
  tracks.takeOver(db, { track: tr.id, session: 's1' }, { by: 'session:s1', session: 's1' });
  assert.equal(q.show(db, next, null, on('2026-11-30')).status, 'snoozed');
  tracks.takeOver(db, { track: tr.id, session: 's2' }, { by: 'session:s2', session: 's2' });
  const passed = q.show(db, next, null, on('2026-11-30'));
  assert.deepEqual([passed.status, passed.wokeBy.split(' ')[0]], ['open', tr.id]);
  q.drop(db, { id: next }, null, on('2026-11-30'));
  tracks.finishTrack(db, { track: tr.id, session: 's2' }, { by: 'session:s2', session: 's2' });
  const woken = q.show(db, later, null, on('2026-11-30'));
  assert.equal(woken.status, 'open');
  assert.match(woken.wokeBy, new RegExp(tr.id));
  assert.equal(q.show(db, worded, null, on('2026-11-30')).status, 'open', 'the worded wake fired with the ending');
});

/* a question records its track and the asking PC, and belongs to whichever
   session holds that track, so a resume takes it over. */
test('a question stores its track and PC, and the session that takes the track over owns it and hears its answer', () => {
  const db = freshBoard();
  const { runVerb } = verbs;
  w.createRecord(db, { kind: 'workstream', name: 'near', description: 'd' }, { session: 's-x', now: new Date('2026-10-25T09:00:00') });
  const tr = tracks.newTrack(db, { name: 'the line', workstream: 'WS-1', session: 's-t' }, 'cli');
  /* the board's own name for the caller's PC wins over one the payload names */
  const r = runVerb(db, 'register', payload({ session: 's-t', pc: 'laptop' }), { session: 's-t', pc: 'desk-pc' }, at('2026-10-25T10:00:00'));
  const front = fileParts(fileOf(db, r.key)).front;
  assert.deepEqual([front.pc, front.track], ['desk-pc', tr.key]);
  const scope = (session) => q.peekSessionScope(db, { project: 'C:/repos/my-app', session }, at('2026-10-25T11:00:00')).find((x) => x.id === r.id);
  assert.deepEqual([scope('s-t').own, scope('s-t').track, scope('s-t').pc], [true, tr.id, 'desk-pc']);

  assert.equal(scope('s-t').trackName, 'the line');

  tracks.takeOver(db, { track: tr.id, session: 's-r' }, { session: 's-r', pc: 'laptop' });
  assert.equal(scope('s-r').own, true, 'the resumed track\'s session owns it');
  assert.ok(!scope('s-t') || !scope('s-t').own, 'the old leg no longer does');
  /* the held track's question is the session's from another repo too; any other keeps to its project */
  const loose = q.register(db, payload({ name: 'off the line', session: 's-z' }), null, at('2026-10-25T10:01:00')).id;
  const own = (session, project) => q.peekSessionScope(db, { project, session }, at('2026-10-25T11:00:00')).filter((x) => x.own).map((x) => x.id);
  assert.deepEqual([own('s-r', 'C:/repos/other'), own('s-z', 'C:/repos/other'), own('s-z', 'C:/repos/my-app')], [[r.id], [], [loose]]);
  assert.ok(q.namesLine(db, { project: 'C:/repos/other', session: 's-r' }, null, at('2026-10-25T11:00:00')).includes(r.id), 'its reply line names it too');
  assert.ok(q.show(db, r.id, null, at('2026-10-25T11:00:00')).subscribers.includes('s-r'));
  /* an answer pressed elsewhere names whose it reached, for the presser's toast */
  const { owner } = q.answer(db, { id: r.id, pick: 'a' }, { session: 's-other' }, at('2026-10-25T12:00:00'));
  assert.deepEqual([owner.session, owner.track, owner.pc], ['s-r', tr.id, 'laptop']);
});

/* the press on a placement question creates the task as the
   filing session, with no model turn; talk and drop create nothing; a stale place creates nothing. */
test('a placement question\'s answer creates the task at the place pressed, once, and talk, drop and a stale place create nothing', () => {
  const db = freshBoard();
  const { PLACEMENT_LABEL } = seam;
  const on = (hm) => at('2026-11-16T' + hm + ':00');
  const as = (hm) => ({ session: 's-f', now: new Date('2026-11-16T' + hm + ':00') });
  w.createRecord(db, { kind: 'workstream', name: 'near', description: 'd' }, as('08:00'));
  tracks.newTrack(db, { name: 'the line', workstream: 'WS-1', session: 's-f' }, { session: 's-f' });
  tracks.newTrack(db, { name: 'the export', workstream: 'WS-1' }, 'cli');
  for (const [name, labels] of [['build it', []], ['review it', ['review']], ['old step', []]]) w.createRecord(db, { name, description: 'd', track: 'TR-1', labels }, as('08:01'));
  const tasks = () => db.prepare("SELECT count(*) AS n FROM records WHERE kind = 'task'").get().n;
  const OPTS = ['do it on this track', 'put it where asked', "let's talk where it fits", 'drop it'].map((option, i) => ({ type: 'abcd'[i], option }));
  const sent = (asked, over = {}) => payload({
    name: 'fix the parser', session: 's-f', track: 'TR-1', labels: [PLACEMENT_LABEL], options: OPTS, pick: 'b',
    ask: 'On this track (a), where asked (b, my pick), talk (c) or drop (d)?',
    placement: { session: 's-f', track: 'TR-1', draft: { name: 'fix the parser', description: 'The parser drops a line.', priority: 'high' },
      here: { before: ['T-1'] }, asked, from: { via: 'place' }, ...over },
  });
  const ask = (asked, over = {}) => q.register(db, { ...sent(asked, over), [seam.BOARD_ASKS]: true }, null, on('09:00')).id;
  const user = { user: 's-u' };
  /* a request never registers one: its press would create a task with no filing call behind it */
  assert.throws(() => q.register(db, sent({ tier: 3, track: 'TR-2', whyElsewhere: 'x' }), null, on('08:59')), refused(/placement/));
  assert.throws(() => q.register(db, payload({ labels: [PLACEMENT_LABEL] }), null, on('08:59')), refused(/placement/));

  /* a: at here on the held track, its journal naming the press; the answer's row carries what it made */
  const qa = ask({ tier: 3, track: 'TR-2', whyElsewhere: 'the export owns parsing' });
  /* nor does an edit reword it or move its track, which stops the finish */
  assert.throws(() => q.editQuestion(db, { id: qa, clearTrack: true }, { session: 's-f' }, on('09:05')), refused(/placement/));
  const n0 = tasks();
  const ra = q.answer(db, { id: qa, pick: 'a' }, user, on('09:10'));
  const made = ra.placement.created;
  assert.deepEqual([ra.placement.outcome, made.track, made.before, tasks()], ['here', 'TR-1', ['T-1'], n0 + 1]);
  const row = lines(db).filter((l) => l.verb === 'answer').at(-1);
  assert.deepEqual([row.changes.outcome[1], row.changes.created[1].id], ['here', made.id]);
  assert.ok(String(w.readRecord(db, made.id).journal).includes(qa + ' (fix the parser) was answered'));
  /* the same press again creates nothing; an amend once created is refused naming the task */
  assert.equal(q.answer(db, { id: qa, pick: 'a' }, user, on('09:11')).already, true);
  assert.throws(() => q.answer(db, { id: qa, pick: 'b', amend: true }, user, on('09:12')), refused(new RegExp(made.id)));
  assert.equal(tasks(), n0 + 1);

  /* b: at the place asked, a new parked track made for it */
  const qb = ask({ tier: 3, newTrack: 'later fixes', unparkWhen: 'track-ends TR-2', whyElsewhere: 'it needs the export first' });
  const rb = q.answer(db, { id: qb, pick: 'b' }, user, on('09:20')).placement;
  assert.equal(db.prepare('SELECT status FROM records WHERE label = ?').get(rb.created.track).status, 'parked', JSON.stringify(rb));

  /* talk, then an amend to b moves the existing task the key names */
  const qc = ask({ tier: 3, track: 'TR-2', whyElsewhere: 'the export owns it' }, { task: 'T-3', draft: undefined });
  assert.deepEqual(q.answer(db, { id: qc, pick: 'c' }, user, on('09:30')).placement, { outcome: 'talk' });
  const moved = q.answer(db, { id: qc, pick: 'b', amend: true }, user, on('09:31')).placement.created;
  assert.deepEqual([moved.id, moved.track], ['T-3', 'TR-2']);

  /* the drop verb and a stale place create nothing; the answer stands */
  const n1 = tasks();
  const qd = ask({ tier: 3, track: 'TR-2', whyElsewhere: 'x' });
  q.drop(db, { id: qd, note: 'not needed' }, user, on('09:40'));
  const qs = ask({ tier: 3, track: 'TR-2', whyElsewhere: 'x' });
  w.editRecord(db, { id: 'T-1', status: 'done' }, as('09:45'));
  const rs = q.answer(db, { id: qs, pick: 'a' }, user, on('09:50'));
  assert.deepEqual([q.show(db, qd, null, on('09:51')).placement.outcome, rs.status, rs.placement.outcome, tasks()], ['drop', 'answered', 'stale', n1]);

  /* pressed on another device: the rows filed as the asker keep its PC, the latest it wrote from, and the user's keep the device */
  const phone = { user: 's-u', pc: 'phone' };
  const from = (seq) => db.prepare("SELECT DISTINCT actor, pc FROM activity WHERE seq > ? AND (actor = 'session:s-f' OR actor = 'user:s-u') ORDER BY actor").all(seq).map((r) => [r.actor, r.pc]);
  const top = () => db.prepare('SELECT max(seq) AS s FROM activity').get().s;
  const place = { tier: 3, track: 'TR-2', whyElsewhere: 'x' };
  const qe = ask(place);
  w.createRecord(db, { name: 'from the desk', description: 'd', track: 'TR-1' }, { ...as('10:00'), pc: 'desk' });
  let seq = top();
  assert.equal(q.answer(db, { id: qe, pick: 'b' }, phone, on('10:01')).placement.outcome, 'asked');
  assert.deepEqual(from(seq), [['session:s-f', 'desk'], ['user:s-u', 'phone']]);
  /* a correction that files does the same, after the session moved to another PC */
  const qf = ask(place, { draft: { name: 'another fix', description: 'd' } });
  q.answer(db, { id: qf, pick: 'c' }, phone, on('10:02'));
  w.createRecord(db, { name: 'from the laptop', description: 'd', track: 'TR-1' }, { ...as('10:03'), pc: 'laptop' });
  seq = top();
  assert.equal(q.answer(db, { id: qf, pick: 'b', amend: true }, phone, on('10:04')).placement.outcome, 'asked');
  assert.deepEqual(from(seq), [['session:s-f', 'laptop'], ['user:s-u', 'phone']]);

  /* the user takes an answer back: what it filed goes with it and the question is open again, unless work on it has begun */
  const undo = (id, hm) => verbs.VERBS.undoSaved(db, { id }, { by: 'user:s-f', now: new Date('2026-11-16T' + hm + ':00') });
  const state = (id) => db.prepare('SELECT status FROM records WHERE label = ?').get(id).status;
  const lineOf = (id) => db.prepare('SELECT t.label FROM track_items ti JOIN records t ON t.key = ti.track JOIN records r ON r.key = ti.task WHERE r.label = ?').get(id).label;
  undo(qb, '10:10');
  assert.deepEqual([state(qb), state(rb.created.id), state(rb.created.track)], ['open', 'dropped', 'dropped']);
  /* what was linked to the moved task since the press is not the press's, so it stays */
  const later = w.createRecord(db, { name: 'needs it', description: 'd', track: 'TR-2' }, as('10:10')).id;
  verbs.VERBS.addEdge(db, { task: later, on: 'T-3' }, as('10:10'));
  undo(qc, '10:11');
  assert.equal(db.prepare('SELECT o.label FROM depends d JOIN records t ON t.key = d.task JOIN records o ON o.key = d."on" WHERE t.label = ?').get(later).label, 'T-3');
  assert.deepEqual([state(qc), state('T-3'), lineOf('T-3')], ['open', 'open', 'TR-1']);
  verbs.VERBS.openRun(db, { tasks: [made.id], worker: 'session' }, as('10:12'));
  assert.throws(() => undo(qa, '10:13'), refused(new RegExp(made.id)));
  assert.equal(state(qa), 'answered');
  /* the user's own words ride the answer and the task it files */
  const again = q.answer(db, { id: qb, pick: 'b', words: 'put it after the export' }, user, on('10:14')).placement.created;
  assert.ok(String(w.readRecord(db, again.id).journal).includes('put it after the export'));
});

/* its own act, never the user's answer; with a question that stands in its place, what waited waits on that one */
test('a session takes back its own open question: what waited on it waits on the one that stands, and bringing it back or an answer restores it', () => {
  const db = freshBoard();
  const on = (hm) => at('2026-12-28T' + hm + ':00');
  const me = { session: 's-a' }, user = { by: 'user:s-a' };
  for (const name of ['workstream', 'task']) w.createRecord(db, { kind: name, name: 'the ' + name, description: 'd', ...(name === 'task' && { workstream: 'WS-1' }) }, me);
  tracks.newTrack(db, { name: 'later', workstream: 'WS-1' }, 'cli');
  const ask = (over) => q.register(db, payload(over), me, on('09:00')).id;
  const first = ask({ gates: ['T-1'] }), twin = ask({ name: 'the twin' }), other = ask({ name: 'theirs', session: 's-b' }), go = ask({ name: 'a go', gates: ['T-1'], options: OPTIONS.map((o) => ({ ...o, go: o.type === 'a' })) });
  q.drop(db, { id: go }, user, on('09:01'));
  tracks.parkTrack(db, { track: 'TR-1', reason: 'waits', unparkWhen: 'question-answered ' + first }, 'cli');
  const waits = (id) => [db.prepare('SELECT count(*) AS n FROM links l JOIN records r ON r.key = l."from" WHERE l.type = \'gates\' AND r.label = ?').get(id).n,
    db.prepare("SELECT count(*) AS n FROM records t JOIN records r ON r.key = json_extract(t.fields, '$.unparkWhen.on') WHERE t.kind = 'track' AND t.status = 'parked' AND r.label = ?").get(id).n];
  const holding = () => JSON.stringify(w.waitsOn(db, 'T-1')).match(/Q\d+/g);
  assert.deepEqual(holding(), [first]);
  const take = (input, who = me) => q.takeBack(db, { reason: 'asked twice', ...input }, who, on('09:10'));

  assert.throws(() => take({ id: other }), refused(/another session/));
  assert.throws(() => take({ id: first }, user), refused(/drops/));
  assert.throws(() => take({ id: twin, reason: ' ' }), refused(/reason/));
  assert.throws(() => take({ id: first, stands: other }), refused(/another session/));
  assert.equal(q.show(db, first, null, on('09:11')).status, 'open');

  const back = take({ id: first, stands: twin });
  assert.deepEqual([back.takenBack.stands.id, waits(twin)], [twin, [1, 1]]);
  assert.deepEqual(holding(), [twin]);
  assert.ok(!lines(db).some((l) => l.id === first && ['drop', 'answer'].includes(l.verb)));
  assert.throws(() => take({ id: first }), refused(/taken back/));

  w.reopenRecord(db, { id: first }, user, on('09:20'));
  const now = q.show(db, first, null, on('09:21'));
  assert.deepEqual([now.status, now.takenBack, waits(first), waits(twin)], ['open', undefined, [1, 1], [0, 0]]);

  /* the user pressed an answer as the thread took the question back: the answer stands */
  take({ id: first, stands: twin });
  q.answer(db, { id: first, pick: 'a' }, user, on('09:30'));
  assert.deepEqual([q.show(db, first, null, on('09:31')).status, waits(twin)], ['answered', [0, 0]]);
  assert.throws(() => take({ id: first }), refused(/answered/));
});

/* the board is as it was, however the question had ended */
test('a question brought back parks the track and puts to sleep the question its end let go, unless someone acted on them since', () => {
  const me = { session: 's-a' }, user = { by: 'user:s-a' };
  const PLACE = { labels: [seam.PLACEMENT_LABEL], [seam.BOARD_ASKS]: true, options: ['here', 'there', 'talk', 'drop'].map((option, i) => ({ type: 'abcd'[i], option })),
    placement: { session: 's-a', track: 'TR-2', draft: { name: 'fix it', description: 'd' }, here: {}, asked: { tier: 3, track: 'TR-1', whyElsewhere: 'x' }, from: { via: 'place' } } };
  const ways = {
    dropped: { end: (db, id, on) => q.drop(db, { id }, user, on), back: (db, id) => w.reopenRecord(db, { id }, user) },
    'taken back': { end: (db, id, on) => q.takeBack(db, { id, reason: 'asked twice' }, me, on), back: (db, id) => verbs.VERBS.undoSaved(db, { id }, user) },
    'answered, then undone': { ask: PLACE, end: (db, id, on) => q.answer(db, { id, pick: 'b' }, user, on), back: (db, id) => verbs.VERBS.undoSaved(db, { id }, user) },
  };
  for (const [name, way] of Object.entries(ways)) for (const begun of [false, true]) {
    const db = freshBoard(), on = at('2026-12-28T09:00:00'), as = { ...me, now: new Date('2026-12-28T09:00:00') };
    verbs.VERBS.upkeepSwitch(db, { on: true }, 'cli');
    w.createRecord(db, { kind: 'workstream', name: 'the board', description: 'd' }, as);
    for (const line of ['later', 'the line']) tracks.newTrack(db, { name: line, workstream: 'WS-1' }, 'cli');
    w.createRecord(db, { name: 'its step', description: 'd', track: 'TR-1' }, as);
    const id = q.register(db, { ...payload({ gates: way.ask ? undefined : ['T-1'] }), ...way.ask }, way.ask ? null : me, on).id;
    const sleeper = q.register(db, payload({ name: 'the sleeper' }), me, on).id;
    tracks.parkTrack(db, { track: 'TR-1', reason: 'waits for the word', unparkWhen: 'question-answered ' + id }, 'cli');
    q.snooze(db, { id: sleeper, wakeOn: id, trigger: 'then ask' }, me, on);
    const state = () => ['TR-1', sleeper].map((l) => { const f = JSON.parse(db.prepare('SELECT fields FROM records WHERE label = ?').get(l).fields); return [f.status, f.parkReason, f.unparkWhen, f.snooze, f.wokeBy]; });
    const before = state();

    way.end(db, id, on);
    assert.deepEqual(state().map(([s]) => s), ['open', 'open'], name);
    if (begun) {
      verbs.VERBS.openRun(db, { tasks: ['T-1'], worker: 'session' }, as);
      q.surface(db, { id: sleeper, session: 's-a' }, me, on);
    }
    const freed = state(), said = way.back(db, id);
    assert.equal(q.show(db, id).status, 'open', name);
    assert.deepEqual(state(), begun ? freed : before, name);
    assert.deepEqual((begun ? said.left : said.again).map((x) => x.split(' ')[0]), ['TR-1', sleeper], name);
    assert.equal(begun ? said.again : said.left, undefined, name);
    if (begun) continue;
    /* its next end lets both go again */
    q.drop(db, { id }, user, on);
    assert.deepEqual(state().map(([s]) => s), ['open', 'open'], name);
  }
});

test('a to do has the board\'s two answers, only Done lets its task go on, and the thread that asked can take it back once it saw it done', () => {
  const db = freshBoard();
  const on = (hm) => at('2026-12-28T' + hm + ':00', { strict: true });
  const me = { session: 's-a' }, user = { by: 'user:s-a' };
  w.createRecord(db, { kind: 'workstream', name: 'the store', description: 'd' }, me);
  w.createRecord(db, { kind: 'task', name: 'the upload', description: 'd', workstream: 'WS-1' }, me);
  const todo = { kind: 'todo', name: 'store sign-in', ask: 'Can you sign in to the store?', projectDir: 'C:/repos/my-app', session: 's-a', blocking: true, gates: ['T-1'], where: 'The store page', steps: ['Sign in', 'Accept the terms'] };
  const ask = (over) => q.register(db, { ...todo, ...over }, me, on('09:00')).id;
  const holding = () => JSON.stringify(w.waitsOn(db, 'T-1')).match(/Q\d+/g) || [];
  const close = (id, over) => q.takeBack(db, { id, reason: 'the store shows the owner signed in', ...over }, me, on('09:10'));

  const first = ask();
  /* neither says anything without the user's words */
  for (const id of [first, q.register(db, { kind: 'look', name: 'the page', ask: 'Does it look right?', projectDir: 'C:/r', session: 's-a', blocking: false, where: 'The store page', try: [{ do: 'Open it', expect: 'the page' }] }, me, on('09:00')).id]) {
    assert.throws(() => q.answer(db, { id, pick: 'b' }, user, on('09:01')), refused(/say what/));
    assert.equal(q.show(db, id, null, on('09:01')).status, 'open');
  }
  assert.deepEqual([q.show(db, first, null, on('09:01')).options.map((o) => o.type), holding()], [['a', 'b'], [first]]);
  assert.deepEqual(q.answer(db, { id: first, pick: 'b', note: 'it wants a code' }, user, on('09:02')).stuck, ['T-1']);
  assert.deepEqual([q.show(db, first, null, on('09:03')).status, holding()], ['answered', [first]]);
  q.answer(db, { id: first, pick: 'a', amend: true }, user, on('09:04'));
  assert.deepEqual(holding(), []);
  assert.throws(() => q.answer(db, { id: first, pick: 'b', amend: true }, user, on('09:04')), refused(/say what/));

  /* one that went wrong still holds after another that was asked beside it is done, and lets go when one asked since is */
  const second = ask(), beside = ask({ name: 'the upload form' }), wrong = (id) => q.answer(db, { id, pick: 'b', note: 'no code came' }, user, on('09:05'));
  wrong(second);
  q.answer(db, { id: beside, pick: 'a' }, user, on('09:05'));
  assert.deepEqual(holding(), [second]);
  const third = ask();
  q.answer(db, { id: second, note: 'no code came by phone either', amend: true }, user, on('09:06'));
  assert.deepEqual(holding().sort(), [second, third]);
  assert.throws(() => close(third, { reason: '' }), refused(/reason/));
  /* taken back as a mistake it settles nothing; seen done it does, until it is brought back */
  assert.deepEqual([close(third).freed, holding()], [undefined, [second]]);
  w.reopenRecord(db, { id: third }, user, on('09:11'));
  const seen = close(third, { done: true });
  assert.deepEqual([seen.freed, holding(), q.show(db, third, null, on('09:11')).status], [['T-1'], [], 'dropped']);
  assert.ok(!lines(db).some((l) => l.id === third && l.verb === 'answer'), 'never the user\'s answer');
  w.reopenRecord(db, { id: third }, user, on('09:12'));
  assert.deepEqual(holding().sort(), [second, third]);
  q.answer(db, { id: third, pick: 'a' }, user, on('09:12'));
  assert.deepEqual(holding(), []);

  /* the same way for another kind a task waits on */
  const other = q.register(db, payload({ gates: ['T-1'] }), me, at('2026-12-28T09:13:00')).id;
  assert.deepEqual([holding(), close(other).freed, holding()], [[other], ['T-1'], []]);
});
