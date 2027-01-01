// The files the AskerDo connector carries: what native-board.mjs loads, and nothing else.
const files = (folder, type, names) => names.split(' ').map(name => folder + '/' + name + '.' + type);
export const nativeBoardFiles = Object.freeze([
  ...files('integration/t3', 'mjs', 'agent-context board-session companion-replies companion contract delegate-reminders desktop drift ended-view ' +
    'gemini-resets host identity invocation-notice linked-return linked-sends local-reminders native-board owner-depth ' +
    'owner-events owner-rules owner-work paired-guard paired-workers panel private-publications ' +
    'project-connection project-news project-view questions reminder-reading reminder-text serve system-words thread-extras thread-waits ' +
    'typed-answers worker-notices worker-waits workers'),
  ...files('integration/t3/rpc', 'mjs', 'reader'),
  ...files('integration/t3/ui', 'ts', 'linkedCommits linkedDispatch requestText transcript'),
  ...files('lib', 'mjs', 'answer-token board-call board-setting handoff-payload launcher left-undone local-inbox mod-core node-helpers ' +
    'proc-match project-id question-target record-ids repo-name sender-words store-io t3-machines t3-owner-move t3-owner ' +
    't3-posts'),
  ...files('lib', 'js', 'builder'),
  ...files('server', 'mjs', 'ask-shape ask-text handoff-text paths placement-work records rules-block session-name track-action'),
  ...files('server/verbs', 'mjs', 'bypass-rows labels profile-rules'),
  ...files('server/web', 'mjs', 'draw feed graph picture-draw picture-model'),
].sort());
