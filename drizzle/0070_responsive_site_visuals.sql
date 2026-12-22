CREATE TABLE site_visuals (
 key text PRIMARY KEY CHECK(key IN ('site','catalog','morning','day','evening','night')),
 desktop text, mobile text, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE comic_mobile_art (
 comic_id integer PRIMARY KEY REFERENCES comics(id) ON DELETE CASCADE,
 cover_mobile text, banner_mobile text, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now()
);

--> statement-breakpoint
ALTER TYPE administrative_audit_action ADD VALUE IF NOT EXISTS 'SITE_APPEARANCE_UPDATE';
--> statement-breakpoint
ALTER TYPE administrative_audit_target ADD VALUE IF NOT EXISTS 'SITE_APPEARANCE';
