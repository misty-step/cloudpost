-- A newly stored message is ready for delivery, even if the Worker stops
-- before it can schedule the immediate send. Don't reopen old conversations.
ALTER TABLE feedback ADD COLUMN notify_after INTEGER DEFAULT 0;
ALTER TABLE feedback ADD COLUMN notified_at TEXT;
UPDATE feedback SET notify_after = NULL WHERE resolved_at IS NOT NULL;
CREATE INDEX feedback_due ON feedback (notify_after) WHERE notify_after IS NOT NULL;
