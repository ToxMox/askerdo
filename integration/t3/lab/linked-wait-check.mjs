// Two private PCs, each with the installed T3 and its real Claude program. The thread on the first sends an agent to
// the second. That agent waits for a step only the user can do, and the first thread has to hear it, and hear
// that it is over. Nothing but the first PC's own T3 is asked. TEMP has to be a folder outside the user profile.
//   <pinned node.exe> integration/t3/lab/linked-wait-check.mjs
import assert from 'node:assert/strict';
import { DELEGATE_OPTIONS } from './claude-adapter-fixture.mjs';
import { until, withPrivatePc } from './finish-setup.mjs';

const slashed = path => path.replaceAll('\\', '/');
const say = what => console.log('pass  ' + what);

await withPrivatePc(async far => {
  await withPrivatePc(async pc => {
    const { call, model } = pc;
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
      return model.turn(mark).results;
    }
    const ws = await call('createRecord', { kind: 'workstream', name: 'Print shop', description: 'Synthetic', projects: [slashed(pc.project)] });
    const { id: track } = await call('newTrack', { workstream: ws.id, name: 'Print the poster', hold: false });
    const { id: task } = await call('createRecord', { kind: 'task', name: 'Print the sheets', description: 'Synthetic', workstream: ws.id, track });
    threadId = await pc.startThread('Poster thread', 'Good morning [[' + model.plan([], 'Ready.') + ']]');
    await turn('Take the poster track', [{ shell: 'node "' + slashed(pc.askerdo) + '" t3 connect ' + track + ' --json' }]);
    await until('the connection', async () => (await pc.connections()).some(row => row.track === track && row.state === 'paired'));

    // The far agent starts a wait only the user can end, and ends its turn on it, as the one with an app to close did.
    const worker = far.model.plan([{ tool: 'Bash', input: { command: 'until [ -f closed.txt ]; do sleep 1; done', description: 'Wait for the app', run_in_background: true } },
      { tool: 'mcp__t3-code__t3_background_wait', input: ([started]) => ({ taskIds: [/ID: (\w+)/.exec(started.text)?.[1] ?? started.text], needsUserAction: true }) }],
    'Please close the app on the tablet.', { worker: true });
    const [, , sent] = await turn('Give the sheets to an agent on the other PC', [
      { tool: 'mcp__askerdo__task_update', input: { id: task, inHand: true } }, { tool: 'mcp__t3-code__orchestrator_capabilities', input: {} },
      { tool: 'mcp__t3-code__delegate_task', input: { mode: 'async', task: 'Work on ' + task + ' (Print the sheets). [[' + worker + ']]', title: task + ' Print the sheets', role: 'implementation',
        target: { environmentId: far.environmentId, projectId, providerInstanceId: 'claudeAgent', model: far.claudeModel, options: DELEGATE_OPTIONS } } }]);
    assert.ok(!sent.error, sent.text);
    const row = async () => (await pc.projection(threadId, 'subagents')).subagents.find(one => one.remoteChild);
    assert.equal((await until('the linked agent', row)).remoteChild.environmentId, far.environmentId);
    await until('the far agent to wait', () => far.model.turn(worker).over);
    const [, waited] = far.model.turn(worker).results;
    assert.match(waited.text, /"matched":\s*\[\s*"\w+"/, waited.text);
    say('the agent on the second PC waits on the user, and T3 on the first calls it ' + (await row()).status);

    const told = pattern => model.notes().filter(text => pattern.test(text)).length;
    // The thread works on, as a main thread does: a notice comes with its next tool call.
    async function hears(what, pattern) {
      const from = Date.now();
      for (let i = 0; !told(pattern); i++) {
        assert.ok(i < 10, 'The first thread never heard ' + what);
        await turn('Go on ' + i, [{ shell: 'sleep 3' }]);
      }
      const line = model.notes().map(text => pattern.exec(text)?.[0]).find(Boolean);
      await turn('Anything else', [{ shell: 'sleep 12' }, { shell: 'echo done' }]);
      assert.equal(told(pattern), 1);
      say('the first thread heard ' + what + ' once, within ' + Math.round((Date.now() - from) / 1000) + ' s: ' + line);
    }
    await hears('the wait', /T3 agent [^\n]*waits on the user[^\n]*/);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(far.project + '/closed.txt', 'Closed.\n');
    await until('the far agent to end', async () => (await row()).status === 'completed');
    say('the user did the step and T3 brought the result');
    await turn('And now', [{ shell: 'sleep 12' }, { shell: 'echo done' }]);
    assert.equal(told(/T3 agent [^\n]*waits on the user/), 1);
    const { runs } = await call('taskRuns', { task });
    say('the agent has ' + runs.filter(one => /Print/.test(one.job ?? '')).length + ' run, ended ' + runs.map(one => one.how).join(', '));
    assert.equal(pc.outside() + far.outside(), 0);
  }, { peer: new URL(far.origin).port });
});
