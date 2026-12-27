import assert from 'node:assert/strict';
import test from 'node:test';
import { finishSetup } from '../integration/t3/ui/finishSetup.ts';
import { reviewSelection } from '../integration/t3/ui/reviewSelection.ts';
import { reviewProjection } from './helpers/t3-review-projection.mjs';

const configPath = 'C:\\Users\\Casey Example\\.t3\\userdata\\keybindings.json';
const scope = { environmentId:'local', projectId:'project', threadId:'thread',
  cwd:'D:\\work\\sample', providerThreadId:'leg' };
const eligibility = { current:true, local:true, working:true, activeRunId:'run', blocked:false };
const selection = reviewSelection(scope, reviewProjection(scope,'Never include this private text.'), eligibility);
const nativeBoard = 'ba'.repeat(32);
const nativeFinish = 'fe'.repeat(32);
const other = 'be24'.repeat(16);
const binary = 'ae65'.repeat(16);
const cwd = 'C:\\Users\\Casey Example\\AppData\\Local\\AskerDo-T3-Development\\native\\' + nativeFinish;
const stamp = (sha256 = binary) => JSON.stringify({schema:2, operation:'finish', digest:nativeFinish, sha256}) + '\n';
const fresh = () => new AbortController().signal;

function lab(opts = {}) {
  const reads = [], opens = [];
  const probe = { live:true, receipt:{contents:stamp(),truncated:false,exists:true} };
  const terminal = { configPath, nativeBoard, nativeFinish,
    async open(target, signal) {
      opens.push(target);
      if (opts.open) return opts.open(probe,signal);
      return true;
    },
    ...opts.terminal };
  const setup = finishSetup(selection,terminal,async (path, signal) => {
    reads.push(path);
    assert.equal(signal.aborted,false);
    if (opts.read) return opts.read(probe,reads.length);
    return probe.receipt;
  }, () => probe.live);
  return { setup, reads, opens, probe, terminal };
}

test('reading the receipt opens nothing, and only the selected target reaches a new terminal', async () => {
  const {setup, reads, opens} = lab();
  assert.deepEqual(reads,[]);
  const result = await setup.review(60,fresh());
  const target = await selection.target(60);
  assert.equal(result.hash,binary);
  assert.equal(result.request,target.request.slice(0,12));
  assert.equal(opens.length,0);
  assert.equal(await result.start(fresh()),'opened');
  assert.equal(await result.start(fresh()),'changed');
  assert.deepEqual(reads,[cwd+'\\installed.json',cwd+'\\installed.json']);
  assert.deepEqual(opens,[{cwd,env:{
    T3CODE_TERMINAL_SHELL:cwd+'\\AskerDoT3.exe',
    ASKERDO_FINISH_LINK:target.link, ASKERDO_FINISH_SCOPE:target.expected,
    ASKERDO_FINISH_RUN:'run', ASKERDO_FINISH_MESSAGE:'message', ASKERDO_FINISH_REQUEST:target.request,
    ASKERDO_FINISH_MINUTES:'60',
  }}]);
  assert.doesNotMatch(JSON.stringify(opens),/private|prompt|"REVIEW"|\.ps1|approval|board/i);
});

test('missing, truncated, changed and malformed receipts do not open a terminal', async () => {
  for (const finish of [undefined,null,'',{},[nativeFinish],nativeFinish.toUpperCase(),nativeFinish + '\n',nativeBoard])
    assert.equal(lab({terminal:{nativeFinish:finish}}).setup,undefined);
  assert.equal(lab({terminal:{nativeBoard:undefined}}).setup,undefined);
  for (const path of ['D:\\checkout\\keybindings.json',configPath.replace('Casey Example','Public')])
    assert.equal(lab({terminal:{configPath:path}}).setup,undefined);
  for (const change of [{truncated:true},{truncated:undefined},{exists:false},
    {contents:stamp() + ' '},{contents:stamp().trim()},{contents:stamp('fake')},
    {contents:stamp().replace(nativeFinish,nativeBoard)},{contents:stamp().replace('finish','board')},{contents:'{'},{contents:'x'.repeat(513)}]) {
    const {setup, probe, opens} = lab();
    const checked = await setup.review(15,fresh());
    Object.assign(probe.receipt,change);
    assert.equal(await setup.review(15,fresh()),undefined);
    assert.equal(await checked.start(fresh()),'changed');
    assert.equal(opens.length,0);
  }
  const {setup,probe,opens} = lab();
  const checked = await setup.review(15,fresh());
  probe.receipt.contents = stamp(other);
  assert.equal(await checked.start(fresh()),'changed');
  assert.equal(opens.length,0);
});

test('a lost foreground, pending read, expired selection or cancellation vetoes both checks', async () => {
  for (const step of [1,2]) {
    for (const why of ['cancel','stale','unavailable','pin']) {
      const controller = new AbortController();
      const {setup,opens,terminal} = lab({read(probe,n) {
        if (step === n) {
          if (why === 'cancel') controller.abort();
          if (why === 'stale') probe.live=false;
          if (why === 'pin') terminal.nativeBoard=other;
          if (why === 'unavailable') throw new Error('Temporary read failure');
        }
        return probe.receipt;
      }});
      const review = await setup.review(15,controller.signal);
      if (step === 1) assert.equal(review,undefined);
      else assert.equal(await review.start(controller.signal),'changed');
      assert.equal(opens.length,0);
    }
  }
});

test('a lost terminal acknowledgment after dispatch never permits another open', async () => {
  for (const open of [() => false, () => { throw new Error('lost'); }, probe => { probe.live=false;return true; }]) {
    const {setup,opens} = lab({open});
    const checked = await setup.review(240,fresh());
    assert.deepEqual(await Promise.all([checked.start(fresh()), checked.start(fresh())]),['unknown','changed']);
    assert.equal(await checked.start(fresh()),'changed');
    assert.equal(opens.length,1);
  }
});
