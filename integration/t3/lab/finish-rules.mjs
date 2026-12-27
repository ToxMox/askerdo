// Which rule lines the finish check's threads and agents read. The default, the project, the workstream and each track hold
// one line, each track also one for agents alone and one for its thread alone. Every request must leave exactly the right
// ones in force, with none said twice.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// The marked lines a text leaves in force, read top to bottom as a model would: a whole block replaces what stood, a change adds and takes away.
export function inForce(text, lines) {
  let on = new Set(), blocks = 0, mode;
  const again = [];
  for (const row of text.split('\n')) {
    if (row.startsWith('AskerDo writes this file from AGENTS.md')) mode = 'add';
    else if (row.startsWith('Rules in force (AskerDo rev ')) { on = new Set(); blocks++; mode = 'add'; }
    else if (row.startsWith('Rules changed (AskerDo rev ')) { blocks++; mode = undefined; }
    else if (row === 'In force from now on:') mode = 'add';
    else if (row === 'Not in force for you:') mode = 'drop';
    else if (!row.startsWith('- ')) { if (row.trim()) mode = undefined; }
    const said = mode && row.startsWith('- ') && lines.find(line => row.includes(line));
    if (!said) continue;
    if (mode === 'drop') on.delete(said);
    else if (on.has(said)) again.push(said);
    else on.add(said);
  }
  return { on: [...on], again, blocks };
}

export async function rulesFor(pc, { ws, home, line }) {
  const { call, model } = pc, lines = [], text = said => { lines.push(said); return said; };
  const rule = (name, slug, said, who) => call('profileRule', { name, op: 'add', slug, text: said, ...(who && { for: who }) });
  async function profile(name, record, rows) {
    await call('profileDefine', { name, set: ['agent.soft=300000'] });
    for (const [slug, said, who] of rows) await rule(name, slug, said, who);
    await call('profileAdd', { record, name });
  }
  const wide = [text('Name the paper size.'), text('Keep two spare sheets.')], shop = text('Use the blue ink.');
  await profile('all-work', 'default', [['paper', wide[0]]]);
  await profile('this-project', home, [['spare', wide[1]]]);
  await profile('this-shop', ws.id, [['ink', shop]]);
  // With an AGENTS.md, Codex also reads the project's rules from the file AskerDo keeps beside it.
  writeFileSync(join(pc.project, 'AGENTS.md'), 'One poster per sheet.\n');
  await pc.cli('codex', 'refresh');
  return {
    wide,
    judge(spot, mark, right) {
      const all = model.saw(mark).map(seen => inForce(seen, lines)), wrong = new Set();
      for (const { on, again } of all) {
        for (const one of right) if (!on.includes(one)) wrong.add('missing: ' + one);
        for (const one of on) if (!right.includes(one)) wrong.add('not its own: ' + one);
        for (const one of again) wrong.add('twice: ' + one);
      }
      if (wrong.size && process.env.ASKERDO_FINISH_LOG) for (const [i, seen] of model.saw(mark).entries()) console.log('read  ' + (i + 1) + ', ' + all[i].on.length + ' lines: ' + seen.slice(-700).replace(/\s+/g, ' '));
      line(all.length > 0 && !wrong.size, spot + ', its rules', all.length ? [...wrong].join(' | ') || right.length + ' lines, each once' : 'the model got no request');
    },
    async onTrack(track, word) {
      const held = 'track-' + word.toLowerCase(), its = { track: text('Fold the ' + word + ' sheet twice.'), agents: text('Agents count the ' + word + ' sheets.'), thread: text('Tell the user about the ' + word + ' sheet.') };
      await profile(held, track, [['fold', its.track], ['count', its.agents, 'agents'], ['tell', its.thread, 'session']]);
      return { thread: () => [...wide, shop, its.track, its.thread], agent: () => [...wide, shop, its.track, its.agents],
        async change() { its.track = text('Fold the ' + word + ' sheet three times.'); await rule(held, 'fold', its.track); } };
    },
  };
}
