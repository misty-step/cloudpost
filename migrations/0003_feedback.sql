-- Reader messages stay outside the public evidence tables.
CREATE TABLE feedback (
  id TEXT PRIMARY KEY NOT NULL,
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  category TEXT NOT NULL CHECK (category IN ('idea','correction','help')),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 4000),
  email TEXT,
  page TEXT,
  resolved_at TEXT
);
CREATE INDEX feedback_inbox ON feedback (resolved_at, received_at);
