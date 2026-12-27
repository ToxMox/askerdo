// A thread hosted on PC A and opened from the user's PC B shows the same track, band, panel and question
// cards on both, and a press on B saves once and reaches the thread. It reads what a person sees in the two
// windows, never how the data got there. What B's local server does without a window is in two-machines-routes.mjs.
//   <pinned node.exe> integration/t3/ui/two-machines-replay.mjs <disposable checkout> <electron.exe> [pictures folder]
// ASKERDO_CHECKS=4,6 runs only those. ASKERDO_MAC=A or B makes that PC a Mac to both windows. ASKERDO_OTHER_T3 names a checkout of another T3 for PC B. ASKERDO_WEB_DIST names another build of the client. ASKERDO_PLAIN_DIST names a
// build of T3's own client without AskerDo, for the check with a plain window, which is left out without one.
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { withTwoMachines } from './two-machines.mjs';

if (!import.meta.main || process.argv.length > 5 || !/[/\\]electron\.exe$/i.test(resolve(process.argv[3] ?? '')))
  throw new Error('Expected a disposable T3 checkout, Electron 44.10.1 and an optional folder for pictures');
const shots = process.argv[4], failures = [], only = process.env.ASKERDO_CHECKS?.split(',').map(Number), mac = process.env.ASKERDO_MAC;

async function exercise({ A, windows, call, track, tasks, ask, send, said, idle, until, pictures, lose, regain }) {
  const has = (text, words) => words.filter(word => !text.includes(word));
  const status = async q => (await call('show', { id: q.key })).status;
  const band = (pc, words, gone) => until((gone ? 'an end to ' : '') + JSON.stringify(words) + ' in the band on ' + pc, async () => {
    const seen = await windows[pc].step('band');
    // An answered question's name stays in the strip for a screen reader, as a new answer.
    return gone ? !words.some(word => seen.question.includes(word)) : !has(seen.band + ' ' + seen.question, words).length;
  });
  const about = async q => (await said()).filter(t => t.includes(q.id + ' (')).length;
  // Nothing gave the user a chore and the band went on naming the track.
  async function calm(pc) {
    const seen = await windows[pc].step('guarded');
    console.log('fact ' + pc + ' meanwhile: ' + JSON.stringify(seen));
    assert.deepEqual(seen.asks, [], pc + ' gave the user a chore');
    assert.ok(seen.gap < 1000, 'The band on ' + pc + ' did not name the track for ' + seen.gap + ' ms');
  }
  async function check(number, title, run) {
    if (only && !only.includes(number)) return;
    const since = Date.now();
    let q;
    try { await run(async () => q = await ask()); console.log('pass ' + number + ' ' + title + ' ' + (Date.now() - since) + ' ms'); }
    catch (error) {
      failures.push(number + ' ' + title + ': ' + error.message);
      console.log('FAIL ' + number + ' ' + title + ': ' + error.message);
      await pictures(shots, 'failed-' + number).catch(() => {});
    } finally {
      // The next check starts with no question left over.
      if (q && await status(q) === 'open') await call('drop', { id: q.key, reason: 'The check is over' }).catch(() => {});
      await until('the turn', idle, 30000).catch(() => {});
    }
  }
  await check(1, 'a message typed on B reaches the thread and its reply shows on both', async () => {
    await send('B', 'Is the ink dry?');
    for (const pc of ['A', 'B']) await windows[pc].step('says', { text: 'Got it: Is the ink dry?' });
  });
  await check(2, 'the band names the track and its question on both', async ask => {
    const q = await ask();
    for (const pc of ['A', 'B']) await band(pc, [track.id, q.name]);
  });
  await check(3, 'the panel shows the track, its tasks and the question with its answers on both', async ask => {
    const q = await ask();
    for (const pc of ['A', 'B']) {
      let missing;
      await until('the panel', async () => {
        const text = Object.values(await windows[pc].step('panel')).join(' ');
        missing = has(text, ['Print the poster', ...tasks.map(t => t.id), 'Proof the cover', q.ask, 'Matte sheets', 'Glossy sheets']);
        return !missing.length;
      }).catch(() => { throw new Error('The panel on ' + pc + ' lacks ' + JSON.stringify(missing)); });
    }
    // A's window opens nothing of B's.
    if (mac) for (const pc of mac === 'A' ? ['A', 'B'] : ['B']) {
      const met = await windows[pc].step('mac'), text = await windows[pc].step('body');
      console.log('fact ' + pc + ' met the Mac: ' + JSON.stringify(met));
      assert.ok(met.systems && (met.paths || pc !== mac), 'The window on ' + pc + ' never met the Mac');
      if (pc === mac) assert.deepEqual([met.platform, /[a-z]:[\\/]{1,2}\w|PowerShell|\bCtrl\b/i.exec(text)?.[0]], ['MacIntel', undefined]);
    }
    await pictures(shots, 'panel');
    for (const pc of ['A', 'B']) await windows[pc].step('shut');
  });
  await check(4, 'a press on B saves once, reaches the thread once and settles on both', async ask => {
    const q = await ask();
    await windows.B.step('answer', { pick: 'b' });
    await until('the saved answer', async () => await status(q) === 'answered');
    assert.match((await call('show', { id: q.key })).answer, /Glossy/);
    await until('the message in the thread', async () => await about(q) === 1);
    await until('the turn', idle);
    for (const pc of ['A', 'B']) { await windows[pc].step('says', { text: 'Glossy sheets' }); await band(pc, [q.name], true); }
    assert.equal(await about(q), 1, 'The thread heard the answer more than once');
  });
  await check(5, 'a press on A settles the question on B', async ask => {
    const q = await ask();
    await band('B', [q.name]);
    await windows.A.step('answer', { pick: 'a' });
    await band('B', [q.name], true);
    await until('one message', async () => await about(q) === 1);
  });
  await check(6, 'a press on both at once saves one answer and tells the thread once', async ask => {
    const q = await ask();
    for (const pc of ['A', 'B']) { await band(pc, [q.name]); await windows[pc].step('guard', { track: track.id }); }
    await Promise.all([windows.A.step('answer', { pick: 'a' }), windows.B.step('answer', { pick: 'b' })]);
    await until('the saved answer', async () => await status(q) === 'answered');
    await until('the message in the thread', async () => await about(q) >= 1);
    await new Promise(done => setTimeout(done, 3000));
    assert.equal((await call('show', { id: q.key })).version, 2, 'The board took more than one answer');
    assert.equal(await about(q), 1, 'The thread heard two answers');
    for (const pc of ['A', 'B']) await band(pc, [q.name], true);
    // The one whose answer lost reads so where it pressed, long enough to read it, and on the card in the reply.
    const won = /Matte/.test((await call('show', { id: q.key })).answer) ? 'a' : 'b', lost = won === 'a' ? 'B' : 'A';
    const { notices } = await windows[lost].step('guarded'), card = await windows[lost].step('card', { id: q.id });
    console.log('fact ' + lost + ' lost. Its band said ' + JSON.stringify(notices) + ', its card "' + card.slice(0, 400) + '"');
    await windows[lost === 'A' ? 'B' : 'A'].step('guarded');
    assert.match(card, new RegExp(q.letter(won) + '.*yours was not saved'), 'The card does not say which answer stands');
    assert.ok(Object.entries(notices).some(([text, ms]) => text.includes(q.letter(won)) && ms > 2000), 'The band does not say that the answer was not saved');
  });
  // Later, since A's T3 stops and comes back at the same address.
  await check(7, 'a press on B while A is off saves, and the thread hears it once when A is back', async ask => {
    const q = await ask();
    await band('B', [q.name]);
    await windows.B.step('guard', { track: track.id });
    await A.stopServer();
    try {
      await new Promise(done => setTimeout(done, 5000));
      await windows.B.step('answer', { pick: 'b' });
      await until('the saved answer', async () => await status(q) === 'answered');
    } finally { await A.startServer(); }
    await until('the message in the thread', async () => await about(q) === 1, 45000);
    await band('B', [q.name], true);
    assert.equal(await about(q), 1, 'The thread heard the answer more than once');
    const { notices } = await windows.B.step('guarded');
    assert.ok(Object.keys(notices).some(text => text.includes("this thread's " + (mac === 'A' ? 'Mac' : 'PC'))), 'B does not name the computer that is off: ' + JSON.stringify(notices));
    await calm('B');
  });
  await check(8, 'an answer typed in a plain T3 window saves once and the cards on both follow', async ask => {
    if (!process.env.ASKERDO_PLAIN_DIST) return console.log('fact no plain client was named, so check 8 did nothing');
    const { page, close } = await A.openDevice({ label: 'Plain', dist: resolve(process.env.ASKERDO_PLAIN_DIST), viewport: { width: 1360, height: 880 } });
    try {
      const reads = words => page.waitForFunction(words => words.every(word => document.body.innerText.includes(word)), words, { timeout: 30000 });
      const field = page.locator('[data-chat-composer-main-surface] [contenteditable="true"]').first();
      await field.waitFor({ timeout: 60000 });
      const q = await ask();
      for (const pc of ['A', 'B']) await band(pc, [q.name]);
      await reads([q.ask, q.letter('a'), q.letter('b'), 'Glossy sheets']);
      assert.equal(await page.locator('[data-askerdo-strip]').count(), 0, 'The plain client has AskerDo in it');
      await field.click();
      await page.keyboard.insertText(q.letter('b'));
      await page.getByRole('button', { name: /^(Submit|Queue|Steer) message$/ }).first().click();
      await until('the saved answer', async () => await status(q) === 'answered');
      const since = Date.now();
      for (const pc of ['A', 'B']) await band(pc, [q.name], true);
      console.log('fact both bands let it go ' + (Date.now() - since) + ' ms after the answer was saved');
      await until('the turn', idle);
      for (const pc of ['A', 'B']) await until('the settled card on ' + pc, async () => /You answered b.*Glossy sheets/.test(await windows[pc].step('card', { id: q.id })));
      assert.equal((await call('show', { id: q.key })).version, 2, 'The answer was saved twice');
      assert.deepEqual([(await said()).filter(t => t.trim() === q.letter('b')).length, await about(q)], [1, 0], 'The thread heard the answer again');
      if (shots) await page.screenshot({ path: join(resolve(shots), 'plain.png') });
      await pictures(shots, 'plain');
      // A press on B shows in the plain window as the message it sends.
      const next = await ask();
      await windows.B.step('answer', { pick: 'a' });
      await reads(['I answered ' + next.id]);
    } finally { await close(); }
  });
  await check(9, 'B loses its connection to A and the board, and comes back by itself', async ask => {
    const q = await ask();
    await band('B', [q.name]);
    for (const pc of ['A', 'B']) await windows[pc].step('guard', { track: track.id });
    await lose();
    try {
      await windows.A.step('answer', { pick: 'b' });
      await until('the saved answer', async () => await status(q) === 'answered');
      await new Promise(done => setTimeout(done, 12000));
      const panel = Object.values(await windows.B.step('panel')).join(' ');
      console.log('fact B without a connection: ' + panel.slice(0, 500));
      await pictures(shots, 'lost');
      assert.ok(panel.includes(track.id) || panel.includes('Print the poster'), 'The panel on B lost the track');
      await windows.B.step('shut');
    } finally { await regain(); }
    const since = Date.now();
    await until('an end to the question on B', async () => !(await windows.B.step('band')).question.includes(q.name), 90000);
    console.log('fact B followed ' + (Date.now() - since) + ' ms after its connection was back');
    for (const pc of ['A', 'B']) await calm(pc);
    assert.equal(await about(q), 1);
    await until('T3 on B to reach A', async () => { try { await send('B', 'Is it dry now?'); return true; } catch { return false; } }, 60000);
    const next = await ask();
    await windows.B.step('answer', { pick: 'a' });
    await until('the message in the thread', async () => await about(next) === 1);
  });
  await check(10, "words started on A's card are not lost when B answers, and each panel keeps its own state", async ask => {
    const q = await ask(), words = 'Only if the ink does not smear';
    await windows.A.step('panel');
    await windows.A.step('widen');
    await windows.A.step('enlarge');
    await windows.B.step('shut');
    const before = { A: await windows.A.step('stands'), B: await windows.B.step('stands') };
    await windows.A.step('jot', { id: q.id, words });
    // What B said of a lost answer in check 6 makes room by itself.
    await windows.B.step('answer', { pick: 'a', ms: 20000 });
    await until('the saved answer', async () => await status(q) === 'answered');
    await band('A', [q.name], true);
    await until('the turn', idle);
    const card = await windows.A.step('card', { id: q.id });
    console.log('fact panels ' + JSON.stringify(before) + ', and A shows "' + card.slice(0, 400) + '"');
    await pictures(shots, 'started');
    assert.deepEqual({ A: await windows.A.step('stands'), B: await windows.B.step('stands') }, before);
    assert.notEqual(before.A.open, before.B.open);
    assert.ok(card.includes(words), 'What was started on A is nowhere on its card');
    assert.ok((await windows.A.step('panel')).Questions?.includes(words), 'What was started on A is nowhere in its panel');
  });
  assert.deepEqual(failures, []);
}

test('a thread hosted on PC A shows and answers the same from PC B', { timeout: 900000 }, () => withTwoMachines(exercise));
