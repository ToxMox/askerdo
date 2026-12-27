/* How a chat another PC's chat dispatched here is known. Pure, so the plugin reads it too. */

/* The head of a dispatch to a computer with AskerDo. */
export const LINKED_HEAD = 'AskerDo linked assignment.';
const LAUNCHED = /^mcp:launch:[a-zA-Z0-9_.:%-]+$/;
/* T3 gives a chat that another chat started this id. */
const launchedChat = (thread) => LAUNCHED.test(String(thread || ''));
/* The user may paste the head into a chat of their own, so the id has to agree. */
export const linkedChat = (thread, prompt) => launchedChat(thread) && String(prompt || '').split(/\r?\n/).some((l) => l.startsWith(LINKED_HEAD));
