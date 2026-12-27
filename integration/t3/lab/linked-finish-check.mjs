// Two private PCs, each with the installed T3 and its real Claude program. The thread on the first gives an agent on
// the second more work while its task is still open, and more work to a thread it launched there. T3 follows neither,
// so the end of that work is AskerDo's to tell, once, and nothing T3 brings by itself is told again. It also restarts
// the connector and the first T3. The second PC's AskerDo has no part in it. TEMP has to be a folder outside the user profile.
//   <pinned node.exe> integration/t3/lab/linked-finish-check.mjs
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { DELEGATE_OPTIONS } from './claude-adapter-fixture.mjs';
import { until as see, withPrivatePc } from './finish-setup.mjs';

const slashed = path => path.replaceAll('\\', '/');
const say = what => console.log('pass  ' + what);

await withPrivatePc(async far => {
  await withPrivatePc(async pc => {
    const { call, model } = pc;
    const until = (...what) => see(...what).catch(async error => { await dump().catch(() => {}); throw error; });
    const code = /[?#&]token=([^\s&]+)/.exec(await far.t3('pair', '--ttl', '30m'))?.[1];
    assert.ok(code, 'No pairing code');
    await pc.t3('environment', 'link', far.origin, '--pairing-code', code, '--access', 'full-access');
    const other = await far.startThread('Another thread', 'Good morning [[' + far.model.plan([], 'Ready.') + ']]');
    const { projectId } = (await far.projection(other, 'runs')).thread;

    let threadId;
    async function turn(text, steps = []) {
      const mark = model.plan(steps, 'Done.'), messageId = crypto.randomUUID();
      await until('the thread to be idle', async () => !await pc.busy(threadId));
      await pc.dispatch('message.dispatch', threadId, { messageId, createdBy: 'user', creationSource: 'web', text: text + ' [[' + mark + ']]', attachments: [], dispatchMode: { type: 'start_immediately' } });
      await until('an answer to "' + text + '"', async () => (await pc.projection(threadId, 'runs')).runs.find(row => row.userMessageId === messageId)?.status === 'completed');
      const { results } = model.turn(mark);
      for (const one of results) assert.ok(!one.error, one.text);
      return results;
    }
    const ws = await call('createRecord', { kind: 'workstream', name: 'Print shop', description: 'Synthetic', projects: [slashed(pc.project)] });
    const { id: track } = await call('newTrack', { workstream: ws.id, name: 'Print the poster', hold: false });
    const { id: task } = await call('createRecord', { kind: 'task', name: 'Print the sheets', description: 'Synthetic', workstream: ws.id, track });
    threadId = await pc.startThread('Poster thread', 'Good morning [[' + model.plan([], 'Ready.') + ']]');
    await turn('Take the poster track', [{ shell: 'node "' + slashed(pc.askerdo) + '" t3 connect ' + track + ' --json' }]);
    await until('the connection', async () => (await pc.connections()).some(row => row.track === track && row.state === 'paired'));

    const release = name => writeFileSync(far.project + '/' + name, 'Go.\n');
    const until_ = (name, more) => ({ tool: 'Bash', input: { command: 'until [ -f ' + name + ' ]; do sleep 1; done', description: 'Wait for the printer', ...more } });
    const more = (child, mark) => ({ tool: 'mcp__t3-code__t3_thread_send', input: { environmentId: far.environmentId, threadId: child, message: task + ' again: print one more.' + '  [[' + mark + ']]' } });
    const launch = (title, mark) => ({ tool: 'mcp__t3-code__t3_thread_launch', input: { environmentId: far.environmentId, projectId, title, message: task + ' Print it. [[' + mark + ']]', notifyOnCompletion: true, delegatedFrom: { environmentId: pc.environmentId, threadId, title: 'Poster thread' }, modelSelection: { instanceId: 'claudeAgent', model: far.claudeModel } } });
    const row = async () => (await pc.projection(threadId, 'subagents')).subagents.find(one => one.remoteChild);
    const farRuns = async child => (await far.projection(child, 'runs')).runs.toSorted((a, b) => a.ordinal - b.ordinal);
    // How often the thread's conversation holds it, as the model last read it, or the message that starts its next turn.
    async function ours(title) {
      const count = texts => texts.join('\n').split('T3 agent "' + title + '"').slice(1).filter(rest => /^[^\n]*does not bring/.test(rest)).length;
      const { messages } = await pc.projection(threadId, 'messages');
      return Math.max(count(messages.map(m => m.text ?? '')), count(model.whole()));
    }
    // What a failed check needs to be read.
    async function dump() {
      const { readdirSync, readFileSync, statSync } = await import('node:fs');
      for (const f of readdirSync(pc.home, { recursive: true }).map(f => pc.home + '/' + f.replaceAll('\\', '/')).filter(f => !/node_modules|\/\.git\//.test(f) && /\/linked\/|\/threads\/|\/inbox\/|askerdo\/log$|\/log$/.test(f)))
        try { if (statSync(f).isFile()) console.log('--- ' + f.slice(pc.home.length) + '\n' + readFileSync(f, 'utf8').slice(-3500)); } catch {}
      console.log('--- heard\n' + model.heard.slice(-6).map(one => one.text.slice(0, 400)).join('\n..\n'));
      console.log('--- items ' + JSON.stringify((await pc.projection(threadId, 'turnItems', 'runs', 'subagents')).subagents.map(r => r.remoteChild)));
      console.log('--- far ' + JSON.stringify((await far.projection((await row()).remoteChild.threadId, 'runs', 'providerThreads')).providerThreads.map(l => l.pendingBackgroundTasks)));
      console.log('--- runs ' + JSON.stringify((await call('taskRuns', { task })).runs.map(one => [one.job, one.started, one.ended, one.how])));
      console.log('--- connections ' + JSON.stringify(await pc.connections()));
    }
    // The panel's rows for an agent: `live` counts what is at work, `away` the runs T3 does not list.
    const shown = async title => {
      const view = await pc.panel('read', threadId, {});
      return { live: (view?.t3?.agents ?? []).filter(one => one.title === title).length, away: (view?.t3?.away ?? []).filter(one => one.title === title).map(one => one.status) };
    };
    async function heard(title) {
      const from = Date.now();
      await until('the end of ' + title, () => ours(title), 120000, 1000);
      return Math.round((Date.now() - from) / 1000);
    }

    // The first run ends with work of its own open, so T3 keeps the task open. The send then starts a run of its own.
    const first = far.model.plan([until_('first.txt', { run_in_background: true }),
      { tool: 'mcp__t3-code__t3_background_wait', input: ([started]) => ({ taskIds: [/ID: (\w+)/.exec(started.text)?.[1] ?? started.text] }) }], 'The front is at the printer.');
    await turn('Give the sheets to an agent on the other PC', [
      { tool: 'mcp__askerdo__task_update', input: { id: task, inHand: true } }, { tool: 'mcp__t3-code__orchestrator_capabilities', input: {} },
      { tool: 'mcp__t3-code__delegate_task', input: { mode: 'async', task: 'Work on ' + task + ' (Print the sheets). [[' + first + ']]', title: task + ' Print the sheets', role: 'implementation',
        target: { environmentId: far.environmentId, projectId, providerInstanceId: 'claudeAgent', model: far.claudeModel, options: DELEGATE_OPTIONS } } }]);
    const { remoteChild: { threadId: child } } = await until('the linked agent', row);
    await until('the first run there to end', () => far.model.turn(first).over);
    const second = far.model.plan([until_('second.txt')], 'The back is printed.');
    const [sent] = await turn('Ask for the back too', [more(child, second)]);
    assert.doesNotMatch(sent.text, /"taskId"/);
    await until('the second run there', async () => (await farRuns(child)).at(-1).status === 'running');
    // The connector sees the send within seconds, and is restarted after that.
    await until('the panel to show the agent at work again', async () => (await shown('Print the sheets')).live === 2);
    release('first.txt');
    await pc.stopServer();
    await pc.startServer();
    release('second.txt');
    await until('the work there to end', async () => far.model.turn(second).over && (await farRuns(child)).every(run => run.status === 'completed'));
    await until('T3 to end the task', async () => (await row()).status === 'completed');
    const over = (await row()).result ?? '';
    say('T3 ended the task with "' + over.slice(0, 40) + '", and its send named no task');
    say('the idle thread heard the later run by itself after ' + await heard('Print the sheets') + ' s');
    await until('its turn', async () => !await pc.busy(threadId));

    // What T3 brings itself: a launch's first run.
    const third = far.model.plan([], 'The label is printed.');
    const [launched] = await turn('Launch the label', [launch('Print the label', third)]);
    const label = JSON.parse(launched.text).threadId;
    const notices = async () => {
      const { runs, turnItems } = await pc.projection(threadId, 'runs', 'turnItems');
      return Math.max(runs.filter(run => run.userMessageId?.startsWith('message:launch-notice:')).length, turnItems.filter(item => item.type === 'notification' && item.source?.launchedThreadId).length);
    };
    await until('T3 to bring the launch', notices);
    // Its later runs have no task and no notice.
    const again = far.model.plan([until_('again.txt')], 'Another label is printed.');
    await turn('Ask for another label', [more(label, again)]);
    const atWork = await until('the panel to show the launched agent at work', async () => { const now = await shown('Print the label'); return now.live && now.away.includes('running') && now; });
    assert.equal(await ours('Print the label'), 0);
    release('again.txt');
    await until('the label there', () => far.model.turn(again).over);
    say('the idle thread heard a later run of a launched agent after ' + await heard('Print the label') + ' s, and T3 said nothing');
    const after = await until('the panel to show it finished', async () => { const now = await shown('Print the label'); return !now.live && now.away.length && !now.away.includes('running') && now; });
    say('the panel showed that agent ' + atWork.away.join(' and ') + ', then ' + after.away.join(' and '));

    // A launch with the first T3 restarted in between, which drops T3's notice.
    const fourth = far.model.plan([until_('fourth.txt')], 'The box is printed.');
    await turn('Launch the box', [launch('Print the box', fourth)]);
    await until('the launch to run', async () => far.model.turn(fourth).results !== undefined);
    // The connector reads the call before T3 goes, as it does within seconds.
    await turn('Go on', [{ shell: 'sleep 12' }]);
    await pc.closeT3();
    await pc.openT3();
    release('fourth.txt');
    await until('the box there', () => far.model.turn(fourth).over);
    // No window is open here and the restart ended the thread's Claude, so its next turn brings it.
    await until('the end of the box', async () => { await turn('Go on', [{ shell: 'sleep 10' }, { shell: 'echo done' }]); return ours('Print the box'); }, 150000);
    say('a launch T3 lost at its restart was told too');

    await turn('Anything else', [{ shell: 'sleep 12' }, { shell: 'echo done' }]);
    assert.deepEqual([await ours('Print the sheets'), await ours('Print the box'), await ours('Print the label'), await notices()], [1, 1, 1, 1]);
    say('each was told once, and the first run T3 brought itself was not told again');
    const { runs } = await call('taskRuns', { task });
    assert.ok(runs.filter(one => one.job).every(one => one.ended ?? one.at_end ?? one.how), JSON.stringify(runs));
    say('the board shows the agent\'s runs ended: ' + runs.map(one => one.how).join(', '));
    assert.equal(pc.outside() + far.outside(), 0);
  }, { peer: new URL(far.origin).port });
});
