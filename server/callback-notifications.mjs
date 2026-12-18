// SQLite remains a local intake/import path only. Its rows have no durable
// approval binding. Never claim or transmit them, even with provider secrets.
export function createCallbackNotifications(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS callback_notifications (
      request_id TEXT NOT NULL REFERENCES requests(id),
      channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0,
      accepted_at INTEGER,
      PRIMARY KEY (request_id, channel)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS enqueue_callback_notifications
    AFTER INSERT ON requests WHEN NEW.kind = 'callback'
    BEGIN
      INSERT INTO callback_notifications (request_id, channel)
      VALUES (NEW.id, 'email'), (NEW.id, 'sms');
    END;
  `)

  return { start() {}, async processPending() {} }
}
