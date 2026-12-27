/* The contract's checks under `claude plugin test`: the reply checks that flag and never rewrite, the
 * Agent-call checks and the rules in force on a dispatch. */
import { describe, expect, test } from 'claude-code/testing'
import { COLD_START, pressAgain, start, world } from './world.ts'
import { PLUGIN, HAND, GREEN, FLAG, OK, SUN, CHECKS, BAND, RULES, compose, notes, flags, reply, checked, replyRow } from './contract-kit.ts'

describe('the reply checks (flag, never rewrite)', () => {
  test('an em dash gets a dim note under the reply and a note the model reads (acceptance 5)', COLD_START, async ($: any, on: any) => {
    const w = checked(on)
    await start($, w)
    await compose($, ['terminal'])
    await reply($, OK + ' ' + GREEN + ' **Shipped** \u2014 the band is in.')
    expect(flags(w)).toEqual(['AskerDo: this reply: em or en dashes. Flagged, not rewritten.'])
    expect((await notes($, w)).length).toBe(1)
    expect((await notes($, w))[0]).toContain('your last reply: em or en dashes')
  })

  /* work with no task in hand never reaches the track; a take in hand later in the turn clears it */

  /* place files where the board puts it and an agent files nothing; a refusal nothing replaced in the turn is named at its end */

  test('a footer that disagrees with line 1 is flagged; so is a line 1 that promises a footer with none under it, and a glyph in the wrong slot', async ($: any, on: any) => {
    const w = checked(on, { ...CHECKS, weather: true })
    await start($, w)
    await reply($, OK + ' ' + SUN + ' ' + GREEN + ' **Run r06 passed** for T-304\n\n' + HAND + ' Needs you: go on the review?')
    expect(flags(w)[0]).toContain('disagrees with line 1')
    /* hand, sun, hand, its question unlabeled and with no footer */
    await reply($, HAND + ' ' + SUN + ' ' + HAND + ' **Store shape**\n\nOne file or many?\n\n|Option|What happens|\n|-|-|\n|a|one file|', 't2')
    expect(flags(w)[1]).toContain('promises a labeled footer')
    expect(flags(w)[1]).toContain('in the status slot')
  })

  /* a handoff close hands the user the resume command alone in a copy block */

  })

describe('the Agent-call checks', () => {
  /* each check by its profile key; the size rule only while the injection is off */
  test('with rules in force, a brief with no state note and no size rule is flagged and still dispatched', async ($: any, on: any) => {
    const w = checked(on)
    w.env.T3CODE_THREAD_ID = 'thread:root'
    w.tracks[0].session = 't3-thread:root'
    const delegate = 'mcp__t3-code__delegate_task'
    const reads: any[] = []
    const exec = w.exec
    const warning = 'The board refused this assignment.'
    let pending = false, paired = false
    on('fs.exists', (_$: any, e: any) => ({ value: String(e.path).endsWith('.work') ? paired : pending || !String(e.path).endsWith('.dispatch') }))
    w.exec = async (via: any, script: string, ...rest: any[]) => {
      if (!script.endsWith('claude-brief.mjs')) return exec(via, script, ...rest)
      const ask = JSON.parse(rest[1])
      if (ask.rules) return { exitCode: 1, stdout: '' }
      reads.push(ask)
      const text = pending ? warning : undefined
      pending = false
      return { exitCode: 0, stdout: JSON.stringify({ file: 'a'.repeat(64) + '.dispatch', text }) }
    }
    let failed = false
    on('tool.call', { tool: delegate }, (_$: any, e: any) => ({ result: e.task, ...(failed && { isError: true }) }))
    on('tool.call', { tool: 'Read' }, () => ({ result: 'sample' }))
    w.rules = { ...RULES, inject: false, values: { ...RULES.values, 'dispatch.stateNote': true, 'dispatch.outputRule': true } }
    on('tool.call', { tool: 'Agent' }, () => ({ result: 'spawned' }))
    await start($, w)
    await $.turn.start({ text: 'work', turnId: 't1' })
    const r = await w.call($, { tool: 'Agent', description: 'the fixer', prompt: 'Fix the band.', model: 'fable' })
    expect(r.result).toBe('spawned')
    expect(flags(w)[0]).toBe('AskerDo: the dispatch of the fixer: the brief names no -state.md note; '
      + 'the brief has no output-size rule. Flagged, not rewritten.')
    await $.turn.complete({ answer: OK + ' **Dispatched** the fixer.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
    expect((await notes($, w))[0]).toContain('the dispatch of the fixer: the brief names no -state.md note')
    /* a note only cited as reading is another lane's record, not this one's */
    await w.call($, { tool: 'Agent', description: 'the reader', prompt: 'Read docs/x/t1-review-state.md first. Fix the band.', model: 'fable' })
    expect(flags(w).at(-1)).toContain('the dispatch of the reader: the brief names no -state.md note')
    const before = w.runPosts.length
    const task = 'Check both widths.'
    expect(reads.length).toBe(0)
    const dispatched = await w.call($, { tool: delegate, task, title: 'layout', role: 'review' })
    expect(reads).toEqual([{ thread: w.env.T3CODE_THREAD_ID, session: w.sid, cwd: w.cwd, parent: true, dispatched: true }])
    expect(w.told.some((t: any) => t.content[0].text.includes(warning))).toBe(false)
    expect(dispatched.result).toBe(task)
    expect(flags(w).at(-1)).toContain('layout')
    expect(w.runPosts.length).toBe(before)
    const count = flags(w).length
    pending = true
    await w.call($, { tool: delegate, task, title: 'nested', agentId: 'worker' })
    expect(flags(w).length).toBe(count)
    expect(reads.length).toBe(1)
    await w.call($, { tool: 'Read', file_path: 'sample.txt' })
    await w.call($, { tool: 'Read', file_path: 'sample.txt' })
    expect(reads.length).toBe(2)
    expect(w.told.filter((t: any) => t.content[0].text.includes(warning)).length).toBe(1)
    expect(reads[1].dispatched).toBe(undefined)
    /* unpaired, a later dispatch starts no process; paired, each successful one sends the hint alone */
    await w.call($, { tool: delegate, task, title: 'layout' })
    expect(reads.length).toBe(2)
    paired = true
    await w.call($, { tool: 'Read', file_path: 'sample.txt' })
    await w.call($, { tool: delegate, task, title: 'nested', agentId: 'worker' })
    failed = true
    await w.call($, { tool: delegate, task, title: 'layout' })
    expect(reads.length).toBe(2)
    failed = false
    await w.call($, { tool: delegate, task, title: 'layout' })
    expect(reads.length).toBe(3)
    expect([reads[2].dispatched, JSON.stringify(reads).includes(task)]).toEqual([true, false])
    /* T3 resumes the chat in a new process between turns: the notice that came meanwhile is told once, to the
       T3 thread that dispatched under any Claude session, and never to a worker, another chat or an ordinary session */
    const own = { sid: w.sid, thread: w.env.T3CODE_THREAD_ID }
    const opened = async (sid: string, thread: string | undefined) => {
      const left = JSON.parse(JSON.stringify(w.stored))
      await w.step($)
      await w.clock.settle()
      Object.assign(w, { sid, stored: left })
      w.env.T3CODE_THREAD_ID = thread
      w.told.length = reads.length = 0
      pending = true
      await start($, w)
      await w.call($, { tool: 'Read', file_path: 'sample.txt', agentId: 'worker' })
      expect(reads.length).toBe(0)
      for (let n = 0; n < 3; n++) await w.call($, { tool: 'Read', file_path: 'sample.txt' })
      return [reads.length, w.told.filter((t: any) => t.content[0].text.includes(warning)).length]
    }
    expect(await opened('another-session', own.thread)).toEqual([1, 1])
    expect(await opened(own.sid, 'thread:unrelated')).toEqual([0, 0])
    expect(await opened(own.sid, undefined)).toEqual([0, 0])
    expect(await opened(own.sid, own.thread)).toEqual([1, 1])
    expect(reads[0]).toEqual({ thread: own.thread, session: own.sid, cwd: w.cwd, parent: true })
    /* the user's prompt brings it too, so an answer about an agent is true before any call */
    w.told.length = 0
    pending = true
    await $.prompt.submit({ text: 'How is it going?' })
    expect(w.told.filter((t: any) => t.content[0].text.includes(warning)).length).toBe(1)
  })

  /* the pairing answers for whichever track it holds now: one credential path never keeps an earlier track or a fallback */

  /* a quick second message, or a turn's end, while the prompt that carries a flag is still being accepted */

  /* a user with no board has no rules in force, so no dispatch checks */

  /* the agent settles a brief against the rules it carries, so no line in a brief or its file refuses */

  /* a nested agent's sub-dispatch is its own brief, never the session's */

  /* a lane that handed work on to another agent; its size taken at the agent's last step */

  /* with no rules in force the commit join reads the agent's run, ended or open, so a subagent's commit links to its task */
  })

describe('the rules in force', () => {
  function spawning(on: any, rules: any, top?: any) {
    const w = world(on)
    w.rules = rules
    w.spawned = [] as string[]
    on('agent.spawn', ($: any, e: any) => { w.spawned.push(e.prompt); return { model: 'opus', agentId: 'a' + w.spawned.length } })
    /* the engine's shape: its context_management section is answered through prompt.section and
       kept until prompt.section is invalidated, the one change its recorded system prompt takes */
    const kept: { text?: string } = {}
    on('ui.invalidate', ($: any, e: any, next: any) => { if (e.event === 'prompt.section') kept.text = undefined; return next(e) })
    on('prompt.section', ($: any, e: any) => ({ text: e.text }))
    /* the engine asking again, as after a plugin reload */
    w.reask = () => { kept.text = undefined }
    on('prompt.compose', async () => {
      if (kept.text === undefined) kept.text = (await top.prompt.section({ name: 'context_management', text: 'core context' })).text
      return { sections: [{ id: 'intro', text: 'core', scope: 'shared' }, { id: 'context_management', text: kept.text, scope: 'session' }] }
    })
    return w
  }
  const carried = async ($: any, surfaces: string[]) => {
    const r = await compose($, surfaces)
    expect(r.sections.map((s: any) => s.id)).toEqual(['intro', 'context_management'])
    return r.sections[1].text
  }
  /* the latest as-of time a text carries */
  const latest = (t: string) => (t.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/g) || []).sort().at(-1)

  test('a dispatch gets the block appended once per revision, and the main session gets it too', async ($: any, on: any) => {
    const w = spawning(on, RULES, $)
    const shells: string[] = []
    on('tool.call', { tool: 'Bash' }, ($: any, e: any) => { shells.push(e.command); return { result: { stdout: '', stderr: '', interrupted: false } } })
    await start($, w)
    /* a thread resumed in a new process, its record from before */
    await $.classic.SessionStart({ source: 'resume' })
    await $.agent.spawn({ prompt: 'Fix the band.', description: 'fixer' })
    await $.agent.spawn({ prompt: 'Fix it.\n\n' + RULES.text, description: 'again' })
    expect(w.spawned[0]).toBe('Fix the band.\n\n' + RULES.text)
    /* the rules are resolved for the track the session holds */
    const read = w.runs.filter((r: any) => r.script.endsWith('/rules.mjs')).at(-1).args
    expect(read[read.indexOf('--track') + 1]).toBe('TR-3')
    expect(w.spawned[1].split('Rules in force').length).toBe(2)
    /* its first prompt carries the blocks; the first request's answer is core's, asked again once it went out */
    await $.prompt.submit({ text: 'go on' })
    const resumed = w.contexts.at(-1).join(' ')
    expect([resumed.includes('rev r1'), !!latest(resumed)]).toEqual([true, true])
    expect(await carried($, ['mobile'])).toBe('core context')
    await replyRow($, 'u-resumed', 'Going on.')
    const first = await carried($, ['mobile'])
    /* the same text keeps its as-of time, so the record does not churn */
    expect([first.includes('rev r1'), latest(first)]).toEqual([true, latest(resumed)])
    await w.clock.advance(5000)
    w.rules = { ...RULES, revision: 'r2', text: 'Rules in force (AskerDo rev r2, for T-13):\n- Few tests. [built in]' }
    await w.call($, { tool: 'mcp__askerdo__task_update', id: 'T-13', status: 'done' })
    await $.agent.spawn({ prompt: 'Next.', description: 'after' })
    expect(w.spawned[2]).toContain('for T-13')
    /* a profile edit under a frozen band reaches the next prompt, sent or typed, and the next dispatch */
    await $.turn.start({ text: 'work', turnId: 't1' })
    await $.turn.complete({ answer: FLAG + ' Done.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
    await w.clock.settle()
    w.rules = { ...RULES, revision: 'r3', text: 'Rules in force (AskerDo rev r3, for TR-3):\n- A line added. [yours]',
      agents: { revision: 'r3', text: 'Rules in force (AskerDo rev r3, for its agents):\n- A line added. [yours]' } }
    w.profilesAt = 2
    w.change()
    await w.clock.settle()
    await $.prompt.submit({ text: 'carry on', origin: { kind: 'peer' } })
    /* the system prompt stays as first sent, so the cache holds; the change rides the prompt as a note,
       its block the latest in view */
    expect(await carried($, ['desktop'])).toBe(first)
    const note = w.contexts.at(-1).join('\n')
    expect([note.includes('A line added'), note.includes('rev r1')]).toEqual([true, false])
    expect(String(latest(note)) > String(latest(first))).toBe(true)
    /* asked again, as after a reload, the answer is the same */
    w.reask()
    expect(await carried($, ['desktop'])).toBe(first)
    /* told once */
    await $.prompt.submit({ text: 'and again' })
    expect(w.contexts.at(-1).join('\n')).not.toContain('A line added')
    await $.agent.spawn({ prompt: 'Then.', description: 'later' })
    expect(w.spawned[3]).toContain('rev r3, for its agents')
    /* a track the model's own shell call leaves, then takes, reaches the next prompt's rules with the band
       frozen; an agent's shell resume moves nothing */
    w.rules = (args: string[]) => ({ ...RULES, revision: 'r4', text: 'Rules in force (AskerDo rev r4):\n- Few tests. [built in]\n- A line for ' + (args.includes('--track') ? args[args.indexOf('--track') + 1] : 'this session') + '. [yours]' })
    const cli = (verb: string, agentId?: string) => w.call($, { tool: 'Bash', command: 'node ~/.claude/askerdo/cli.mjs ' + verb + ' --session sess-1', ...(agentId ? { agentId } : {}) })
    const ruled = async (text: string) => { await $.prompt.submit({ text, origin: { kind: 'peer' } }); return w.contexts.at(-1).join('\n') }
    const t3 = w.tracks.find((t: any) => t.id === 'TR-3'), t4 = w.tracks.find((t: any) => t.id === 'TR-4')
    delete t3.session
    await cli('track park TR-3 --reason later')
    expect(await ruled('parked')).toContain('for this session')
    t4.session = 'sess-1'
    await cli('resume TR-4')
    expect(await ruled('resumed')).toContain('for TR-4')
    /* a waiting handoff written from the shell freezes the band as the tool's does */
    /* while the session's agents run, a shell handoff write of the held track does not run and
       its result names what runs; once they land it goes through */
    const writes = () => shells.filter((c) => c.includes('handoff write')).length
    const before = writes()
    const waited = await cli('handoff write TR-4')
    expect([writes() - before, String(waited.result.stdout)]).toEqual([0, expect.stringContaining('"later"')])
    /* held as one step of a compound command, the answer first says the other steps did not run */
    const both = await w.call($, { tool: 'Bash', command: 'git commit -m wip && node ~/.claude/askerdo/cli.mjs handoff write TR-4 --session sess-1' })
    const said = String(both.result.stdout), plain = String(waited.result.stdout)
    expect([writes() - before, said.includes('"later"'), said.length > plain.length, said.startsWith(plain.slice(0, 30))]).toEqual([0, true, true, false])
    for (const id of ['a1', 'a2', 'a3', 'a4']) await $.turn.complete({ answer: 'x', durationMs: 5, isAborted: false, turnId: 't-' + id, reason: 'answer', agentId: id })
    delete t4.session
    t4.handoffs.push({ id: 'TR-4.5', status: 'waiting', focus: 'f', fromSession: 'sess-1', created: new Date().toISOString() })
    await cli('handoff write TR-4')
    expect([writes() - before, w.stored.closedSessions]).toEqual([1, { 'sess-1': 'handed off' }])
    const reads = w.cliRuns().filter((r: any) => r.args[0] === 'track' && r.args[1] === 'mine').length
    await cli('resume TR-3', 'a1')
    expect(w.cliRuns().filter((r: any) => r.args[0] === 'track' && r.args[1] === 'mine').length).toBe(reads)
  })

  /* a typed resume's kickoff turn works under the taken track's rules from its first step */
  test('a resume\'s kickoff turn carries the taken track\'s rules, and so does a dispatch in that turn', async ($: any, on: any) => {
    const w = spawning(on, null, $)
    w.rules = (args: string[]) => {
      const tr = args.includes('--track') ? args[args.indexOf('--track') + 1] : ''
      const line = tr === 'TR-4' ? '\n- Every brief points at the preamble. [ws on WS-12]' : tr === 'TR-9' ? '\n- A side line. [ws on WS-12]' : ''
      const rev = tr === 'TR-4' ? 'r9' : tr === 'TR-9' ? 'r10' : 'r1'
      return { ...RULES, revision: rev, text: 'Rules in force (AskerDo rev ' + rev + '):\n- Few tests. [built in]' + line }
    }
    delete w.tracks[0].session
    await start($, w, 'desktop')
    expect(await carried($, ['desktop'])).not.toContain('preamble')
    await $.command.run({ command: 'askerdo', args: 'resume TR-4' })
    await w.clock.settle()
    /* the engine runs no hook of the mod's on its own submit, so what the turn reads is the notes and the prompt */
    const kickoff = w.prompts.findIndex((p: string) => p.includes('Kickoff for TR-4.2'))
    const read = [...w.appends.map((m: any) => m.content[0].text), w.prompts[kickoff], ...w.contexts[kickoff]].join('\n')
    expect([kickoff > -1, read.includes('Every brief points at the preamble.')]).toEqual([true, true])
    /* told once: the next prompt does not carry it again */
    await $.prompt.submit({ text: 'go on' })
    expect(w.contexts.at(-1).join('\n')).not.toContain('preamble')
    await $.agent.spawn({ prompt: 'Fix the band.', description: 'fixer' })
    expect(w.spawned.at(-1)).toContain('Every brief points at the preamble.')
    /* every turn the mod starts carries what changed: a track a typed command takes, then the
       band's submit chip; a refused submit puts the blocks back for the next */
    await $.command.run({ command: 'askerdo', args: 'track new WS-12 side work' })
    w.inbox['sess-1'] = [w.event('Q106', 'b')]
    w.marker += '+'
    await w.clock.advance(15000)
    await w.clock.settle()
    const band = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'AbovePrompt', props: BAND })
    const [appended, prompted] = [w.appends.length, w.prompts.length]
    w.appendDeny = 1
    w.submitThrows = 1
    await band.press({ key: 'inbox-submit' })
    await w.clock.settle()
    await pressAgain(band, 'inbox-submit')
    await w.clock.settle()
    const turn = [...w.appends.slice(appended).map((m: any) => m.content[0].text), ...w.prompts.slice(prompted)].join('\n')
    expect([w.prompts.length - prompted, turn.includes('A side line.')]).toEqual([1, true])
    await band.unmount()
  })

  /* a chat reopened in a new process: its recorded prompt goes out again, so only what differs may ride */
  describe('a reopened chat', () => {
    const block = (rev: string, ...lines: string[]) => {
      const text = ['Rules in force (AskerDo rev ' + rev + ', for default):', ...lines.map((l) => '- ' + l + ' [yours]')].join('\n')
      return { ...RULES, revision: rev, text, session: { revision: rev, text }, agents: { revision: rev, text } }
    }
    const OLD = block('r1', 'Old line.'), NEW = block('r2', 'New line.')
    /* as the engine stamps blocks: the store another process left, from a chat first sent OLD */
    const at = (n: number, b: any) => 'As of 2026-12-01 10:00:0' + n + '.\n' + b.text
    const id = PLUGIN + ':rules'
    const left = (sent: string, told = sent, rode = false) => ({ carrierSent: { 'sess-1': { facts: { surfaces: [], tools: [] }, rode, sent: [{ id, text: sent, scope: 'session' }], told: { [id]: told } } } })
    const reopened = async ($: any, on: any, rules: any, stored: any, messages: any[] = []) => {
      const w = spawning(on, rules, $)
      w.agentMessages.undefined = messages
      await start($, w)
      for (const [k, v] of Object.entries(stored)) w.stored[k] = v
      await $.classic.SessionStart({ source: 'resume' })
      w.say = async (text: string) => { const n = w.contexts.length; await $.prompt.submit({ text }); return w.contexts.slice(n).flat().filter(Boolean).join('\n') }
      return w
    }
    /* the store once a first process told these rules */
    const keep = (w: any) => JSON.parse(JSON.stringify({ carrierSent: w.stored.carrierSent, blockStamps: w.stored.blockStamps }))

    test('rules that did not change are not sent again', async ($: any, on: any) => {
      const w = await reopened($, on, OLD, {})
      /* with no record of what it has, every block goes, and a second reopen finds them in the transcript */
      const first = await w.say('go on')
      expect([first.includes('Old line.'), first.includes('replaces every earlier block of its kind in full')]).toEqual([true, true])
      const kept = keep(w).carrierSent['sess-1']
      expect([kept.rode, first.includes(kept.told[id])]).toEqual([true, true])
      w.agentMessages.undefined = [{ role: 'user', content: [{ type: 'text', text: first }] }]
      await $.classic.SessionStart({ source: 'resume' })
      expect(await w.say('again')).not.toContain('Rules in force')
      /* a rewind dropped that prompt: told again, once */
      w.agentMessages.undefined = []
      await $.classic.SessionStart({ source: 'resume' })
      expect((await w.say('rewound')).split('Old line.').length).toBe(2)
      expect(await w.say('more')).not.toContain('Rules in force')
    })

    test('of changed rules only the lines that changed go, and a rewind past them brings the whole block', async ($: any, on: any) => {
      const w = await reopened($, on, block('r2', 'Kept line.', 'New line.'), left(at(0, block('r1', 'Kept line.', 'Old line.'))))
      const note = await w.say('go on')
      expect([/Not in force[^]*Old line\.[^]*In force[^]*New line\./.test(note), note.includes('Kept line.')]).toEqual([true, false])
      expect(await w.say('more')).not.toContain('line.')
      await $.classic.SessionStart({ source: 'resume' })
      const whole = await w.say('rewound')
      expect([whole.includes('Kept line.'), whole.includes('New line.'), whole.includes('Old line.')]).toEqual([true, true, false])
    })

    test('a compaction before the first prompt rebuilds the blocks into the system prompt', async ($: any, on: any) => {
      const w = await reopened($, on, NEW, left(at(0, OLD)))
      await $.classic.SessionStart({ source: 'compact', session_id: w.sid })
      const system = await carried($, [])
      expect([system.includes('New line.'), system.includes('Old line.')]).toEqual([true, false])
      expect(await w.say('go on')).not.toContain('Rules in force')
    })

    /* the prompt a compaction ran ahead of is kept with its note; the engine asks what the request shows of it */

      })

  /* a role's line reaches an agent of that subagent type or on a task with that label, and no other */
  test('a line bound to one role rides only the dispatches that play it', async ($: any, on: any) => {
    const rows = [{ rule: 'few', text: 'Few tests.', source: 'built in' }, { rule: 'audit-ground', text: 'Read every record first.', source: 'yours', for: 'agents', role: 'audit' }]
    const w = spawning(on, { ...RULES, rows, agents: { revision: 'r1', text: RULES.text } })
    const base = w.cli
    w.cli = (args: string[], stdin?: string, env?: any) => (args[0] === 'task' && args[1] === 'block'
      ? { exitCode: 0, stdout: JSON.stringify({ id: args[2], labels: args[2] === 'T-8' ? ['Audit'] : [], text: 'Task ' + args[2] }) + '\n', stderr: '' }
      : base(args, stdin, env))
    /* the last run, ended handed on, rides its next dispatch with the run details */
    w.boardRuns.push({ run: 1, worker: 'agent', agentId: 'old', job: 'fixer 1', session: 'sess-0', pc: 'PC-1', started: '2026-11-14T09:00:00.000Z', heard: '2026-11-14T09:30:00.000Z',
      ended: '2026-11-14T09:30:00.000Z', how: 'handed_on', continueLine: 'CONTINUE: leg 2, Part C', stateNote: 'docs/t9-old-state.md', tasks: ['T-9'] })
    /* a review's state note read as a brief carries its own path in its head */
    w.fsRead = (path: string) => (path.endsWith('r-review-state.md') ? 'Run details: state note docs/r-review-state.md.' : '')
    await start($, w)
    await $.agent.spawn({ prompt: 'T-8: audit the accounts.', description: 'auditor' })
    await $.agent.spawn({ prompt: 'Look around.', description: 'scout', subagentType: 'audit' })
    await $.agent.spawn({ prompt: 'T-9: fix the band.', description: 'fixer', subagentType: 'general-purpose' })
    expect(w.spawned.map((p: string) => p.includes('Read every record first.'))).toEqual([true, true, false])
    expect(w.spawned[2]).toContain(RULES.text)
    expect(['Last run on T-9: agent fixer 1, handed on', 'CONTINUE: leg 2, Part C', 'job fixer', 'mcp__askerdo__task_update'].map((x) => w.spawned[2].includes(x))).toEqual([true, true, true, true])
    /* the note the brief labels, else the one the earlier run kept, and never one only cited as reading;
       a label beats a cite that calls itself a state note, and a placeholder is none */
    await $.agent.spawn({ prompt: 'T-9: Reading: the first fix lane\'s state note docs/r-review-state.md (Findings 1, 7).\n\nState note: docs/t9-fix-state.md.', description: 'fixer 3' })
    await $.agent.spawn({ prompt: 'T-8: from the review (docs/r-review-state.md Findings 2), fix the audit. Keep docs/<your lane>-state.md current.', description: 'auditor 2' })
    await w.clock.settle()
    const noteOf = (id: string) => (w.boardRuns.find((r: any) => r.agentId === id) || {}).stateNote || ''
    expect(['a3', 'a4', 'a5'].map(noteOf)).toEqual(['docs/t9-old-state.md', 'docs/t9-fix-state.md', ''])
    expect([w.spawned[3].includes('state note docs/t9-fix-state.md'), w.spawned[4].includes('state note docs/r-review-state.md')]).toEqual([true, false])
  })

  /* where an organization's guard keeps the prompt and classic hooks from running */
  })
