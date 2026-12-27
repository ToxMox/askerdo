// A synthetic publisher for the abrupt-exit test. It writes only made-up text
// into the folder it runs in and never touches a real credential or service.
import { join } from 'node:path';
import { createPrivatePublications } from '../../integration/t3/private-publications.mjs';

// Node discovers every module under test/. Only the explicit IPC fixture may arm.
if (import.meta.main && process.argv.length > 2) {
  if (!process.send || process.platform !== 'win32' || process.argv.length !== 3 ||
      process.argv[2] !== '--private-publisher') throw new Error('Private test only');
  const publications = createPrivatePublications();
  const file = join(process.cwd(), 'Desktop', 'summary');
  publications.replace(file, 'synthetic 0');
  // Let the parent read the initial file before starting to rotate its name.
  // This handshake makes that check independent of Windows rename timing.
  let n = 0;
  const spin = () => {
    for (let i = 0; i < 50; i++) publications.replace(file, 'synthetic ' + ++n);
    setImmediate(spin);
  };
  process.once('message', start => {
    if (start !== 'rotate') throw new Error('Expected explicit rotation');
    publications.replace(file, 'synthetic ' + ++n);
    process.send('rotating');
    spin();
  });
  process.send('armed');
}
