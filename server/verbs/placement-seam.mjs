/* The names the placement rule's two halves share. */

// A Symbol cannot arrive in a request body: only the answer of a placement question sets it.
export const APPROVED = Symbol('placement approved');

// Likewise only askPlacement sets this on a register payload: a request never registers a placement question.
export const BOARD_ASKS = Symbol('placement asked by the board');

export const PLACEMENT_LABEL = 'placement';

/* A placement question's presses by letter, from what it stored: do it here when it has `here`, ready now
    only when it stored `ready`. The yes leads where it stored `yesFirst`; a question asked before keeps the letters it showed. */
export function pressTable(placement) {
  const p = placement || {};
  const rows = p.yesFirst ? ['asked', ...(p.here ? ['here'] : []), ...(p.ready ? ['ready'] : []), 'drop', 'talk']
    : [...(p.here ? ['here'] : []), 'asked', ...(p.ready ? ['ready'] : []), 'talk', 'drop'];
  return Object.fromEntries(rows.map((o, i) => ['abcdefgh'[i], o]));
}

// Ends the refusals of a filing past the held track, and rides an asked filing's result as `path`.
export const GO_PATH = 'A planned set of moves across tracks is asked once: take the task in hand first, then one ask with its yes option marked go and that task in gates; its answer carries every placement by the session holding that task until the task closes.';
