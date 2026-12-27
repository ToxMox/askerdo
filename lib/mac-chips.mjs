// What differs between the two kinds of Mac. The names are the words in the names of the files people take.
export const CHIPS = {
  // The checksums are nodejs.org's own for 26.14.0, the version package.mjs pins.
  intel: { is: 'an Intel chip', arch: 'x64', cpu: 0x1000007, rust: 'x86_64-apple-darwin', node: 'beb83702da2b17cef03a9b714ece776ccdc4cc424c21d6403e4f5d12d9a74ce8' },
  'apple-silicon': { is: 'Apple silicon', arch: 'arm64', cpu: 0x100000c, rust: 'aarch64-apple-darwin', node: '1c65aaa7d4f1a86e3448f09c536ea45f6e23e2ef472390eee080e9a8deb9a1fe' },
};
export const chipOf = (key, value) => Object.keys(CHIPS).find(name => CHIPS[name][key] === value);
export const chipHere = () => chipOf('arch', process.arch);

// For sh: whether the Mac has this chip. Asked of the hardware, since an Intel program on Apple silicon hears Intel.
export const hasChip = chip => '[ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null)" ' + (chip === 'intel' ? '!=' : '=') + ' 1 ]';
export const wrongChip = (what, chip, take = 'file') => {
  const other = Object.keys(CHIPS).find(name => name !== chip);
  return what + (take === 'file' ? ' for a Mac' : '') + ' with ' + CHIPS[chip].is + ', and this Mac has ' + CHIPS[other].is + '. ' + (take === 'file' ? 'Use the file with ' + other + ' in its name.' : 'Make them again with --on ' + other + '.');
};
