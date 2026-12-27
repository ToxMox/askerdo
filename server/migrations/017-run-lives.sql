-- Where a run's agent lives: a Claude session's process, or a T3 thread of its own. A session that
-- starts again ends only the runs that died with the old one. A run opened before this has none.
ALTER TABLE runs ADD COLUMN lives TEXT;
