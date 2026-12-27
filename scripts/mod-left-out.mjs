#!/usr/bin/env node
/* Prints { "out": true } when this Claude chat runs in T3 in a project the user left out.
 *
 *   node scripts/mod-left-out.mjs <folder> */
import { outOfT3 } from '../lib/t3-project.mjs';

process.stdout.write(JSON.stringify({ out: outOfT3(process.argv[2]) }) + '\n');
