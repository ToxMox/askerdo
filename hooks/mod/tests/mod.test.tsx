/* The mod core under `claude plugin test`: the switch, and the
 * typed tools' validation and their CLI calls. */
import { describe, expect, test } from 'claude-code/testing'
import { COLD_START, start, world } from './world.ts'
import { NEEDS_TRACK, resumeBlock } from '../../../lib/mod-core.mjs'
import { runsInCaller } from '../../../lib/caller-runs.mjs'
import { TOOL, ASKED } from './mod-kit.ts'

describe('session start', () => {
  test('registers the typed tools in the prompt and the one command, which the typeahead offers', COLD_START, async ($: any, on: any) => {
    const w = world(on)
    await start($, w)
    expect(w.tools.map((t: any) => t.name)).toEqual(['ask', 'override_request', 'note', 'answer', 'take_back', 'decide', 'fact', 'undo', 'task_update', 'place', 'handoff_write', 'handoff_update', 'review_covers', 'coverage', 'depth', 'drawn'])
    /* the rarely called ones load through ToolSearch on first use */
    expect(w.tools.filter((t: any) => t.isDeferred === true).map((t: any) => t.name).sort()).toEqual(['coverage', 'drawn', 'handoff_update', 'handoff_write', 'override_request', 'review_covers', 'take_back', 'undo'])
    expect(w.tools.filter((t: any) => t.isDeferred !== true).every((t: any) => t.isDeferred === false)).toBe(true)
    expect(w.commands).toEqual(['askerdo'])
    expect(w.markers()).toEqual(['sess-1'])
    /* the typeahead's row for a bare /askerdo writes the space that runs the mod's command */
    const typed = await $.prompt.autocomplete({ text: '/askerdo', cursor: 8, token: '/askerdo', start: 0 })
    expect(typed.suggestions.map((r: any) => r.text)).toContain('/askerdo ')
  })

  })

describe('typed tools', () => {
  test('ask fills session, project and the held track\'s workstream, and answers the tokens', async ($: any, on: any) => {
    const w = world(on)
    await start($, w)
    /* a pick no option has and a field no question has are left out and named; the question is asked */
    const mended = await $.tool.call({ tool: TOOL('ask'), kind: 'general', name: 'n', ask: ASKED, why: 'g', blocking: false, plan: 'P-1',
      options: [{ type: 'a', option: 'one' }, { type: 'b', option: 'many' }], pick: 'c' })
    const asked = JSON.parse(w.last('register').stdin)
    expect([mended.deny, mended.result.includes('plan'), mended.result.includes('pick'), 'plan' in asked, asked.pick === 'c']).toEqual([undefined, true, true, false, false])
    const r = await $.tool.call({ tool: TOOL('ask'), kind: 'general', name: 'store shape', ask: ASKED, why: 'One or many?', blocking: true,
      options: [{ type: 'a', option: 'one' }, { type: 'b', option: 'many' }], pick: 'b', gates: ['T-13'], track: 'TR-3' })
    expect(r.result).toContain('answer tokens 513a, 513b; pick 513b')
    const run = w.last('register')
    expect(run.args).toEqual(['register', '--json'])
    const sent = JSON.parse(run.stdin)
    expect([sent.kind, sent.why, sent.pick, sent.gates, sent.track, sent.session, sent.projectDir, sent.workstream, sent.options.map((o: any) => o.type)]).toEqual(
      ['general', 'One or many?', 'b', ['T-13'], 'TR-3', 'sess-1', 'C:/src/proj', 'WS-11', ['a', 'b']])
  })

  /* the desktop hands a spare to a project before its first prompt */

  test('a CLI refusal reaches the model as the tool error', async ($: any, on: any) => {
    const w = world(on)
    await start($, w)
    w.fail.register = 'several workstreams: WS-1, WS-2; put workstream in the payload'
    const r = await $.tool.call({ tool: TOOL('ask'), kind: 'general', name: 'n', ask: ASKED, why: 'g', blocking: false })
    expect(r.deny).toBe('ask failed: several workstreams: WS-1, WS-2; put workstream in the payload')
  })

  test('note, fact and task_update run the CLI with this session', async ($: any, on: any) => {
    for (const tool of ['Edit', 'Bash']) on('tool.call', { tool }, () => ({ result: 'ran' }))
    const w = world(on)
    /* another session holds the track, so the answer names its band and reminds the sender */
    w.tracks.push({ id: 'TR-5', key: 'trk5abcd', name: 'band rows', state: 'active', workstream: 'WS-11', session: 'sess-2', text: '', tasks: ['T-13'], now: [], handoffs: [] })
    w.tasks.push({ id: 'T-13', name: 'half', status: 'open', workstream: 'WS-11' })
    await start($, w)
    const noted = (await $.tool.call({ tool: TOOL('note'), id: 'T-13', body: 'half done' })).result
    expect([noted.startsWith('Noted on T-13.'), noted.includes('TR-5 (band rows)'), /raise your hand/i.test(noted)]).toEqual([true, true, true])
    /* nobody knows whether that session runs, so both are named; a T3 thread's state is known */
    expect([/next step/.test(noted), /next message/.test(noted)]).toEqual([true, true])
    w.tracks.at(-1).session = 't3-thread:two'
    w.change()
    await w.clock.settle()
    for (const busy of [true, false]) {
      w.fetchBy['/t3-tool'] = { status: 200, ok: true, headers: {}, text: JSON.stringify({ ok: true, result: { busy } }) }
      const said = (await $.tool.call({ tool: TOOL('note'), id: 'T-13', body: 'half done' })).result
      expect([/next step/.test(said), /next message/.test(said), /raise your hand/i.test(said)]).toEqual([busy, !busy, !busy])
    }
    expect(w.last('note').args).toEqual(['note', 'T-13', '--session', 'sess-1', '--json'])
    expect(w.last('note').stdin).toBe('half done')
    /* T-41 sits on TR-3, which this session holds: no reminder */
    expect(/raise your hand/i.test((await $.tool.call({ tool: TOOL('note'), id: 'T-41', body: 'on my own line' })).result)).toBe(false)
    /* a note promising later work is written and its answer names the calls that give it a home */
    const later = (await $.tool.call({ tool: TOOL('note'), id: 'T-41', body: 'The resize case is for later.' })).result
    expect([later.startsWith('Noted on T-41.'), later.includes('checks.add'), later.includes('fact')]).toEqual([true, true, true])
    /* the fact tool records through knowledge new with this session, the body on stdin */
    const fact = await $.tool.call({ tool: TOOL('fact'), title: 'The port is 1748', body: 'Seen in the server log.', files: ['server/*.mjs'] })
    expect([String(fact.result).startsWith('K-90 recorded'), w.last('knowledge new').args.includes('--session'), w.last('knowledge new').stdin]).toEqual([true, true, 'Seen in the server log.'])
    expect((await $.tool.call({ tool: TOOL('note'), id: 'X-1', body: 'b' })).deny).toContain('note refused')
    /* a question's notes hold its answer: the refusal points at the decision or the gated task */
    expect((await $.tool.call({ tool: TOOL('note'), id: 'Q12', body: 'b' })).deny).toContain('decision')
    /* one board call, the note riding it */
    const t = await $.tool.call({ tool: TOOL('task_update'), id: 'T-13', status: 'done', note: 'shipped' })
    expect(t.deny).toBeUndefined()
    expect(w.last('task update').args).toEqual(['task', 'update', 'T-13', '--status', 'done', '--note', 'shipped', '--session', 'sess-1', '--json'])
    /* a description rewritten with the title left prints the title, as the note tool does */
    const rewrote = (await $.tool.call({ tool: TOOL('task_update'), id: 'T-13', note: 'scope moved', description: 'the new work' })).result
    expect([rewrote.includes('description amended'), rewrote.includes('The old title')]).toEqual([true, true])
    /* another tracker's status words are read as the board's own */
    await $.tool.call({ tool: TOOL('task_update'), id: 'T-13', status: 'completed' })
    expect(w.last('task update').args).toContain('done')
    await $.tool.call({ tool: TOOL('task_update'), id: 'T-13', status: 'in_progress' })
    expect(w.last('task update').args).toContain('--in-hand')
    /* a close's leftovers ride the CLI's stdin */
    const left = [{ name: 'A bug it found', runBy: 'orchestrator' }, { name: 'Later', runBy: 'fork', unplaced: 'waits on the other line', wake: 'track-ends TR-2' }]
    const work = { problem: 'The list has no order', change: 'sort it', ifDropped: 'it stays unsorted' }
    expect((await $.tool.call({ tool: TOOL('task_update'), id: 'T-13', status: 'done', leftovers: [left[0], { ...left[1], ...work }] })).deny).toBeUndefined()
    /* the board is sent the work as a description, never a field it does not know */
    const sentLeft = JSON.parse(w.last('task update').stdin)
    expect([w.last('task update').args.includes('--leftovers'), sentLeft]).toEqual([true, [left[0], { ...left[1], description: sentLeft[1].description }]])
    expect(Object.values(work).every((v) => sentLeft[1].description.includes(v))).toBe(true)
    /* a take and a let-go say which, in words */
    expect((await $.tool.call({ tool: TOOL('task_update'), id: 'T-13', inHand: true })).result).toMatch(/T-13 taken in hand/)
    expect((await $.tool.call({ tool: TOOL('task_update'), id: 'T-13', inHand: false })).result).toMatch(/T-13 let go/)
    /* a ruling naming no files or commands governs the commands this turn ran and none of its edited files; one naming [] governs none */
    await $.tool.call({ tool: 'Edit', file_path: 'C:/src/proj/lib/a.mjs', old_string: 'a', new_string: 'b' })
    await $.tool.call({ tool: 'Bash', command: 'git commit -m x && npm publish' })
    await $.tool.call({ tool: TOOL('decide'), title: 'Publish from dev', words: 'publish from dev' })
    const proposed = JSON.parse(w.last('decide').stdin)
    expect([proposed.files, proposed.commands]).toEqual([undefined, ['npm publish']])
    await $.tool.call({ tool: TOOL('decide'), title: 'Rows first', files: [] })
    expect(JSON.parse(w.last('decide').stdin).commands).toBeUndefined()
    /* override_request asks with this session and answers the reply's block; an agent reports it
       to its session instead, through the tool or the CLI, and nothing runs */
    const ov = await $.tool.call({ tool: TOOL('override_request'), kind: 'fix', record: 'K-3', body: 'The port is 17480.', summary: 'Fix the port', reason: 'an import cut a digit' })
    expect(ov.result).toContain('fix K-3 or keep K-3')
    expect(w.last('override').args).toEqual(['override', 'request', '--session', 'sess-1', '--json'])
    expect(JSON.parse(w.last('override').stdin).items).toEqual([{ record: 'K-3', body: 'The port is 17480.' }])
    const at = await $.tool.call({ tool: TOOL('override_request'), kind: 'fix', record: 'K-404', body: 'b', summary: 's', reason: 'r' })
    expect([at.deny, String(at.result).includes('K-404'), String(at.result).includes('keep K-404')]).toEqual([undefined, true, false])
    const ran = w.cliRuns().length
    const agent = await $.tool.call({ tool: TOOL('override_request'), kind: 'fix', record: 'K-3', summary: 's', reason: 'r', agentId: 'ag-1' })
    const shell = await $.tool.call({ tool: 'Bash', command: 'node ~/.claude/askerdo/cli.mjs override request K-3 --kind fix --summary s', agentId: 'ag-1' })
    expect(agent.deny).toBeUndefined()
    expect(w.cliRuns().length).toBe(ran)
    /* an agent's live board write is refused, one after a seam a failing && skips too; on a scratch board it runs */
    const track = 'node ~/.claude/askerdo/cli.mjs track new --workstream WS-1 --name x'
    const denied: boolean[] = []
    for (const command of [track, 'node seed.mjs && export ASKERDO_ROOT=/s/store\n' + track, 'export ASKERDO_ROOT=/s/store\n' + track, 'ASKERDO_BOARD_URL=file:/s/lane.db ' + track])
      denied.push(/ASKERDO_BOARD_URL=file:/.test(String((await $.tool.call({ tool: 'Bash', command, agentId: 'ag-1' })).deny)))
    expect(denied).toEqual([true, true, false, false])
  })

  /* no process for a command or script the local server runs; its 409
     starts the process; a call it failed may have run, so it is never run again.
     With no local server answering, the board verb starts it once and the call
     goes on the route; a start that fails is told and nothing runs. */
  test('the CLI and the scripts go through the local route, started once when none answers; a 409 spawns, a 500 is not run again', async ($: any, on: any) => {
    const w = world(on, { server: false })
    await start($, w)
    const starts = () => w.spawns().filter((x: any) => x.args[0] === 'board').length
    const cliSpawns = () => w.spawns().filter((x: any) => x.script.endsWith('askerdo.mjs') && x.args[0] !== 'board')
    expect(starts()).toBe(1)
    expect(w.routed.every((c: any) => c.cwd === 'C:/src/proj' && c.env.USERPROFILE === 'C:/Users/test-home' && c.version)).toBe(true)
    expect(w.routed.map((c: any) => c.argv[0])).toEqual(expect.arrayContaining(['depth-marker', 'mod-alias']))
    /* what the server would refuse is never posted: the load's first scan runs once, as a process */
    expect(w.routed.filter((c: any) => runsInCaller(c.argv))).toEqual([])
    expect(cliSpawns().map((x: any) => x.args.slice(0, 2).join(' '))).toEqual(['proc triggers'])
    const loaded = cliSpawns().length
    w.routeStatus.register = 409
    const r = await $.tool.call({ tool: TOOL('ask'), kind: 'general', name: 'store shape', ask: ASKED, why: 'g', blocking: true,
      options: [{ type: 'a', option: 'one' }, { type: 'b', option: 'many' }], pick: 'b' })
    expect(r.result).toContain('512b')
    expect(w.routed.some((c: any) => c.argv[0] === 'register' && JSON.parse(c.stdin).name === 'store shape')).toBe(true)
    expect(cliSpawns().slice(loaded).map((x: any) => x.args[0])).toEqual(['register'])
    w.routeStatus.task = 500
    const t = await $.tool.call({ tool: TOOL('task_update'), id: 'T-13', status: 'done' })
    expect(t.deny).toContain('may have run')
    delete w.routeStatus.task
    /* a dead server's local.json: one refused connect starts the server, and the call goes again on the route */
    const done = () => $.tool.call({ tool: TOOL('task_update'), id: 'T-13', status: 'done' })
    w.serverDown = true
    expect((await done()).deny).toBeUndefined()
    expect([starts(), w.last('task update').via]).toEqual([2, 'route'])
    /* a start that fails says so plainly, and is not tried again until local.json changes */
    w.serverDown = true
    w.fail.board = 'the board server did not come up: port 7777 is held'
    const refused = await done()
    expect(refused.deny).toContain('could not be started')
    expect(refused.deny).toContain('port 7777 is held')
    const posts = () => w.posts.filter((f: any) => f.url.includes('/local/cli')).length
    const tried = posts()
    await done()
    expect([starts(), posts()]).toEqual([3, tried])
    delete w.fail.board
    w.localServer()
    expect((await done()).deny).toBeUndefined()
    expect([starts(), posts()]).toEqual([3, tried + 1])
    expect(cliSpawns().some((x: any) => x.args[0] === 'task')).toBe(false)
    /* a take the server ran whose reply was reset keeps its lines; the next prompt carries them, once */
    const mod = w.serverBy['/local/mod']
    w.fetchBy['/local/mod'] = (e: any) => {
      const out = mod(e)
      if (JSON.parse(e.init.body).argv[1] !== 'take') return out
      delete w.fetchBy['/local/mod']
      throw new Error('askerdo: $.http.fetch(http://127.0.0.1:7777/x/local/mod) failed: ECONNRESET: The socket connection was closed unexpectedly')
    }
    w.inbox['sess-1'] = [w.event('Q106', 'a')]
    const told = () => w.told.filter((m: any) => /I answered Q106/.test(String(m.content[0].text))).length
    await $.prompt.submit({ text: 'one' })
    expect(told()).toBe(0)
    await $.prompt.submit({ text: 'two' })
    await $.prompt.submit({ text: 'three' })
    expect([told(), w.unacked('sess-1').length]).toEqual([1, 0])
  })

  /* the handoff lets the track go, and the reply closes on its resume block */
  test('handoff_write fills the depth, writes the marker, ends with the TR-n resume block and lets the track go', async ($: any, on: any) => {
    const w = world(on)
    on('agent.spawn', () => ({ model: 'opus', agentId: 'ag-1' }))
    /* the engine's list, read only while set */
    let unseenList: any[] | null = null
    on('agent.list', () => { if (!unseenList) throw new Error('no list'); return { value: unseenList } })
    await start($, w)
    expect(w.last('handoff write')).toBeUndefined()
    /* while work of the session runs, an agent known only from the engine's list included, the handoff is
       kept; it is written by itself once the last has landed, and one note carries the result */
    unseenList = [{ id: 'ag-unseen', description: 'Unseen lane', type: 'general-purpose', status: 'running' }]
    const unseen = await $.tool.call({ tool: TOOL('handoff_write'), goal: 'g', focus: 'write the tests', state: 's', verifyFirst: [{ path: 'C:/src/proj' }] })
    expect([unseen.result.includes('Unseen lane'), unseen.result.includes('/askerdo resume'), w.last('handoff write')]).toEqual([true, false, undefined])
    unseenList = null
    await $.agent.spawn({ description: 'Stall fix', prompt: 'Go.', tool_use_id: 'tu-1' })
    const waits = await $.tool.call({ tool: TOOL('handoff_write'), goal: 'g', focus: 'write the tests', state: 's', verifyFirst: [{ path: 'C:/src/proj' }] })
    expect([waits.deny, waits.result.includes('Stall fix'), w.last('handoff write')]).toEqual([undefined, true, undefined])
    /* an agent whose turn ends while it waits on background work of its own has not reported:
       the handoff is still kept */
    unseenList = [{ id: 'ag-1', description: 'Stall fix', type: 'general-purpose', status: 'waiting' }]
    await $.turn.complete({ answer: 'waiting on my suite', durationMs: 5, isAborted: false, turnId: 't-agw', reason: 'answer', agentId: 'ag-1' })
    await w.clock.advance(3000)
    await w.step($)
    expect(w.last('handoff write')).toBeUndefined()
    unseenList = [{ id: 'ag-1', description: 'Stall fix', type: 'general-purpose', status: 'completed' }]
    await $.turn.complete({ answer: 'done', durationMs: 5, isAborted: false, turnId: 't-ag', reason: 'answer', agentId: 'ag-1' })
    await w.step($)
    await w.clock.settle()
    await $.prompt.submit({ text: 'go on' })
    const landed = w.told.map((m: any) => JSON.stringify(m)).filter((t: string) => t.includes('/askerdo resume TR-3'))
    expect([w.cliRuns().filter((r: any) => r.args[0] === 'handoff' && r.args[1] === 'write').length, landed.length]).toEqual([1, 1])
    const before = w.markers().length
    w.tracks[0].session = 'sess-1'
    const rulings = ['no session starts the next leg itself', { id: 'R1', registered: 'Q61' }]
    const r = await $.tool.call({ tool: TOOL('handoff_write'), goal: 'g', focus: 'write the tests', state: 's', verifyFirst: [{ path: 'C:/src/proj', branch: 'ws-11' }], rulings })
    expect(r.result.endsWith(resumeBlock('TR-3'))).toBe(true)
    const run = w.last('handoff write')
    expect(run.args).toEqual(['handoff', 'write', 'TR-3', '--session', 'sess-1', '--json'])
    expect(JSON.parse(run.stdin).depthAtHandoff).toEqual({ tokens: 120000, percent: 60 })
    /* the rulings reach the store, which carries them until each is registered */
    expect(JSON.parse(run.stdin).rulings).toEqual(rulings)
    /* the track's marker written, then the session's own guard read */
    expect(w.markers().length).toBe(before + 2)
    /* the session holds no track now: a handoff asked for after it has none to write */
    expect((await $.command.run({ command: 'askerdo', args: 'handoff' })).text).toContain(NEEDS_TRACK)
    /* a track taken back through the CLI is read from the board at the next write */
    w.tracks[0].session = 'sess-1'
    const again = await $.tool.call({ tool: TOOL('handoff_write'), goal: 'g', focus: 'after the resume', state: 's', verifyFirst: [{ path: 'C:/src/proj' }] })
    expect(again.deny).toBeUndefined()
    expect(w.last('handoff write').args[2]).toBe('TR-3')
  })

  /* the board lets the track go and the long poll hears it before the write's own answer */

  /* a lost write reads back only a board copy that confirms every part it sent; an older row, another
     state or goal under the same focus, task notes the copy cannot show or a failed full read keep the attempt whole */
  })
