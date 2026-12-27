/* What AskerDo calls a computer, its keys and its commands, for the system a text is about. Pure: the panel ships a copy.
   `pc` is the computer itself, `other` one nobody named the system of. Anything but a Mac reads as Windows. */
const windows = Object.freeze({ pc: 'PC', other: 'PC', key: 'Ctrl', erase: 'Backspace', shell: 'PowerShell', command: 'askerdo-t3.cmd',
  run: '& "$env:LOCALAPPDATA\\AskerDo-T3\\askerdo-t3.cmd"', icon: 'AskerDo tray icon' });
const mac = Object.freeze({ pc: 'Mac', other: 'computer', key: 'Command', erase: 'Delete', shell: 'Terminal', command: 'askerdo-t3',
  run: '~/.askerdo/AskerDo-T3/askerdo-t3', icon: 'AskerDo icon in its tray or menu bar' });

/* `platform` as Node, a browser or T3 names it: darwin, MacIntel, win32, Win32, windows. */
export const isMac = (platform) => /^(?:mac|darwin)/i.test(String(platform ?? ''));
export const wordsFor = (platform) => (isMac(platform) ? mac : windows);
/* The computer whose system T3 may have named, in a text read on this one. */
export const computerOf = (os, here) => (isMac(os) ? mac.pc : os === 'windows' ? windows.pc : here.other);
