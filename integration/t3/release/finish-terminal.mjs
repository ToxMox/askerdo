// The files the AskerDo connector carries to run the finish check.
export const nativeFinishFiles = Object.freeze([
  'host.mjs', 'provider/review.mjs', 'provider/review-host.mjs', 'provider/review-client.mjs', 'provider/review-channel.mjs',
  'provider/review-reason.mjs', 'release/scratch.mjs', 'release/review.mjs', 'rpc/reader.mjs', 'worker-waits.mjs', 'ui/view.ts',
  'ui/reviewSelection.ts', 'ui/requestText.ts', 'ui/linkedDispatch.ts', 'ui/system.ts', 'system-words.mjs',
].sort().map(file => 'integration/t3/' + file));
