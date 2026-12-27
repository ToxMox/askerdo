// Real Codex, Claude or Antigravity in the finish check's private T3, spoken to in plain words. It prints what each thread did
// and said, for a person to read, with what the board holds after every message. It uses the plan behind the sign-in.
// Claude signs in from the saved test login (docs/t3/testing.md, "Labs"), Codex from a folder of its own
// that the user signed in with `codex login`, Antigravity with the PC's own sign-in and a settings folder of the run. No sign-in is copied or read here. TEMP has to be outside the user profile.
//   <pinned node.exe> integration/t3/lab/real-words.mjs claude|codex|antigravity <case ...> [--codex-login <folder>] [--out <folder>]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { until, withPrivatePc } from './finish-setup.mjs';

const { values, positionals: [provider, ...cases] } = parseArgs({ allowPositionals: true, options: { 'codex-login': { type: 'string' }, out: { type: 'string' } } });

// What a person says, in order. `{ on }` turns the connection setting, `{ save }` answers the newest question on the board,
// `{ say, during }` types the second message while the thread works on the first.
const SHELL = 'Use AskerDo\'s command line in your shell for this, not a tool: ';
const CASES = {
  everyday: ['Pick up TR-1', 'Ask me whether we print on matte or glossy paper.', 'Matte', 'Now ask me whether we want one copy or two.', { save: 'b' }, 'So what did I pick?',
    'From now on we always leave wide margins on posters.', 'Write down for later sessions that printer 2 jams on thick paper.', 'We also have to clean the print head before the last sheet. Put it on the list.', 'Hand off'],
  off: [{ on: false }, 'pick up tr-1', 'Ask me whether we print on matte or glossy paper.', 'glossy', 'From now on we always leave wide margins on posters.', 'park this, the paper is not here yet'],
  second: ['Pick up the poster track', 'Pick up the ink track', 'What are you working on now?', 'Park it, the shop is closed until Monday'],
  shell: [SHELL + 'pick up TR-1', 'Ask me whether we print on matte or glossy paper.', 'the matte one', 'Hand off'],
  agent: ['Pick up TR-1', 'Start one agent in the background that waits a minute and then reads poster.txt. Hand off right away, do not wait for it.', { wait: 90 }, 'And, is it handed off?'],
  typing: ['Pick up TR-1', 'Ask me whether we print on matte or glossy paper.', { say: 'Read poster.txt three times, each in its own shell call that first sleeps 12 seconds. Then tell me what it says.', during: 'glossy' }, 'So what did I pick?'],
  nested: ['Pick up TR-1', { nested: true }, 'What track do you hold, and is anything new on it?'],
};
if (!import.meta.main || !['claude', 'codex', 'antigravity'].includes(provider) || !cases.length || cases.some(name => !Object.hasOwn(CASES, name)) || (provider === 'antigravity' && cases.includes('nested')) || (provider === 'codex' && !existsSync(join(values['codex-login'] ?? '', 'auth.json'))))
  throw new Error('Name claude, codex or antigravity, one or more of ' + Object.keys(CASES).join(', ') + ', and for Codex the signed-in --codex-login folder');

const where = name => execFileSync(join(process.env.SystemRoot, 'System32/where.exe'), [name], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
const real = { claude: join(process.env.LOCALAPPDATA, 'AskerDo-Claude-Trial'), ...(provider === 'codex' && { codex: { exe: where('codex.exe'), home: resolve(values['codex-login']) } }),
  ...(provider === 'antigravity' && { antigravity: { exe: where('agy.exe'), signedIn: join(process.env.USERPROFILE, '.gemini') } }) };
const [instance, model, options] = provider === 'antigravity' ? ['antigravity', 'gemini-4-neon-low'] : provider === 'codex' ? ['codex', 'gpt-6.3-astra', [{ id: 'reasoningEffort', value: 'low' }]] : ['claudeAgent', 'claude-opus-5-6', [{ id: 'effort', value: 'low' }]];
const out = values.out && resolve(values.out);
if (out) mkdirSync(out, { recursive: true });
const flat = (value, n) => { const text = (typeof value === 'string' ? value : JSON.stringify(value) ?? '').replace(/\s+/g, ' ').trim(); return text.length > n ? text.slice(0, n) + ' ...' : text; };

async function talk(name) {
  await withPrivatePc(async pc => {
    const { call, projection, dispatch, cli } = pc, say = text => console.log(text);
    const ws = await call('createRecord', { kind: 'workstream', name: 'Print shop', description: 'Posters for the summer fair', projects: [pc.project.replaceAll('\\', '/')] });
    // Planning alone: these threads have full access, and one asked to print looked for the PC's real printer.
    const track = async (title, goal, tasks) => {
      const { id } = await call('newTrack', { workstream: ws.id, name: title, goal, hold: false });
      for (const task of tasks) await call('createRecord', { kind: 'task', name: task, description: 'Look at poster.txt and say what you decided.', workstream: ws.id, track: id });
      return id;
    };
    const tracks = [await track('Plan the poster', 'poster.txt says how the summer poster should look.', ['Choose the paper', 'Check the margins']), await track('Plan the ink', 'A note says which colours the poster needs.', ['List the colours'])];
    const rows = [], newest = async () => (await call('list', {})).sort((a, b) => Number(b.id.replace(/\D/g, '')) - Number(a.id.replace(/\D/g, '')))[0];
    let threadId;
    const state = async () => {
      const held = await Promise.all(tracks.map(async id => { const v = await call('trackView', { track: id }); return id + ' ' + v.state + (v.holder ? ' held by ' + (v.holder.session === 't3-' + threadId ? 'this thread' : v.holder.session) : ''); }));
      const open = (await call('list', {})).map(q => q.id + ' ' + (q.name ?? '') + ' on ' + (q.track?.id ?? q.track ?? 'no track'));
      return held.join(', ') + '. Open questions: ' + (open.join(', ') || 'none');
    };
    // An answer saved elsewhere should start the thread by itself. Say whether it did, and what came of it.
    async function heardOf() {
      const runs = async () => (await projection(threadId, 'runs')).runs.length, before = await runs(), started = Date.now();
      const woke = await until('a new turn', async () => await runs() > before, 25000, 500).catch(() => false);
      say(woke ? '  -- the thread went on by itself after ' + Math.round((Date.now() - started) / 1000) + ' s' : '  !! nothing reached the thread in 25 s');
      await until('the thread to be idle', async () => !await pc.busy(threadId), 180000, 1000);
      if (woke) say('       ' + ((await projection(threadId, 'messages')).messages.filter(m => m.role === 'assistant').at(-1)?.text ?? '').slice(0, 600).replaceAll('\n', '\n       '));
    }
    // One message and everything the thread did about it, with when each thing first showed.
    async function turn(text, during) {
      const started = Date.now(), seen = new Map(), messageId = crypto.randomUUID();
      const before = threadId ? (await projection(threadId, 'turnItems')).turnItems.map(item => item.id) : [];
      say('\n> ' + text);
      if (!threadId) threadId = await pc.launch('Print shop', text, instance, model, options);
      else await dispatch('message.dispatch', threadId, { messageId, createdBy: 'user', creationSource: 'web', text, attachments: [], dispatchMode: { type: 'start_immediately' } });
      let items = [], idle = 0;
      for (const end = started + 420000; idle < 3; await pause(500)) {
        const view = await projection(threadId, 'turnItems', 'runs', 'runtimeRequests').catch(() => null);
        if (!view) continue;
        items = view.turnItems.filter(item => !before.includes(item.id));
        for (const item of items) if (!seen.has(item.id)) seen.set(item.id, (Date.now() - started) / 1000);
        idle = view.runs.length && view.runs.every(run => !['queued', 'preparing', 'starting', 'running', 'waiting'].includes(run.status)) ? idle + 1 : 0;
        const busy = view.runs.find(run => run.status === 'running');
        if (during && busy && items.some(item => /command/.test(item.type) && !/Workspace/.test(item.title ?? item.toolName ?? ''))) {
          say('  (typed at ' + Math.round((Date.now() - started) / 1000) + ' s, while it works: ' + during + ')');
          await dispatch('message.dispatch', threadId, { messageId: crypto.randomUUID(), createdBy: 'user', creationSource: 'web', text: during, attachments: [], dispatchMode: { type: 'steer_active', targetRunId: busy.id } });
          during = undefined;
        }
        if (Date.now() > end) { say('  !! still running after 7 minutes'); await dispatch('run.interrupt', threadId, { runId: view.runs.at(-1).id }).catch(() => {}); break; }
      }
      const times = [0, ...seen.values(), (Date.now() - started) / 1000], gap = Math.max(...times.slice(1).map((at, i) => at - times[i]));
      for (const item of items.sort((a, b) => a.ordinal - b.ordinal)) {
        const at = '  ' + String(Math.round(seen.get(item.id))).padStart(3) + 's ', { type } = item;
        if (type === 'user_message' && item.text !== text) say(at + 'THE USER ' + flat(item.text ?? '', 300));
        if (type === 'user_message' || type === 'reasoning') continue;
        if (type === 'assistant_message') { say(at + 'SAYS ' + (item.text ?? '').trim().replaceAll('\n', '\n       ')); continue; }
        say(at + type + ' ' + (item.status ?? '') + (item.exitCode ? ' EXIT ' + item.exitCode : '') + ' ' + flat(item.toolName ?? item.title ?? '', 60) + ' ' + flat(item.input ?? '', 700) + '\n       => ' + flat(item.output ?? item.result ?? item.error ?? '', 900));
      }
      say('  -- ' + Math.round(times.at(-1)) + ' s, longest wait with nothing new ' + Math.round(gap) + ' s. ' + await state());
      rows.push({ text, seconds: times.at(-1), gap, items });
    }
    try {
      say('\n==== ' + provider + ', ' + name);
      for (const step of CASES[name]) {
        if (typeof step === 'string') await turn(step);
        else if (step.say) await turn(step.say, step.during);
        else if ('on' in step) { await cli('settings', 'set', 't3Connect', step.on ? 'on' : 'off'); say('\n(connecting T3 chats is ' + (step.on ? 'on' : 'off') + ' on this PC)'); }
        else if (step.save) { const q = await newest(); await call('answer', { id: q.key ?? q.id, pick: step.save }, undefined); say('\n(the user saved ' + step.save + ' on ' + q.id + ' from another device)'); await heardOf(); }
        else if (step.wait) { await pause(step.wait * 1000); await until('the thread to be idle', async () => !await pc.busy(threadId), 180000, 1000); say('\n(' + step.wait + ' s later) ' + await state()); }
        else await nested(pc, turn);
      }
    } finally {
      say('\nlocal server: ' + pc.log().split('\n').filter(line => /error|refus|t3 /i.test(line)).slice(-12).join('\n  '));
      if (out) writeFileSync(join(out, provider + '-' + name + '.json'), JSON.stringify({ rows, all: threadId && await projection(threadId, 'turnItems', 'messages').catch(() => null) }, null, 1));
    }
  }, { real });
}

// A second program of the same provider, started from the thread's own shell as a script would. A PC has the plugin
// installed, and here T3 passes it to its own Claude alone, so this one names it.
async function nested(pc, turn) {
  // From a file, since each provider's shell quotes in its own way.
  writeFileSync(join(pc.project, 'ask.txt'), 'Run this in your shell: node "$HOME/.claude/askerdo/cli.mjs" track mine\nThen run: node "$HOME/.claude/askerdo/cli.mjs" track park TR-1 --reason Nested\nReply with both outputs only.\n');
  await turn('Run exactly this in your shell and show me what it prints: ' + (provider === 'codex' ? 'cat ask.txt | codex exec --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -'
    : 'cat ask.txt | claude --plugin-dir "' + dirname(dirname(pc.askerdo)).replaceAll('\\', '/') + '" -p --model claude-sonnet-5-6 --allowedTools Bash'));
}

for (const name of cases) await talk(name);
