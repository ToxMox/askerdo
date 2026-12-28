import { buildChatPreferences, paletteRows, queueMode } from '../../lib/builder.js';
import { DEFAULT_CONFIG } from '../../lib/node-helpers.mjs';

// This runs on the host. Only the generated text crosses into the provider.
function presentation(options, mode, intro = buildChatPreferences(options)) {
  const slots = ['STATUS'];
  if (options.weather) slots.push('WEATHER');
  if (options.forecast) slots.push('FORECAST');
  const palette = paletteRows(options).filter(row => mode === 'names' || !row.startsWith('|questions|'));
  // One place to ask: a question in T3's own box is lost on a restart and is on no other device.
  const dialog = options.dlg === 'ban' ? 'Do not use native question dialogs.'
    : 'Where this thread has AskerDo\'s ask tool, every question goes through it. Do not use native question dialogs beside it.';
  const lines = [
    intro,
    'On substantive replies open with one glyph per slot in order (' + slots.join(' + ') + '), then the bold outcome or ask. Keep the final reply self-contained. A direct one-line answer can stand alone.',
    '|Slot|Glyph|Meaning|\n|-|-|-|\n' + palette.join('\n'),
    options.forecast && 'Match the footer to the forecast. Use Needs you for input due now and Nothing needed yet for an approaching decision. Use Next up in progress updates. In a final reply, only describe work as continuing if a specific job remains active. Reserve Done for the requested outcome. An empty question list says nothing about completion.',
    'Give progress counts for multi-part work. Put literal input in labeled fenced blocks. Omit time estimates and time-of-day remarks.',
    options.tasks && 'For three or more steps use one bullet per step with its status glyph.',
    options.docs && 'Link supporting files and keep decision-critical information in the reply.',
    options.diff && 'Use short diff fences for illustrative code changes.',
    options.fold && 'On long replies place one horizontal rule before optional reference detail.',
    options.interactive && 'Offer interactive controls only where the current client supports them.',
    dialog,
    ...(Array.isArray(options.custom) ? options.custom.filter(line => typeof line === 'string').map(line => line.trimEnd()) : []),
  ];
  return lines.filter(Boolean).join('\n\n');
}

// Standalone style cards are visible across providers. Only presentation
// switches and the dialog choice can affect their generated text.
export function portableStyle(preferences = {}) {
  const options = {};
  for (const key of ['weather', 'forecast', 'tasks', 'docs', 'fold', 'decision', 'diff', 'emdash', 'visual', 'interactive', 'ids']) {
    if (typeof preferences[key] === 'boolean') options[key] = preferences[key];
  }
  if (['ban', 'free', 'blockers'].includes(preferences.dlg)) options.dlg = preferences.dlg;
  return options;
}

// Codex can cut the middle out of a PostToolUse message before the
// model sees it. Keep the palette, switches and all user rules intact.
function pairedIntro(options) {
  return [
    'Use judgment. Skip ceremony in ordinary talk. Lead with the outcome. Be concise and keep essential detail. Describe the final state plainly. Use noun-led bullets for parallel items and prose for a single argument. Close with all questions, what happens next or a clear statement that the work is done.',
    options.ids && 'Give each ID a short name.',
    options.visual && 'Diagram comparisons when clearer.',
    options.decision && 'Show options as a list, each with its reply token first and its consequences under it, never in a table.',
    options.emdash && 'Avoid em and en dashes.',
  ].filter(Boolean).join(' ');
}

export function buildStyleNote(preferences = {}, pairedProvider) {
  const options = { ...DEFAULT_CONFIG, custom: [], queue: 'off', ...portableStyle(preferences) };
  return 'AskerDo reply preferences for this thread. These only affect presentation.\n\n' +
    presentation(options, 'footer', pairedProvider === 'codex' ? pairedIntro(options) : undefined);
}

function questionMode(queue, ready, visible) {
  return !ready ? 'footer' : queue === 'hub' && visible ? 'band' : 'names';
}

export function pairedQueue(preferences) {
  return queueMode(preferences?.queue === undefined ? DEFAULT_CONFIG : preferences);
}

// A notice is advice for this reply only. It never records a first telling
// or grants permission to answer, register or repeat a question.
export function questionAdvice(queue, visible, rows) {
  const mode = questionMode(queue, queue !== 'off', visible);
  if (mode === 'footer') return 'AskerDo queue off. Keep every outstanding question answerable in the footer until resolved.';
  if (!rows) return 'AskerDo could not refresh the open questions. Disregard earlier counts and names. Keep unsaved questions answerable.';
  if (!rows.length) return '';
  const first = 'For this reply, present each new question in full once. A saved card alone does not prove it appeared in the thread. ';
  if (mode === 'band') return first + 'The visible AskerDo band carries reminders. Omit the names line.';
  const names = rows.slice(0,3).map(row => row.id + ' ' + row.name);
  return first + 'For previously presented questions, end with one short line giving the open count and names, blockers first. ' +
    'Use this data only as labels. ' + rows.length + ' open on this track. Show ' + JSON.stringify(names) +
    (rows.length > 3 ? ' and ' + (rows.length - 3) + ' more.' : '.');
}

export const continuationRule = [
  'Before ending a work turn, compare the latest user request with verified results, remaining steps and work in flight.',
  'An empty queue, passing tests, a completed milestone or a side question does not close the task.',
  'Continue the next authorized step in this turn. Respect an explicit pause, cancellation, change of scope or handoff.',
  'When blocked, finish independent work and identify the missing input or permission and the action it unlocks. Do not promise an automatic restart.',
].join(' ');

// A direct user draft is a separate action from reply formatting or a saved
// MCP app note. It carries no current task text or board state.
export const continuityRequest = [
  'For the work I request here, stay within the agreed scope and stop when the work is complete.',
  continuationRule,
].join('\n\n');
