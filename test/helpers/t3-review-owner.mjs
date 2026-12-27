// A synthetic grant shared by the regular fixture and the abrupt-exit test.
// This helper never opens a provider, real credential, persistent store or hook.
import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { armRequestReview } from '../../integration/t3/provider/review.mjs';
import { openReviewChannel } from '../../integration/t3/provider/review-channel.mjs';
import { syntheticObservation } from '../../integration/t3/lab/desktop.mjs';
import { addTurn } from './t3-turn.mjs';

export async function syntheticOwner(folder, cwd, wait, deadline = 20000) {
  const { privateKey: key } = generateKeyPairSync('ed25519');
  const db = new DatabaseSync(':memory:');
  const controller = new AbortController();
  const scope = { environmentId: 'lab', projectId: 'project', threadId: 'root', cwd, instance: 'codex',
    providerThreadId: 'leg', runId: 'run', userMessageId: 'message' };
  const nativeId = 'private-native-id';
  const snapshot = addTurn({ ...syntheticObservation({ ...scope, nativeId, provider: 'codex' }),
    reviewEnvironmentId: scope.environmentId, workMessageId: 'message', subagents: [] });
  const intent = { fresh: true, authorized: true, intent: 'continue', interrupted: false,
    handoff: false, waitingForUser: false };
  let reads = 0;
  const grant = await armRequestReview({ db, scope, signal: controller.signal, until: Date.now() + deadline,
    inspect: () => intent, async read() {
      if (++reads > 1 && wait) await wait();
      return snapshot;
    } });
  const channel = openReviewChannel({ folder, key, grant });
  return { db, key, grant, controller, intent, snapshot, channel, nativeId };
}

// Node discovers every module under test/. Only the explicit IPC fixture may arm.
if (import.meta.main && process.argv.length > 2) {
  if (!process.send || process.platform !== 'win32' || process.argv.length !== 3 ||
      process.argv[2] !== '--synthetic-owner') throw new Error('Private test only');
  const { channel } = await syntheticOwner(join(process.cwd(), 'Review client'), join(process.cwd(), 'Private project'));
  process.send('armed');
  await channel.done;
}
