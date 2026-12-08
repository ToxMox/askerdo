#!/usr/bin/env node
/* Prints the app's interface font for the mod, keeping it in the data dir as this PC's last known one.
 *
 *   node scripts/app-font.mjs
 *
 * JSON: { "font": "atkinson", "read": true }, or { "font": <last known or null>, "read": false, "why": "...",
 * "tell": true on the first failure since a read worked }. */
import { runAsScript } from '../lib/mod-scripts.mjs';

await runAsScript('app-font');
