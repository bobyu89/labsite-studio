-- An imported tree or a previous destination cannot certify the current backup.
-- Keep backup_commit as the last known baseline for detecting changes on the legacy source.
ALTER TABLE sites ADD COLUMN backup_destination TEXT;
ALTER TABLE sites ADD COLUMN backup_head TEXT;
UPDATE sites SET backup_status='pending' WHERE backup_status='ok';
