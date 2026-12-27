// The words for the computer this window runs on. A thread can run on another, and a command can be meant for a third.
import { computerOf, isMac, wordsFor } from "../system-words.mjs";

export { isMac };
export const onMac = isMac(navigator.platform);
export const sys = wordsFor(navigator.platform);
// What to call the computer a thread runs on, by the system its T3 reports.
export const computerWith = (os: string | undefined) => computerOf(os, sys);
