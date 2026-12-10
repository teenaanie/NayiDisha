-- The emailed summary of a finished report is sent once per conversation: this marks that it was.
ALTER TABLE rp.conv_session ADD COLUMN summary_emailed_at TIMESTAMPTZ;
