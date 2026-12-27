import assert from 'node:assert/strict';
import test from 'node:test';
import { deploymentRoot } from '../integration/t3/ui/finishSetup.ts';

const configPath = 'C:\\Users\\Example User\\.t3\\userdata\\keybindings.json';
const root = 'C:\\Users\\Example User\\AppData\\Local\\AskerDo-T3-Development';

test('only the default Windows deployment can supply the terminal path', () => {
  assert.equal(deploymentRoot(configPath), root);
  for (const path of [null, {}, '', 'D:\\Workspace\\keybindings.json', '\\\\server\\' + configPath.slice(3),
    configPath + '\n', configPath + '.exe', ...['Public','Default','All Users','..','app:alt','one\\two','user.','abc ']
      .map(name => configPath.replace('Example User',name))]) assert.equal(deploymentRoot(path), undefined);
});
