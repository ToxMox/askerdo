-- The board's own notifications. None of these is a record, so a write here makes no activity
-- row. No table holds a key: those are sealed in a file of their own, which no backup copies.
CREATE TABLE notify_settings (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  version INTEGER NOT NULL,
  settings TEXT NOT NULL CHECK (json_valid(settings))
);

-- Alerts waiting for their minutes; `seed` names what happened, and the words are read again when due.
CREATE TABLE notify_due (
  id INTEGER PRIMARY KEY,
  place TEXT NOT NULL,
  subject TEXT NOT NULL,
  session TEXT,
  line INTEGER NOT NULL,
  seed TEXT NOT NULL CHECK (json_valid(seed)),
  due INTEGER NOT NULL
);
CREATE INDEX notify_due_due ON notify_due (due);

-- One row an alert: what came of it at each place, and what taking it back needs.
CREATE TABLE notify_sent (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  event TEXT NOT NULL,
  subject TEXT NOT NULL,
  session TEXT,
  title TEXT NOT NULL,
  outs TEXT NOT NULL CHECK (json_valid(outs))
);
CREATE INDEX notify_sent_subject ON notify_sent (subject);

-- A thread's or a session's name as the PC that runs it last told it.
CREATE TABLE thread_names (
  session TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pc TEXT,
  at TEXT NOT NULL
) WITHOUT ROWID;
