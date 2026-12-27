// The panel built for one T3 on the server of a later one, as a PC has it after T3 updated itself:
// node integration/t3/lab/older-panel.mjs <mounted, built checkout of the later T3> <panel build of the earlier T3>
// Headless, on a private server with a scripted provider. No installed session, desktop window or model.
import assert from 'node:assert/strict';
import { cpSync, existsSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withReplay } from '../ui/saved-smoke.mjs';

const own = join(resolve(process.argv[2]), 'apps/web/dist'), aside = own + '.own';
if (!process.argv[3] || existsSync(aside)) throw new Error('Name the earlier build. If dist.own is left from a stopped run, rename it back to dist.');
renameSync(own, aside);
try {
  cpSync(resolve(process.argv[3]), own, { recursive: true });
  await withReplay(async ({ openPage }) => {
    const { page, visit } = await openPage(), errors = [];
    page.on('pageerror', error => errors.push(error.stack ?? error.message));
    await visit();
    const panel = page.getByRole('complementary', { name: 'AskerDo' }), tab = name => panel.getByRole('tab', { name: new RegExp('^' + name) });
    await page.getByRole('button', { name: 'AskerDo workspace and activity' }).click();
    for (const name of ['Questions', 'Tracks', 'Activity', 'Now']) {
      await tab(name).click();
      await panel.getByRole('tab', { name: new RegExp('^' + name), selected: true }).waitFor();
    }
    await page.locator('[data-chat-composer-main-surface] [contenteditable="true"]').first().fill('Go on');
    await page.keyboard.press('Enter');
    const answer = page.getByText('First synthetic receipt').first();
    await answer.waitFor({ timeout: 60000 });
    await page.reload();
    await answer.waitFor({ timeout: 60000 });
    assert.deepEqual(errors, []);
    console.log('The earlier panel opened a saved chat on the later server, sent a message, received its answer and kept both through a reload');
  }, ({ prompt, answer, finish }) => ({ observer: '', frames: [prompt, answer('Ready'), finish, prompt, answer('First synthetic receipt'), finish] }));
} finally {
  rmSync(own, { recursive: true, force: true, maxRetries: 3 });
  renameSync(aside, own);
}
