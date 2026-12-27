const tail = ' Leave files usable and start nothing new. If the job is complete, report it normally. '
  + 'Otherwise record results, running work, open points and the exact next step in your assigned '
  + '-state.md note. End with CONTINUE: <absolute path to that note> on its own line.';
export const REMINDERS = Object.freeze({
  soft: 'Finish the current step.' + tail,
  hard: 'Finish only the edit in hand.' + tail,
});
