import test from 'node:test';
import assert from 'node:assert/strict';
import { checkHandoffDrafts } from '../integration/t3/ui/handoffDrafts.ts';

const thread = { environmentId: 'env', threadId: 'thread:1' };
const key = ref => ref.environmentId + ':' + ref.threadId;
const empty = () => ({ draftsByThreadKey: {}, draftThreadsByThreadKey: {}, backgroundSubmissionThreadKeys: {} });
const draft = fields => ({ prompt: '', images: [], files: [], nonPersistedImageIds: [], persistedAttachments: [],
  terminalContexts: [], previewAnnotations: [], reviewComments: [], threadContexts: [], environmentContexts: [],
  replyTo: null, modelSelectionByProvider: {}, activeProvider: null, runtimeMode: null, interactionMode: null, ...fields });

// The parts of T3's store the check uses. saved is what any window last wrote to this device.
function store(state, { hydrated = true, saved = null } = {}) {
  const listeners = [];
  return { getState: () => state, subscribe: listener => listeners.push(listener),
    set(next) { const previous = state; state = { ...state, ...next }; for (const tell of listeners) tell(state, previous); },
    persist: { hasHydrated: () => hydrated, getOptions: () => ({ name: 'drafts', storage: { getItem: () => saved } }) } };
}

function t3({ state = empty(), hydrated = true, pending = [], sending, saved } = {}) {
  const drafts = store(state, { hydrated, saved });
  const check = () => checkHandoffDrafts(thread, {
    drafts,
    threadKey: key,
    pending: k => pending.includes(k),
    sending: k => k === sending,
  });
  return { check, drafts };
}
const verdict = c => c.kind === 'unsent' ? [...c.reasons].sort() : c.kind;

test('any unsent work on the paired thread blocks it, and only its own entries count', () => {
  const own = key(thread);
  const cases = [
    [{ [own]: draft({ prompt: ' ' }) }, {}, ['text']],
    [{ [own]: draft({ files: [{}] }) }, {}, ['attachments']],
    [{ [own]: draft({ replyTo: {} }) }, {}, ['context']],
    [{ [own]: draft({ modelSelectionByProvider: { codex: {} } }) }, {}, ['settings']],
    [{ 'draft-9': draft({ images: [{}] }) }, { 'draft-9': thread }, ['attachments']],
    [{ ['queued-edit:' + own + ':run%3A1']: draft({ prompt: 'x' }) }, {}, ['queued-edit']],
    // Another thread, one whose key extends this one, and a session for another environment.
    [{ 'env:thread:2': draft({ prompt: 'x' }), ['queued-edit:' + own + ':x:run']: draft({ prompt: 'x' }),
       'draft-8': draft({ prompt: 'x' }) }, { 'draft-8': { environmentId: 'other', threadId: thread.threadId } }, 'clean'],
  ];
  for (const [drafts, sessions, expected] of cases)
    assert.deepEqual(verdict(t3({ state: { ...empty(), draftsByThreadKey: drafts, draftThreadsByThreadKey: sessions } }).check()), expected);
  // A local draft saved as a thread mid-upload loses its session. Only the redirect still names the thread.
  for (const [to, expected] of [[thread, ['sending']], [{ ...thread, threadId: 'thread:2' }, 'clean']])
    assert.deepEqual(verdict(t3({ state: { ...empty(), sendingDraftsByThreadKey: { 'draft-9': draft({ files: [{}] }) },
      promotedDraftRedirects: { 'draft-9': to } } }).check()), expected);
  assert.deepEqual(verdict(t3({ state: { ...empty(), backgroundSubmissionThreadKeys: { [own]: true } } }).check()), ['sending']);
  // Nightly 6574 clears the draft at send and holds the message apart while its files upload.
  for (const [uploading, expected] of [[own, ['sending']], ['queued-edit:' + own + ':run%3A1', ['sending']], ['env:thread:2', 'clean']])
    assert.deepEqual(verdict(t3({ state: { ...empty(), sendingDraftsByThreadKey: { [uploading]: draft({ files: [{}] }) } } }).check()), expected);
  // Another window's drafts reach this device's storage but never this window's memory.
  const saved = (drafts, sessions = {}) => ({ state: { draftsByThreadKey: drafts, draftThreadsByThreadKey: sessions }, version: 9 });
  for (const [stored, expected] of [
    [saved({ [own]: { prompt: 'x', attachments: [] } }), ['text']],
    [saved({ 'draft-9': { prompt: '', attachments: [{}] } }, { 'draft-9': thread }), ['attachments']],
    [saved({ ['queued-edit:' + own + ':run%3A1']: { prompt: 'x', attachments: [] } }), ['queued-edit']],
    [saved({ 'env:thread:2': { prompt: 'x', attachments: [] } }), 'clean'],
    [{ state: {} }, 'unknown'],
  ]) assert.deepEqual(verdict(t3({ saved: stored }).check()), expected);
  // T3 holds a message only until its upload ends, then may still put it back.
  for (const [held, expected] of [[own, ['sending']], ['queued-edit:' + own + ':run%3A1', ['sending']],
    ['queued-edit:' + own + ':x:run', 'clean'], ['env:thread:2', 'clean']]) {
    const { check, drafts } = t3();
    assert.equal(check().kind, 'clean');
    drafts.set({ sendingDraftsByThreadKey: { [held]: draft({ prompt: 'x' }) } });
    drafts.set({ sendingDraftsByThreadKey: {} });
    assert.deepEqual(verdict(check()), expected);
  }
  // Input T3 holds outside the draft, for the thread itself or a local draft that names it.
  for (const [held, expected] of [[own, ['pending']], ['draft-9', ['pending']], ['env:thread:2', 'clean']])
    assert.deepEqual(verdict(t3({ pending: [held], state: { ...empty(), draftThreadsByThreadKey: { 'draft-9': thread } } }).check()), expected);
  assert.deepEqual(verdict(t3({ hydrated: false, state: { ...empty(), draftsByThreadKey: { [own]: draft({ prompt: 'x' }) } } }).check()), ['text']);
});

test('a never-opened thread is clean only once drafts have loaded', () => {
  assert.equal(t3().check().kind, 'clean');
  assert.equal(t3({ hydrated: false }).check().kind, 'unknown');
  assert.equal(t3({ state: { ...empty(), draftsByThreadKey: { [key(thread)]: 'garbled' } } }).check().kind, 'unknown');
  const broken = checkHandoffDrafts(thread, { drafts: { ...store(empty()), getState: () => { throw new Error('gone'); } },
    sending: () => false, pending: () => false, threadKey: key });
  assert.equal(broken.kind, 'unknown');
  assert.equal(checkHandoffDrafts(thread, { drafts: store(empty()),
    sending: () => false, pending: () => { throw new Error('gone'); }, threadKey: key }).kind, 'unknown');
});

test('the check reads this thread alone and reports no draft text', () => {
  assert.deepEqual(verdict(t3({ sending: key(thread) }).check()), ['sending']);
  assert.equal(verdict(t3({ sending: 'another-thread' }).check()), 'clean');
  const secret = 'do not leak';
  const result = t3({ state: { ...empty(), draftsByThreadKey: { [key(thread)]: draft({ prompt: secret }) } } }).check();
  assert.ok(!JSON.stringify(result).includes(secret));
});
