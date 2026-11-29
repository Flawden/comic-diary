-- Preserve invitation IDs, immutable bindings and audit while erasing personal email.
ALTER TABLE "beta_registration_invitations" ADD COLUMN "email_redacted_at" timestamp (3) with time zone;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION beta_invitation_write_once_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE redacting boolean;
BEGIN
 redacting := OLD.email_redacted_at IS NULL AND NEW.email_redacted_at IS NOT NULL
   AND NEW.email = 'deleted-invitation-' || OLD.id::text || '@account.invalid'
   AND NEW.email_redacted_at >= OLD.created_at
   AND ((OLD.pending_user_id IS NULL AND NEW.revoked_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM users WHERE id=OLD.pending_user_id AND deleted_at IS NOT NULL AND NOT is_active AND password_hash IS NULL));
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.secret_hash IS DISTINCT FROM OLD.secret_hash
 OR ((NEW.email IS DISTINCT FROM OLD.email OR NEW.email_redacted_at IS DISTINCT FROM OLD.email_redacted_at) AND NOT redacting)
 OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
 OR (OLD.pending_user_id IS NOT NULL AND NEW.pending_user_id IS DISTINCT FROM OLD.pending_user_id)
 OR (OLD.claimed_at IS NOT NULL AND NEW.claimed_at IS DISTINCT FROM OLD.claimed_at)
 OR (OLD.activated_at IS NOT NULL AND NEW.activated_at IS DISTINCT FROM OLD.activated_at)
 OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
  RAISE EXCEPTION 'immutable invitation state' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- Remediate invitations bound to accounts that were already deleted by 0054.
UPDATE beta_registration_invitations i
SET email='deleted-invitation-' || i.id::text || '@account.invalid',
    email_redacted_at=greatest(clock_timestamp(), i.created_at)
FROM users u WHERE i.pending_user_id=u.id AND u.deleted_at IS NOT NULL
  AND NOT u.is_active AND u.password_hash IS NULL AND i.email_redacted_at IS NULL;
