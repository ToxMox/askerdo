/* Refuses a T3 package that is not signed for a release: the installer itself
 * and the connector's two programs inside it, each Valid and from AskerDo's
 * publisher. On a Mac it reads the .zip for one: the app, the menu bar program and
 * the connector signed by one Developer ID, and Apple's ticket on the app. It
 * installs nothing.
 *
 * Usage: node scripts/check-t3-signed.mjs <AskerDo-for-T3-....exe or ...-mac-<chip>.zip>
 */
import { resolve } from 'node:path';
import { packageFaults } from '../integration/t3/install/release.mjs';
import { macFaults } from '../integration/t3/install/release-mac.mjs';

const file = process.argv[2];
let wrong;
if (!['win32', 'darwin'].includes(process.platform)) wrong = ['A signature is read on Windows or on a Mac.'];
else if (!file) wrong = ['Name the package file to check.'];
else try { wrong = (process.platform === 'darwin' ? macFaults : packageFaults)(resolve(file)); } catch (e) { wrong = [e.message]; }
for (const why of wrong) console.error('check-t3-signed: ' + why);
if (wrong.length) process.exitCode = 1;
else console.log('check-t3-signed: the package and both connector programs are signed (Valid)' + (process.platform === 'darwin' ? ', and Apple accepted it' : ''));
