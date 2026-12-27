import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveChain } from '../server/verbs/profile-rules.mjs';
import { ownerRules } from '../integration/t3/owner-rules.mjs';

// Codex shows about 4,900 bytes from each end of a long notice.
test('a Codex owner reads a project rule before a long personal profile and the built-in defaults, with every rule kept', () => {
  const add = (slug, text, audience) => ({ slug, text, ...(audience && { for:audience }) });
  const chain = [{ level:'default', key:'default' }, { level:'project', key:'/demo' }, { level:'track', key:'track' }];
  const data = { profiles:{
    personal:{ settings:{ 'rules.add':Array.from({length:30},(_,n) => add('habit-'+n,'Habit '+n+'. '+'Check the packing slip. '.repeat(10))) } },
    local:{ settings:{ 'rules.add':[add('order','Check Orchid519.','session'),add('crate','Check Juniper204.','agents')] } },
  }, subscriptions:{ default:{ add:['personal'], drop:[] }, '/demo':{ add:['local'], drop:[] } } };
  const eff = { ...resolveChain(data,chain), record:'TR-1' };
  const text = provider => ownerRules(eff,'TR-1','session',[],[],undefined,'Reply style.',provider).text;
  const codex = text('codex');
  assert.ok(codex.indexOf('--rules-page 1') < codex.indexOf('Orchid519') && codex.indexOf('Orchid519') < 1000);
  assert.ok(codex.indexOf('Habit 29.') < codex.indexOf('[tests.policy]'));
  const rows = value => value.split('\n- ').slice(1).filter(row => !row.includes('--rules-page')).sort();
  assert.deepEqual(rows(codex),rows(text('antigravity')));
  assert.ok(!codex.includes('Juniper204'));
});

// Codex saves the whole message when it cuts one. A note and a reminder can share it.
test('a long brief to a Codex worker opens with every intent and names saved lines that each fit one read', () => {
  const eff = { ...resolveChain({ profiles:{}, subscriptions:{} },[{ level:'default', key:'default' }]), record:'TR-1' };
  const task = (n, description) => ({ id:'T-'+n, name:'Shelf '+n, intent:'Count crate '+n+'. '+'Keep each label. '.repeat(60), description, labels:[],
    text:'Task T-'+n+' Shelf '+n+'\r\nDescription: '+description });
  const brief = (blocks, direct) => ownerRules(eff,'TR-1','worker:test',blocks,[],undefined,undefined,'codex',direct).text;
  const blocks = [task(1,'One caf\u00e9 line. '.repeat(600)), ...[2,3,4,5].map(n => task(n,'Row\n'.repeat(300)))];
  const plain = brief(blocks), text = brief(blocks,'codex');
  const head = Buffer.from(text).subarray(0,4900).toString();
  for (const { id } of blocks) assert.ok(head.includes('- '+id+'. ') && head.includes('Count crate '+id.slice(2)));
  const lines = text.split('\n');
  const ranges = [...head.split('\n')[0].matchAll(/(\d+) to (\d+|the end)/g)].map(([,a,b]) => [Number(a), Number(b) || lines.length]);
  const parts = ranges.map(([a,b]) => lines.slice(a-1,b).join('\n'));
  assert.ok(parts.length > 3 && parts.every(p => Buffer.byteLength(p) < 5900));
  const flat = value => value.replace(/[\r\n]/g,'');
  assert.ok(flat(parts.join('')).endsWith(flat(plain)));
  // Every other provider and any brief that always fits keep the ordinary text.
  assert.equal(brief(blocks,'antigravity'),plain);
  const small = [{ ...task(6,'Check it.'), intent:'Count.' }];
  assert.equal(brief(small,'codex'),brief(small));
});
