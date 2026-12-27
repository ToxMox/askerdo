import { parseArgs } from 'node:util';
import { loadConfig } from '../../lib/node-helpers.mjs';
import { buildStyleNote } from './contract.mjs';
import { createStyleMcp } from './app/style.mjs';
import { withContinuity } from './app/continuity.mjs';
import { withBoardTools } from './board-tools.mjs';
import { withCheckpoints } from './chat-checkpoint.mjs';
import { withConnect } from './connect-tool.mjs';
import { currentPreferences, projectReader, unavailable, withProject } from './project-tool.mjs';
import { serveStdio } from './stdio.mjs';

const { values } = parseArgs({ options: {
  continuity: { type: 'boolean' },
  checkpoints: { type: 'boolean' },
  connect: { type: 'string' },
  project: { type: 'string' },
  board: { type: 'string' },
  'local-preferences': { type: 'boolean' }, print: { type: 'boolean' },
} });
const preferences = values['local-preferences'] ? loadConfig() ?? {} : {};
if (values.print) process.stdout.write(buildStyleNote(preferences) + '\n');
else {
  const project = values.project && projectReader(values.project);
  const style = project ? createStyleMcp(() => currentPreferences(project), unavailable) : createStyleMcp(preferences);
  const receive = values.continuity ? withContinuity(style) : style;
  const board = values.board ? withBoardTools(receive, { route: values.board }) : receive;
  const checked = values.checkpoints ? withCheckpoints(board) : board;
  const connected = values.connect ? withConnect(checked, { route: values.connect }) : checked;
  await serveStdio(project ? withProject(connected, project) : connected, process.stdin, process.stdout);
}
