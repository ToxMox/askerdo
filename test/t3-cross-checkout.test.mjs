import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardCall, startBoard } from '../lib/board-call.mjs';
import { newToken } from '../server/api.mjs';
import { writeTrackHandoff } from '../lib/tracks-session.mjs';
import { hiddenEditsAsync } from '../lib/loose-files.mjs';
import { dataDir } from '../lib/node-helpers.mjs';
import { openTarget, takeTrack } from '../lib/t3-switch.mjs';
import { dropTempDir, tempDir } from './helpers/sandbox.mjs';

// Two PCs: independent clones, data folders and board devices, one board. Where a case
// needs the same checkout path on both, one path is pointed at each PC's clone in turn.
async function twoPcs(t) {
  const root = tempDir('askerdo-t3-');
  const board = await startBoard();
  t.after(async () => { await board.close(); board.db.close(); dropTempDir(root); });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:process.platform === 'win32' ? 'NUL' : '/dev/null' });
  const pc = name => {
    const clone = join(root,name,'clone'), data = join(root,name,'data');
    mkdirSync(clone,{recursive:true});
    mkdirSync(data,{mode:0o700});
    const git = (...args) => execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
      ...args],{cwd:clone,env,windowsHide:true,encoding:'utf8',stdio:'pipe'}).trim();
    return { clone, data, git, edit:(file,text) => writeFileSync(join(clone,file),text+'\n') };
  };
  const sender = pc('sender'), receiver = pc('receiver');
  sender.git('init','-b','main');
  sender.edit('layout.txt','baseline');
  sender.edit('.gitignore','local.txt');
  sender.git('add','.');
  sender.git('commit','-m','Initial');
  receiver.git('init','-b','main');
  const sync = () => {
    receiver.git('fetch',sender.clone,'main');
    receiver.git('reset','--hard','FETCH_HEAD');
    assert.equal(receiver.git('rev-parse','HEAD'),sender.git('rev-parse','HEAD'));
    assert.equal(receiver.git('symbolic-ref','--short','HEAD'),'main');
    assert.equal(receiver.git('status','--porcelain'),'');
  };
  const cwd = join(root,'checkout');
  const at = side => { rmSync(cwd,{force:true}); symlinkSync(side.clone,cwd,'junction'); };

  const as = token => (name,input,actor) => boardCall(name,input,{...actor,direct:true,
    env:{ASKERDO_BOARD_URL:board.url,ASKERDO_BOARD_TOKEN:token}});
  const call = as(board.token), there = as(newToken(board.db,'receiver-pc').token);
  const source = 'source-session';
  const ws = await call('createRecord',{kind:'workstream',name:'Test',description:'Local test'});
  const { id:track, key } = await call('newTrack',{workstream:ws.id,name:'Layout',session:source},{session:source});
  const view = () => call('trackView',{track:key,leaseSequence:true});
  const writing = { session:source, pc:'sender-pc', dir:sender.data, cwd, call };
  // After a pickup the first session takes the track back, so one test can hand it over more than once.
  const write = async (expectedDirty,send = call,also = []) => {
    at(sender);
    if ((await view()).holder?.session !== source) await call('resumeTrack',{track:key,session:source,move:'take over'},{session:source});
    return writeTrackHandoff(track,{focus:'Check it.',state:'Ready.',verifyFirst:[...also,{path:cwd,expectedDirty}]},{...writing,call:send});
  };
  const reference = async () => (await call('trackKickoff',{track:key})).handoff.verify[0].editSnapshot;

  // The pickup this PC's server makes for a thread.
  async function pickup(folder = cwd, from = there) {
    at(receiver);
    const target = {board:from,track,session:'t3-recipient',cwd:folder};
    const opened = await openTarget(target);
    await takeTrack({...target,...opened});
    return {...await view(),differs:opened.handoff.differs};
  }
  // Takes the track and gives back the one line about what differs, or ''.
  async function differs(folder, from) {
    const after = await pickup(folder,from);
    assert.deepEqual([after.state,after.holder.session],['active','t3-recipient']);
    return after.differs.replaceAll('\\','/');
  }
  async function refuse(folder, reason) {
    const before = await view();
    await assert.rejects(pickup(folder),{message:reason});
    const after = await view();
    assert.deepEqual([after.state,after.holder,after.leaseSeq],['waiting',null,before.leaseSeq]);
  }
  return { pc, board, track, key, view, root, cwd, sender, receiver, sync, write, reference, pickup, differs, refuse, call, there };
}

const origin = 'https://example.invalid/fixture/layout.git';
const foreign = process.platform === 'win32' ? '/Users/fixture/work/layout' : 'C:/work/layout';
// The sending PC keeps the project where this machine never could.
const sentFrom = (call,edit = {}) => (name,input,...rest) => call(name,name === 'writeHandoff'
  ? {...input,verify:input.verify.map(entry => ({...entry,path:foreign,...edit}))} : input,...rest);

const slashed = path => path.replaceAll('\\','/');
test('a pickup takes the track and says once what differs and where it is', async t => {
  const { cwd, sender, receiver, sync, write, reference, differs } = await twoPcs(t);
  sync();
  await write([]);
  assert.equal(await differs(),'');

  // Edits saved only on the sending PC, then a commit that never left it.
  sender.edit('layout.txt','approved');
  await write(['layout.txt']);
  assert.ok(await reference());
  assert.ok((await differs()).includes('only in '+slashed(cwd)+' on '));
  sender.git('commit','-am','Approve the layout');
  await write([]);
  assert.match(await differs(),new RegExp(sender.git('rev-parse','HEAD').slice(0,12)+'.*push'));

  sync();
  receiver.git('checkout','-b','other');
  receiver.edit('layout.txt','unsaved');
  await write([]);
  const said = await differs();
  assert.match(said,/branch other/);
  assert.match(said,/layout\.txt/);
  receiver.git('checkout','--','layout.txt');
  receiver.git('checkout','main');

  // With no remote nothing shows that the other folder holds the same project.
  await write([]);
  const folder = await differs(receiver.clone);
  assert.ok(folder.includes(slashed(cwd)) && folder.includes(slashed(receiver.clone)) && /not confirm/.test(folder),folder);
});

test('a handoff that names a second worktree, in a folder with old untracked files, is picked up', async t => {
  const { key, pc, sender, receiver, sync, write, differs, call } = await twoPcs(t);
  for (const { git } of [sender,receiver]) git('remote','add','origin',origin);
  sync();
  const second = pc('second');
  sender.git('worktree','add',second.clone,'-b','side');
  receiver.edit('old.log','old');
  await write([],call,[{path:second.clone,expectedDirty:[]}]);
  const { verify } = (await call('trackKickoff',{track:key})).handoff;
  assert.equal(verify.length,2);
  const said = await differs();
  assert.match(said,/old\.log/);
  assert.doesNotMatch(said,/branch|commit /);
  // Uncommitted edits in both folders: one checked is enough, and the other's are told.
  for (const side of [sender,second]) side.edit('layout.txt','changed');
  await write(['layout.txt'],call,[{path:second.clone,expectedDirty:['layout.txt']}]);
  assert.equal((await call('trackKickoff',{track:key})).handoff.verify.filter(v => v.editSnapshot).length,2);
  assert.match(await differs(),/more uncommitted changes/);
});

test('another PC picks up in its own folder, and only a different project stops it', async t => {
  const { board, pc, sender, receiver, sync, write, pickup, differs, refuse, call } = await twoPcs(t);
  const fork = pc('fork');
  fork.git('init','-b','main');
  fork.git('pull',sender.clone,'main');
  fork.git('remote','add','origin','https://example.invalid/other/layout.git');
  for (const { git } of [sender,receiver]) git('remote','add','origin',origin);
  sync();
  const released = await write([],sentFrom(call));
  const here = receiver.clone;
  await refuse(fork.clone,/different project/);

  newToken(board.db,'third-pc');
  const next = name => call('updateHandoff',{id:released.id,ops:[{op:'nextPc',pc:name}]});
  await next('third-pc');
  await refuse(here,/third-pc/);
  await next('');
  assert.equal((await pickup(here)).holder.pc,'receiver-pc');

  // Saved without its remote, the project comes from the sending PC's own map.
  await write([],sentFrom(call,{remote:undefined}));
  await call('pcMap',{map:{'example.invalid/other/layout':foreign}});
  await refuse(here,/different project/);
  await call('pcMap',{map:{'example.invalid/fixture/layout':foreign}});
  assert.equal(await differs(here),'');
});

// Git status is silent or unreadable on the sending PC in each case.
const flag = pc => pc.git('update-index','--assume-unchanged','layout.txt');
const edited = file => pc => pc.edit(file,'approved');
for (const [name,change,declare] of [
  ['ignored by Git',edited('local.txt'),() => 'local.txt'],
  ['hidden from Git status',pc => { flag(pc); pc.edit('layout.txt','approved'); },() => 'layout.txt'],
  ['that deletes a hidden file',pc => { flag(pc); rmSync(join(pc.clone,'layout.txt')); },() => 'layout.txt'],
  ['in a checkout Git cannot read',pc => { pc.edit('layout.txt','approved');
    writeFileSync(join(pc.clone,'.git','index'),'broken'); },() => 'layout.txt'],
]) test('another PC is told of a declared edit ' + name, async t => {
  const { sender, cwd, sync, write, reference, differs } = await twoPcs(t);
  sync();
  change(sender);
  await write([declare(cwd)]);
  assert.ok(await reference());
  assert.match(await differs(),/uncommitted/);
  if (name !== 'ignored by Git') return;
  // The sender can say the file stays behind, which makes the commit the whole handoff.
  await write([]);
  assert.equal(await reference(),undefined);
  assert.equal(await differs(),'');
});

test('declarations with nothing left to carry need no reference', async t => {
  const { sender, cwd, sync, write, reference, pickup } = await twoPcs(t);
  sync();
  flag(sender);
  sender.edit('local.txt','ignored build output');
  await write(['.',cwd,'layout.txt',join(cwd,'layout.txt'),'gone.txt',join(cwd,'gone','away.txt')]);
  assert.equal(await reference(),undefined);
  assert.equal((await pickup()).state,'active');
});

test('flags, links, sparse files and outside paths are read as Git holds them', async t => {
  const { sender, root } = await twoPcs(t);
  const top = sender.git('rev-parse','--show-toplevel');
  const hidden = (...paths) => hiddenEditsAsync(top,paths);
  sender.edit('outside-[a].txt','baseline');
  sender.edit('sparse.txt','baseline');
  sender.git('add','.');
  sender.git('commit','-m','More files');
  sender.git('update-index','--skip-worktree','sparse.txt');
  rmSync(join(sender.clone,'sparse.txt'));
  mkdirSync(join(sender.clone,'empty'));
  assert.deepEqual(await hidden('sparse.txt','outside-[a].txt','empty','.'),[]);
  sender.edit('sparse.txt','approved');
  assert.deepEqual(await hidden('sparse.txt'),['sparse.txt']);

  const outside = join(root,'notes.txt');
  assert.deepEqual(await hidden(outside,'../../notes.txt'),[]);
  writeFileSync(outside,'notes');
  assert.deepEqual(await hidden(outside,'../../notes.txt','layout.txt'),[outside,'../../notes.txt']);

  flag(sender);
  rmSync(join(sender.clone,'layout.txt'));
  if (process.platform === 'win32' || process.platform === 'darwin')
    assert.deepEqual(await hidden('LAYOUT.txt'),['LAYOUT.txt']);
  // Windows needs a privilege for file links.
  if (process.platform === 'win32') return;
  const link = join(sender.clone,'link.txt');
  symlinkSync('sparse.txt',link);
  sender.git('add','link.txt');
  sender.git('commit','-m','Link');
  sender.git('update-index','--assume-unchanged','link.txt');
  assert.deepEqual(await hidden('link.txt'),[]);
  rmSync(link);
  symlinkSync('.gitignore',link);
  assert.deepEqual(await hidden('link.txt'),['link.txt']);
});

test('a kept record on the same PC names the edits a second clone lacks', async t => {
  const { sender, receiver, sync, write, reference, differs, call } = await twoPcs(t);
  sync();
  sender.edit('layout.txt','approved');
  sender.edit('draft.txt','new');
  const released = await write(['layout.txt','draft.txt'],async (name,...args) => {
    const result = await call(name,...args);
    if (name === 'trackHandoffs') delete result.editSnapshots;
    return result;
  });
  assert.equal(await reference(),undefined);
  assert.doesNotMatch(released.gitLine ?? '', /T3.*helper/i);
  // As with a second clone on the writing PC, only the local record names the edit.
  const carried = join(dataDir(),released.kept.slice(sender.data.length+1));
  const made = mkdirSync(join(carried,'..'),{recursive:true});
  if (made) t.after(() => rmSync(made,{recursive:true}));
  writeFileSync(carried,readFileSync(released.kept));
  const said = await differs(receiver.clone);
  assert.ok(said.includes('layout.txt') && said.includes('draft.txt'),said);
});
