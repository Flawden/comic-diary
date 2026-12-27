import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  bigint,
  bigserial,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// Runtime access policy: a singleton, never an AUTH gate or a cosmetic award.
export const siteAccessPolicy = pgTable('site_access_policy', {
  id: integer('id').primaryKey(),
  publicRegistration: boolean('public_registration').notNull().default(false),
  betaOnly: boolean('beta_only').notNull().default(false),
  revision: integer('revision').notNull().default(1),
  updatedAt: timestamp('updated_at', {withTimezone:true}).notNull().defaultNow(),
},t=>[check('site_access_policy_singleton',sql`${t.id}=1`),check('site_access_policy_revision',sql`${t.revision}>0`)]);
export const siteAccessEvents = pgTable('site_access_events', {
  id: serial('id').primaryKey(),
  actorUserId: integer('actor_user_id').notNull().references(()=>users.id),
  publicRegistration: boolean('public_registration').notNull(),
  betaOnly: boolean('beta_only').notNull(),
  revision: integer('revision').notNull(),
  createdAt: timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
});

// Invitations confer registration eligibility, never a role or an existing-account credential.
export const userAppearance = pgTable('user_appearance', {
  userId: integer('user_id').primaryKey().references(() => users.id, {onDelete:'cascade'}),
  avatarFilename: varchar('avatar_filename', {length:64}),
  selectedFrame: varchar('selected_frame', {length:40}),
  cosmeticFrameId: integer('cosmetic_frame_id').references(():AnyPgColumn=>cosmeticFrames.id),
  betaParticipant: boolean('beta_participant').notNull().default(false),
  betaFrameGranted: boolean('beta_frame_granted').notNull().default(false),
  revision: integer('revision').notNull().default(1),
  updatedAt: timestamp('updated_at', {withTimezone:true}).notNull().defaultNow(),
}, t => [
  uniqueIndex('appearance_avatar_unique').on(t.avatarFilename),
  check('appearance_revision_positive',sql`${t.revision}>0`),
  check('appearance_avatar_filename',sql`${t.avatarFilename} IS NULL OR ${t.avatarFilename} ~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\\.webp$'`),
  check('appearance_beta_grant',sql`NOT ${t.betaFrameGranted} OR ${t.betaParticipant}`),
  check('appearance_frame_grant',sql`${t.selectedFrame} IS NULL OR (${t.selectedFrame}='beta_dragon_2026' AND ${t.betaFrameGranted})`),
]);
export const appearanceEvents = pgTable('user_appearance_events', {
  id: serial('id').primaryKey(),
  actorUserId: integer('actor_user_id').references(() => users.id, {onDelete:'set null'}),
  targetUserId: integer('target_user_id').references(() => users.id, {onDelete:'set null'}),
  betaParticipant: boolean('beta_participant').notNull(),
  betaFrameGranted: boolean('beta_frame_granted').notNull(),
  createdAt: timestamp('created_at', {withTimezone:true}).notNull().defaultNow(),
},t=>[index('appearance_events_target_idx').on(t.targetUserId,t.createdAt)]);

export const betaInvitations = pgTable("beta_registration_invitations", {
  id: serial("id").primaryKey(),
  grantsBeta: boolean("grants_beta").notNull().default(false),
  secretHash: varchar("secret_hash", {length:64}).notNull(),
  email: varchar("email", {length:320}).notNull(),
  emailRedactedAt: timestamp("email_redacted_at",{withTimezone:true,precision:3}),
  createdByUserId: integer("created_by_user_id").notNull().references(()=>users.id),
  createdAt: timestamp("created_at",{withTimezone:true,precision:3}).notNull().defaultNow(),
  expiresAt: timestamp("expires_at",{withTimezone:true,precision:3}).notNull(),
  revokedAt: timestamp("revoked_at",{withTimezone:true,precision:3}),
  pendingUserId: integer("pending_user_id").references(()=>users.id),
  claimedAt: timestamp("claimed_at",{withTimezone:true,precision:3}),
  activatedAt: timestamp("activated_at",{withTimezone:true,precision:3}),
},t=>[
  unique("beta_invitations_secret_hash_unique").on(t.secretHash),
  unique("beta_invitations_id_user_unique").on(t.id,t.pendingUserId),
  index("beta_invitations_email_idx").on(t.email),
  index("beta_invitations_pending_user_idx").on(t.pendingUserId),
  check("beta_invitations_hash_check",sql`${t.secretHash} ~ '^[a-f0-9]{64}$'`),
  check("beta_invitations_expiry_check",sql`${t.expiresAt} > ${t.createdAt}`),
  check("beta_invitations_shape_check",sql`(${t.pendingUserId} IS NULL) = (${t.claimedAt} IS NULL) AND (${t.activatedAt} IS NULL OR ${t.claimedAt} IS NOT NULL) AND (${t.claimedAt} IS NULL OR ${t.claimedAt} >= ${t.createdAt}) AND (${t.revokedAt} IS NULL OR ${t.revokedAt} >= ${t.createdAt}) AND (${t.activatedAt} IS NULL OR ${t.activatedAt} >= ${t.claimedAt})`),
]);

export const betaInvitationEvents = pgTable("beta_invitation_events", {
  id: serial("id").primaryKey(),
  invitationId: integer("invitation_id").notNull().references(()=>betaInvitations.id,{onDelete:"cascade"}),
  actorUserId: integer("actor_user_id").notNull().references(()=>users.id),
  action: varchar("action",{length:16}).notNull(),
  createdAt: timestamp("created_at",{withTimezone:true,precision:3}).notNull().defaultNow(),
},t=>[check("beta_invitation_event_action_check",sql`${t.action} IN ('CREATED','REVOKED')`)]);

// Public reviews are explicit publications, never private diary notes or replies.
export const communityReviews = pgTable("community_reviews", {
  id: serial("id").primaryKey(),
  comicId: integer("comic_id").notNull().references(() => comics.id, { onDelete: "cascade" }),
  chapterId: integer("chapter_id").references(() => chapters.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  ratingPlot: integer("rating_plot"), ratingCharacters: integer("rating_characters"),
  ratingArt: integer("rating_art"), ratingDepth: integer("rating_depth"), ratingWorld: integer("rating_world"),
  rating: integer("rating"),
  body: text("body").notNull().default(""),
  spoiler: boolean("spoiler").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true, precision: 3 }),
  hiddenAt: timestamp("hidden_at", { withTimezone: true, precision: 3 }),
}, t => [
  foreignKey({columns:[t.chapterId,t.comicId],foreignColumns:[chapters.id,chapters.comicId],name:"community_reviews_chapter_binding_fk"}).onUpdate("cascade").onDelete("cascade"),
  uniqueIndex("community_reviews_work_user_unique").on(t.userId,t.comicId).where(sql`${t.chapterId} IS NULL`),
  uniqueIndex("community_reviews_chapter_user_unique").on(t.userId,t.chapterId).where(sql`${t.chapterId} IS NOT NULL`),
  index("community_reviews_target_idx").on(t.comicId,t.chapterId,t.createdAt,t.id),
  check("community_reviews_scores_check",sql`(
    (${t.chapterId} IS NULL AND ${t.rating} IS NULL AND ${t.ratingPlot} IS NOT NULL AND ${t.ratingCharacters} IS NOT NULL AND ${t.ratingArt} IS NOT NULL AND ${t.ratingDepth} IS NOT NULL AND ${t.ratingWorld} IS NOT NULL
      AND ${t.ratingPlot} BETWEEN 1 AND 5 AND ${t.ratingCharacters} BETWEEN 1 AND 5 AND ${t.ratingArt} BETWEEN 1 AND 5 AND ${t.ratingDepth} BETWEEN 1 AND 5 AND ${t.ratingWorld} BETWEEN 1 AND 5)
    OR (${t.chapterId} IS NOT NULL AND ${t.rating} IS NOT NULL AND ${t.rating} BETWEEN 1 AND 5 AND ${t.ratingPlot} IS NULL AND ${t.ratingCharacters} IS NULL AND ${t.ratingArt} IS NULL AND ${t.ratingDepth} IS NULL AND ${t.ratingWorld} IS NULL))`),
  check("community_reviews_body_check",sql`char_length(${t.body}) <= 2000`),
  check("community_reviews_version_check",sql`${t.version} > 0 AND ${t.updatedAt} >= ${t.createdAt}`),
]);
export const communityReviewReactions = pgTable("community_review_reactions",{
  reviewId: integer("review_id").notNull().references(() => communityReviews.id,{onDelete:"cascade"}),
  userId: integer("user_id").notNull().references(() => users.id,{onDelete:"cascade"}),
  value: integer("value").notNull(),
},t=>[primaryKey({columns:[t.reviewId,t.userId]}),check("community_review_reactions_value_check",sql`${t.value} IN (-1,1)`)]);

export const readingStatus = pgEnum("reading_status", [
  "WANT_TO_READ",
  "READING",
  "COMPLETED",
  "ON_HOLD",
]);

export const comicPublicationStatus = pgEnum(
  "comic_publication_status",
  [
    "PUBLISHED",
    "HIDDEN",
    "ARCHIVED",
  ],
);

export const comicVisibility = pgEnum(
  "comic_visibility",
  [
    "SHARED",
    "PRIVATE",
  ],
);

export const userRole = pgEnum(
  "user_role",
  [
    "USER",
    "EDITOR",
    "ADMIN",
  ],
);

export const accountEntitlement = pgEnum(
  "account_entitlement",
  [
    "PRIVATE_CATALOG",
  ],
);



export const administrativeAuditAction = pgEnum(
  "administrative_audit_action",
  [
    "CATEGORY_CREATE",
    "CATEGORY_UPDATE",
    "COMIC_CREATE",
    "COMIC_UPDATE",
    "SITE_APPEARANCE_UPDATE",
    "CHAPTER_CREATE",
    "CHAPTER_UPDATE",
    "CHAPTER_REORDER",
    "CHAPTER_ARCHIVE",
    "VK_IMPORT_APPLY",
    "ACCOUNT_ROLE_CHANGE",
    "ACCOUNT_ACTIVE_CHANGE",
    "ACCOUNT_ENTITLEMENTS_CHANGE",
    "ACTIVATION_DISPATCH_CONTROL_CHANGE",
  ],
);

export const administrativeAuditTarget = pgEnum(
  "administrative_audit_target",
  [
    "CATEGORY",
    "COMIC",
    "SITE_APPEARANCE",
    "CHAPTER",
    "IMPORT_BATCH",
    "USER",
    "ACTIVATION_DISPATCH_CONTROL",
  ],
);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),

  email: varchar("email", { length: 320 })
    .notNull()
    .unique(),

  // AUTH-01C2A: null means mailbox ownership has NOT been demonstrated.
  // Historical accounts stay unverified until a secure verification flow runs.
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),

  // AUTH-01C2B4A: nullable legacy marker; DB default applies ONLY to new rows.
  // This is NOT mailbox proof and must never grant access by itself.
  verificationRequiredAt: timestamp("verification_required_at", { withTimezone: true }).defaultNow(),

  displayName: varchar("display_name", { length: 120 }),

  /*
   * Nullable during the R6 migration because the
   * pre-auth development user already exists.
   *
   * R6.2 will require a strong password hash for
   * password-authenticated accounts.
   */
  passwordHash: text("password_hash"),

  role: userRole("role")
    .default("USER")
    .notNull(),

  isActive: boolean("is_active")
    .default(true)
    .notNull(),

  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),

  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
}, t => [check("users_deleted_inert",sql`${t.deletedAt} IS NULL OR (${t.isActive}=false AND ${t.passwordHash} IS NULL AND ${t.role}='USER' AND ${t.displayName}='Удалённый пользователь' AND ${t.emailVerifiedAt} IS NULL AND ${t.email} ~ '^deleted-[a-f0-9-]+@account[.]invalid$')`)]);

// Immutable identity IDs survive anonymisation so audit and discussion references stay valid.
export const accountLifecycleEvents = pgTable("account_lifecycle_events", {
  id: serial("id").primaryKey(),
  actorUserId: integer("actor_user_id").notNull().references(() => users.id),
  targetUserId: integer("target_user_id").notNull().references(() => users.id),
  action: varchar("action", { length: 20 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [check("account_lifecycle_action", sql`${t.action} IN ('BAN','UNBAN','DELETE','SELF_DELETE')`)]);

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),

  slug: varchar("slug", { length: 160 })
    .notNull()
    .unique(),

  name: varchar("name", { length: 120 }).notNull(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});



export const chapterStatus = pgEnum(
  "chapter_status",
  [
    "SCHEDULED",
    "RELEASED",
    "ARCHIVED",
  ],
);
export const comicWorkType = pgEnum("comic_work_type", ["UNKNOWN", "MANGA", "MANHWA", "MANHUA", "COMIC", "OTHER", "GRAPHIC_NOVEL"]);
export const comicWorkFormat = pgEnum("comic_work_format", ["UNKNOWN", "PAGED", "WEBTOON", "OTHER"]);

export const comicSeriesStatus = pgEnum("comic_series_status", ["UNKNOWN", "ONGOING", "FINISHED", "HIATUS", "CANCELLED"]);

export const comics = pgTable(
  "comics",
  {
    id: serial("id").primaryKey(),

    slug: varchar("slug", { length: 160 })
      .notNull()
      .unique(),

    title: varchar("title", { length: 255 }).notNull(),

    description: text("description"),

    authorName: varchar("author_name", {
      length: 255,
    }),

    translatorName: varchar("translator_name", {
      length: 255,
    }),

    translatorNote: text("translator_note"),

    coverUrl: text("cover_url"),

    bannerUrl: text("banner_url"),

    sourceUrl: text("source_url"),

    totalChapters: integer("total_chapters"),
    ageRating: integer("age_rating"),
    presentationRevision: integer("presentation_revision").default(0).notNull(),

    workType: comicWorkType("work_type").default("UNKNOWN").notNull(),
    workFormat: comicWorkFormat("work_format").default("UNKNOWN").notNull(),
    seriesStatus: comicSeriesStatus("series_status").default("UNKNOWN").notNull(),

    publicationStatus: comicPublicationStatus(
      "publication_status",
    )
      .default("PUBLISHED")
      .notNull(),

    visibility: comicVisibility(
      "visibility",
    )
      .default("SHARED")
      .notNull(),

    ownerUserId: integer(
      "owner_user_id",
    ).references(
      () => users.id,
      { onDelete: "cascade" },
    ),

    categoryId: integer("category_id").references(
      () => categories.id,
      { onDelete: "set null" },
    ),

    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check("comics_age_rating_valid", sql`${table.ageRating} IS NULL OR ${table.ageRating} IN (0,6,12,16,18)`),
    check("comics_presentation_revision_valid", sql`${table.presentationRevision} >= 0`),
    index(
      "comics_owner_user_id_idx",
    ).on(
      table.ownerUserId,
    ),

    check(
      "comics_visibility_owner_check",
      sql`(
        (${table.visibility} = 'SHARED' AND ${table.ownerUserId} IS NULL)
        OR
        (${table.visibility} = 'PRIVATE' AND ${table.ownerUserId} IS NOT NULL)
      )`,
    ),
  ],
);



export const genres = pgTable("genres", {
  id: serial("id").primaryKey(),
  key: varchar("key", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 48 }).notNull(),
}, t => [check("genres_name_nonempty", sql`length(btrim(${t.name})) > 0`)]);

export const comicGenres = pgTable("comic_genres", {
  comicId: integer("comic_id").notNull().references(() => comics.id, { onDelete: "cascade" }),
  genreId: integer("genre_id").notNull().references(() => genres.id, { onDelete: "cascade" }),
}, t => [primaryKey({ columns: [t.comicId,t.genreId] })]);

// Optional titles for volume groups. Chapter identity and reading history are untouched.
export const comicVolumeTitles = pgTable(
  "comic_volume_titles",
  {
    comicId: integer("comic_id").notNull().references(() => comics.id, { onDelete: "cascade" }),
    volumeNumber: integer("volume_number").notNull(),
    title: varchar("title", { length: 160 }).notNull(),
  },
  (table) => [
    primaryKey({ name: "comic_volume_titles_pkey", columns: [table.comicId, table.volumeNumber] }),
    check("comic_volume_titles_number_valid", sql`${table.volumeNumber} BETWEEN 1 AND 99`),
    check("comic_volume_titles_title_nonempty", sql`length(btrim(${table.title})) > 0`),
  ],
);

export const chapters = pgTable(
  "chapters",
  {
    id: serial("id").primaryKey(),

    comicId: integer("comic_id")
      .notNull()
      .references(
        () => comics.id,
        { onDelete: "cascade" },
      ),

    displayCode: varchar(
      "display_code",
      { length: 160 },
    ).notNull(),

    title: varchar(
      "title",
      { length: 255 },
    ),

    sourceUrl: text(
      "source_url",
    ),

    publishedReaderEditionId: uuid('published_reader_edition_id'),

    // Optional local chapter artwork; no impact on reading identity or ordering.
    coverUrl: text("cover_url"),

    kind: varchar("kind", { length: 16 }).default("MAIN").notNull(),
    pageCount: integer("page_count"),
    readingMinutes: integer("reading_minutes"),
    supersedesChapterId: integer("supersedes_chapter_id")
      .references((): AnyPgColumn => chapters.id, { onDelete: "restrict" }),

    sortOrder: integer(
      "sort_order",
    ).notNull(),

    // Optional editorial grouping. Never changes chapter identity or reading history.
    volumeNumber: integer("volume_number"),

    status: chapterStatus(
      "status",
    )
      .default("SCHEDULED")
      .notNull(),

    releasedAt: timestamp(
      "released_at",
      { withTimezone: true },
    ),

    // Optional plan with explicit YEAR / MONTH / DAY precision.
    expectedRelease: varchar("expected_release", { length: 10 }),

    createdAt: timestamp(
      "created_at",
      { withTimezone: true },
    )
      .defaultNow()
      .notNull(),

    updatedAt: timestamp(
      "updated_at",
      { withTimezone: true },
    )
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("chapters_comic_display_code_active_unique")
      .on(table.comicId, table.displayCode)
      .where(sql`${table.status} <> 'ARCHIVED' AND ${table.displayCode} <> ''`),
    uniqueIndex("chapters_supersedes_unique").on(table.supersedesChapterId),
    unique("chapters_id_comic_review_unique").on(table.id,table.comicId),
    check("chapters_kind_valid", sql`${table.kind} IN ('MAIN', 'SPECIAL')`),
    check("chapters_page_count_valid", sql`${table.pageCount} IS NULL OR ${table.pageCount} BETWEEN 1 AND 100000`),
    check("chapters_reading_minutes_valid", sql`${table.readingMinutes} IS NULL OR ${table.readingMinutes} BETWEEN 1 AND 100000`),
    check("chapters_volume_number_valid", sql`${table.volumeNumber} IS NULL OR ${table.volumeNumber} BETWEEN 1 AND 99`),

    index(
      "chapters_comic_id_idx",
    ).on(
      table.comicId,
    ),

    index(
      "chapters_comic_sort_order_idx",
    ).on(
      table.comicId,
      table.sortOrder,
    ),

    index(
      "chapters_status_released_idx",
    ).on(
      table.status,
      table.releasedAt,
    ),
  ],
);

export const catalogImportReceipts = pgTable(
  "catalog_import_receipts",
  {
    id: serial("id").primaryKey(),

    candidateSha256: varchar(
      "candidate_sha256",
      { length: 64 },
    ).notNull(),

    snapshotSha256: varchar(
      "snapshot_sha256",
      { length: 64 },
    ).notNull(),

    communityId: integer(
      "community_id",
    ).notNull(),

    candidateId: varchar(
      "candidate_id",
      { length: 160 },
    ).notNull(),

    albumId: integer(
      "album_id",
    ).notNull(),

    comicSlug: varchar(
      "comic_slug",
      { length: 160 },
    ).notNull(),

    canonicalSha256: varchar(
      "canonical_sha256",
      { length: 64 },
    ).notNull(),

    appliedAction: varchar(
      "applied_action",
      { length: 16 },
    ).notNull(),

    importedAt: timestamp(
      "imported_at",
      { withTimezone: true },
    )
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique(
      "catalog_import_receipts_identity_unique",
    ).on(
      table.candidateSha256,
      table.candidateId,
      table.canonicalSha256,
    ),

    check(
      "catalog_import_receipts_action_check",
      sql`${table.appliedAction} IN ('create', 'update', 'unchanged')`,
    ),
  ],
);

export const authRateLimits = pgTable(
  "auth_rate_limits",
  {
    id:
      serial("id")
        .primaryKey(),

    scope:
      varchar(
        "scope",
        {
          length: 80,
        },
      )
        .notNull(),

    keyHash:
      varchar(
        "key_hash",
        {
          length: 64,
        },
      )
        .notNull(),

    windowStartedAt:
      timestamp(
        "window_started_at",
        {
          withTimezone: true,
        },
      )
        .notNull(),

    requestCount:
      integer(
        "request_count",
      )
        .notNull(),

    updatedAt:
      timestamp(
        "updated_at",
        {
          withTimezone: true,
        },
      )
        .defaultNow()
        .notNull(),
  },
  (table) => [
    unique(
      "auth_rate_limits_scope_key_unique",
    ).on(
      table.scope,
      table.keyHash,
    ),

    index(
      "auth_rate_limits_updated_at_idx",
    ).on(
      table.updatedAt,
    ),

    check(
      "auth_rate_limits_key_hash_sha256_check",
      sql`${table.keyHash} ~ '^[0-9a-f]{64}$'`,
    ),

    check(
      "auth_rate_limits_request_count_positive_check",
      sql`${table.requestCount} >= 1`,
    ),
  ],
);




export const administrativeAuditEvents = pgTable(
  "administrative_audit_events",
  {
    id: serial("id").primaryKey(),

    actorUserId: integer("actor_user_id")
      .notNull()
      .references(
        () => users.id,
      ),

    actorRole: userRole("actor_role")
      .notNull(),

    action: administrativeAuditAction(
      "action",
    ).notNull(),

    targetType: administrativeAuditTarget(
      "target_type",
    ).notNull(),

    targetId: integer("target_id"),

    targetKey: varchar(
      "target_key",
      { length: 320 },
    ).notNull(),

    details: jsonb("details")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),

    occurredAt: timestamp(
      "occurred_at",
      { withTimezone: true },
    )
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index(
      "administrative_audit_events_occurred_at_idx",
    ).on(
      table.occurredAt,
    ),

    index(
      "administrative_audit_events_actor_user_id_idx",
    ).on(
      table.actorUserId,
    ),

    index(
      "administrative_audit_events_target_idx",
    ).on(
      table.targetType,
      table.targetKey,
    ),
  ],
);

export const userEntitlements = pgTable(
  "user_entitlements",
  {
    userId: integer("user_id")
      .notNull()
      .references(
        () => users.id,
        { onDelete: "cascade" },
      ),

    entitlement: accountEntitlement(
      "entitlement",
    ).notNull(),

    grantedAt: timestamp(
      "granted_at",
      { withTimezone: true },
    )
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.userId,
        table.entitlement,
      ],
      name: "user_entitlements_user_id_entitlement_pk",
    }),
  ],
);

/**
 * AUTH-01B1. Only hashed recovery tokens are persisted.
 * Issuance and redemption policies are introduced in a separate, tested stage.
 */
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("password_reset_tokens_token_hash_unique").on(table.tokenHash),
    index("password_reset_tokens_user_id_idx").on(table.userId),
    index("password_reset_tokens_expires_at_idx").on(table.expiresAt),
    uniqueIndex("password_reset_tokens_one_open_per_user_idx")
      .on(table.userId)
      .where(sql`${table.consumedAt} IS NULL AND ${table.revokedAt} IS NULL`),
    check(
      "password_reset_tokens_hash_sha256_check",
      sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "password_reset_tokens_expiry_check",
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      "password_reset_tokens_one_terminal_state_check",
      sql`NOT (${table.consumedAt} IS NOT NULL AND ${table.revokedAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * AUTH-01C2B1. This table stores verification challenges only; it does not
 * attest mailbox ownership until a future verified, atomic redeem service.
 * `emailSnapshot` binds an issued challenge to the address at that moment.
 */
export const emailVerificationTokens = pgTable(
  "email_verification_tokens",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emailSnapshot: varchar("email_snapshot", { length: 320 }).notNull(),
    purpose: varchar("purpose", { length: 32 }).notNull().default("pending_activation"),
    invitationId: integer("invitation_id"),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("email_verification_tokens_token_hash_unique").on(table.tokenHash),
    foreignKey({columns:[table.invitationId,table.userId],foreignColumns:[betaInvitations.id,betaInvitations.pendingUserId],name:"email_verification_invitation_user_fk"}),
    index("email_verification_invitation_idx").on(table.invitationId),
    check("email_verification_invitation_purpose_check",sql`${table.invitationId} IS NULL OR ${table.purpose} = 'pending_activation'`),
    check(
      "email_verification_tokens_purpose_check",
      sql`${table.purpose} IN ('pending_activation', 'legacy_email_verification')`,
    ),
    index("email_verification_tokens_user_id_idx").on(table.userId),
    index("email_verification_tokens_expires_at_idx").on(table.expiresAt),
    uniqueIndex("email_verification_tokens_one_open_per_user_idx")
      .on(table.userId)
      .where(sql`${table.consumedAt} IS NULL AND ${table.revokedAt} IS NULL`),
    check(
      "email_verification_tokens_hash_sha256_check",
      sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "email_verification_tokens_expiry_check",
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      "email_verification_tokens_one_terminal_state_check",
      sql`NOT (${table.consumedAt} IS NOT NULL AND ${table.revokedAt} IS NOT NULL)`,
    ),
  ],
);


/**
 * AUTH-01 / R1B2A: inert encrypted recovery-mail storage (NO dispatcher).
 * A separate password-reset table prevents reusing activation token semantics.
 * Raw email and reset code MUST NOT be stored in plaintext in this table.
 */
export const passwordResetMailOutbox = pgTable(
  "password_reset_mail_outbox",
  {
    id: serial("id").primaryKey(),
    passwordResetTokenId: integer("password_reset_token_id")
      .notNull()
      .references(() => passwordResetTokens.id, { onDelete: "cascade" }),
    payloadCiphertext: text("payload_ciphertext").notNull(),
    payloadNonce: varchar("payload_nonce", { length: 16 }).notNull(),
    payloadKeyId: varchar("payload_key_id", { length: 64 }).notNull(),
    payloadDigest: varchar("payload_digest", { length: 64 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull(),
    state: varchar("state", { length: 16 }).default("ready").notNull(),
    claimId: varchar("claim_id", { length: 64 }),
    attemptCount: integer("attempt_count").default(0).notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    dispatchFenceAt: timestamp("dispatch_fence_at", { withTimezone: true }),
    dispatchReservationAt: timestamp("dispatch_reservation_at", { withTimezone: true }),
    dispatchReservationGeneration: integer("dispatch_reservation_generation"),
    dispatchStartedAt: timestamp("dispatch_started_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("password_reset_mail_outbox_token_unique").on(table.passwordResetTokenId),
    unique("password_reset_mail_outbox_idempotency_unique").on(table.idempotencyKey),
    unique("password_reset_mail_outbox_claim_unique").on(table.claimId),
    index("password_reset_mail_outbox_ready_expiry_idx")
      .on(table.expiresAt).where(sql`${table.state} = 'ready'`),
    index("password_reset_mail_outbox_state_updated_idx")
      .on(table.state, table.updatedAt),
    check("password_reset_mail_outbox_digest_check", sql`${table.payloadDigest} ~ '^[0-9a-f]{64}$'`),
    check("password_reset_mail_outbox_nonce_check", sql`${table.payloadNonce} ~ '^[A-Za-z0-9_-]{16}$'`),
    check("password_reset_mail_outbox_key_id_check", sql`${table.payloadKeyId} ~ '^[a-z0-9][a-z0-9_-]{0,63}$'`),
    check("password_reset_mail_outbox_ciphertext_check", sql`length(${table.payloadCiphertext}) BETWEEN 32 AND 20000 AND ${table.payloadCiphertext} ~ '^[A-Za-z0-9_-]+$'`),
    check("password_reset_mail_outbox_idempotency_check", sql`${table.idempotencyKey} ~ '^[A-Za-z0-9_-]{22,64}$'`),
    check("password_reset_mail_outbox_time_check", sql`${table.expiresAt} > ${table.createdAt} AND ${table.updatedAt} >= ${table.createdAt} AND (${table.finalizedAt} IS NULL OR ${table.finalizedAt} >= ${table.createdAt})`),
    check("password_reset_mail_outbox_state_check", sql`
      (${table.state} = 'ready' AND ${table.claimId} IS NULL AND ${table.claimedAt} IS NULL AND ${table.attemptCount} = 0 AND ${table.finalizedAt} IS NULL)
      OR (${table.state} = 'expired' AND ${table.claimId} IS NULL AND ${table.claimedAt} IS NULL AND ${table.attemptCount} = 0 AND ${table.finalizedAt} IS NOT NULL)
      OR (${table.state} = 'in_flight' AND ${table.claimId} IS NOT NULL AND ${table.claimedAt} IS NOT NULL AND ${table.attemptCount} = 1 AND ${table.finalizedAt} IS NULL)
      OR (${table.state} IN ('accepted', 'rejected', 'uncertain') AND ${table.claimId} IS NOT NULL AND ${table.claimedAt} IS NOT NULL AND ${table.attemptCount} = 1 AND ${table.finalizedAt} IS NOT NULL)
    `),
    check("password_reset_mail_outbox_claim_id_check", sql`${table.claimId} IS NULL OR ${table.claimId} ~ '^[A-Za-z0-9_-]{32}$'`),
    check("password_reset_mail_outbox_claim_times_check", sql`${table.claimedAt} IS NULL OR (${table.claimedAt} >= ${table.createdAt} AND ${table.updatedAt} >= ${table.claimedAt} AND (${table.finalizedAt} IS NULL OR ${table.finalizedAt} >= ${table.claimedAt}))`),
    check("password_reset_mail_outbox_dispatch_fence_check", sql`
      ${table.dispatchFenceAt} IS NULL OR (
        ${table.state} IN ('in_flight', 'accepted', 'rejected', 'uncertain')
        AND ${table.claimId} IS NOT NULL
        AND ${table.claimedAt} IS NOT NULL
        AND ${table.dispatchFenceAt} >= ${table.claimedAt}
        AND ${table.dispatchFenceAt} >= ${table.createdAt}
        AND ${table.updatedAt} >= ${table.dispatchFenceAt}
        AND ${table.dispatchFenceAt} < ${table.expiresAt}
      )
    `),
    check("password_reset_mail_outbox_dispatch_reservation_shape_check", sql`
      (${table.dispatchReservationAt} IS NULL AND ${table.dispatchReservationGeneration} IS NULL)
      OR (
        ${table.dispatchReservationAt} IS NOT NULL
        AND ${table.dispatchReservationGeneration} IS NOT NULL
        AND ${table.dispatchReservationGeneration} > 0
        AND ${table.dispatchFenceAt} IS NOT NULL
        AND ${table.state} IN ('in_flight', 'accepted', 'rejected', 'uncertain')
        AND ${table.attemptCount} = 1
        AND ${table.claimId} IS NOT NULL
        AND ${table.claimedAt} IS NOT NULL
        AND ${table.dispatchReservationAt} >= ${table.dispatchFenceAt}
        AND ${table.dispatchReservationAt} >= ${table.claimedAt}
        AND ${table.dispatchReservationAt} < ${table.expiresAt}
        AND ${table.updatedAt} >= ${table.dispatchReservationAt}
      )
    `),
    check("password_reset_mail_outbox_dispatch_reservation_presence_check", sql`
      (${table.dispatchReservationAt} IS NULL AND ${table.dispatchReservationGeneration} IS NULL)
      OR (${table.dispatchReservationAt} IS NOT NULL AND ${table.dispatchReservationGeneration} IS NOT NULL)
    `),
    check("password_reset_mail_outbox_dispatch_start_check", sql`
      ${table.dispatchStartedAt} IS NULL OR (
        ${table.dispatchReservationAt} IS NOT NULL
        AND ${table.dispatchReservationGeneration} IS NOT NULL
        AND ${table.dispatchStartedAt} >= ${table.dispatchReservationAt}
        AND ${table.dispatchStartedAt} < ${table.expiresAt}
        AND ${table.updatedAt} >= ${table.dispatchStartedAt}
        AND ${table.state} IN ('in_flight', 'accepted', 'rejected', 'uncertain')
      )
    `),
  ],
);

/**
 * AUTH-01C2B4D2C1. INERT STORAGE DEFINITION ONLY: no enqueue, no mail, no DB write.
 * `payloadCiphertext` is for a future AEAD-encrypted immutable envelope; a raw
 * activation code or recipient MUST NEVER be written to this table. Encryption,
 * decryption, AAD binding, lifecycle/claim transaction and key rotation are NOT
 * implemented here. Do not enable delivery based on this schema alone.
 */
export const activationMailOutbox = pgTable(
  "activation_mail_outbox",
  {
    id: serial("id").primaryKey(),
    verificationTokenId: integer("verification_token_id")
      .notNull()
      .references(() => emailVerificationTokens.id, { onDelete: "cascade" }),
    payloadCiphertext: text("payload_ciphertext").notNull(),
    payloadNonce: varchar("payload_nonce", { length: 16 }).notNull(),
    payloadKeyId: varchar("payload_key_id", { length: 64 }).notNull(),
    payloadDigest: varchar("payload_digest", { length: 64 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull(),
    state: varchar("state", { length: 16 }).default("ready").notNull(),
    claimId: varchar("claim_id", { length: 64 }),
    attemptCount: integer("attempt_count").default(0).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    dispatchFenceAt: timestamp("dispatch_fence_at", { withTimezone: true }),
    dispatchReservationAt: timestamp("dispatch_reservation_at", { withTimezone: true }),
    dispatchReservationGeneration: integer("dispatch_reservation_generation"),
    dispatchStartedAt: timestamp("dispatch_started_at", { withTimezone: true }),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    providerMessageId: varchar("provider_message_id", { length: 256 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("activation_mail_outbox_token_unique").on(table.verificationTokenId),
    unique("activation_mail_outbox_idempotency_unique").on(table.idempotencyKey),
    unique("activation_mail_outbox_claim_unique").on(table.claimId),
    index("activation_mail_outbox_ready_expiry_idx")
      .on(table.expiresAt)
      .where(sql`${table.state} = 'ready'`),
    index("activation_mail_outbox_state_updated_idx")
      .on(table.state, table.updatedAt),
    check("activation_mail_outbox_digest_check", sql`${table.payloadDigest} ~ '^[0-9a-f]{64}$'`),
    check("activation_mail_outbox_nonce_check", sql`${table.payloadNonce} ~ '^[A-Za-z0-9_-]{16}$'`),
    check("activation_mail_outbox_key_id_check", sql`${table.payloadKeyId} ~ '^[a-z0-9][a-z0-9_-]{0,63}$'`),
    check("activation_mail_outbox_ciphertext_check", sql`length(${table.payloadCiphertext}) BETWEEN 32 AND 20000 AND ${table.payloadCiphertext} ~ '^[A-Za-z0-9_-]+$'`),
    check("activation_mail_outbox_idempotency_check", sql`${table.idempotencyKey} ~ '^[A-Za-z0-9_-]{22,64}$'`),
    check("activation_mail_outbox_claim_id_check", sql`${table.claimId} IS NULL OR ${table.claimId} ~ '^[A-Za-z0-9_-]{22,64}$'`),
    check("activation_mail_outbox_time_check", sql`${table.expiresAt} > ${table.createdAt} AND ${table.updatedAt} >= ${table.createdAt} AND (${table.claimedAt} IS NULL OR ${table.claimedAt} < ${table.expiresAt}) AND (${table.finalizedAt} IS NULL OR ${table.finalizedAt} >= ${table.createdAt})`),
    check("activation_mail_outbox_dispatch_fence_shape_check", sql`
      ${table.dispatchFenceAt} IS NULL OR (
        ${table.state} IN ('in_flight', 'accepted', 'rejected', 'uncertain')
        AND ${table.attemptCount} = 1
        AND ${table.claimId} IS NOT NULL
        AND ${table.claimedAt} IS NOT NULL
        AND ${table.dispatchFenceAt} >= ${table.claimedAt}
        AND ${table.dispatchFenceAt} < ${table.expiresAt}
        AND ${table.updatedAt} >= ${table.dispatchFenceAt}
      )
    `),
    check("activation_mail_outbox_dispatch_reservation_shape_check", sql`
      (${table.dispatchReservationAt} IS NULL AND ${table.dispatchReservationGeneration} IS NULL)
      OR (
        ${table.dispatchReservationAt} IS NOT NULL
        AND ${table.dispatchReservationGeneration} > 0
        AND ${table.dispatchFenceAt} IS NOT NULL
        AND ${table.state} IN ('in_flight', 'accepted', 'rejected', 'uncertain')
        AND ${table.attemptCount} = 1
        AND ${table.claimId} IS NOT NULL
        AND ${table.dispatchReservationAt} >= ${table.dispatchFenceAt}
        AND ${table.dispatchReservationAt} < ${table.expiresAt}
        AND ${table.updatedAt} >= ${table.dispatchReservationAt}
      )
    `),
    // 0038: SQL CHECK accepts UNKNOWN; explicitly reject timestamp + NULL epoch.
    check("activation_mail_outbox_reservation_generation_present_check", sql`
      ${table.dispatchReservationAt} IS NULL
      OR ${table.dispatchReservationGeneration} IS NOT NULL
    `),
    check("activation_mail_outbox_dispatch_start_shape_check", sql`
      ${table.dispatchStartedAt} IS NULL OR (
        ${table.state} IN ('in_flight', 'accepted', 'rejected', 'uncertain')
        AND ${table.attemptCount} = 1 AND ${table.claimId} IS NOT NULL
        AND ${table.dispatchReservationAt} IS NOT NULL
        AND ${table.dispatchReservationGeneration} IS NOT NULL
        AND ${table.dispatchReservationGeneration} > 0
        AND ${table.dispatchStartedAt} >= ${table.dispatchReservationAt}
        AND ${table.dispatchStartedAt} < ${table.expiresAt}
        AND ${table.updatedAt} >= ${table.dispatchStartedAt}
        AND (${table.finalizedAt} IS NULL OR ${table.finalizedAt} >= ${table.dispatchStartedAt})
      )
    `),
    check("activation_mail_outbox_state_shape_check", sql`
      (${table.state} = 'ready' AND ${table.attemptCount} = 0 AND ${table.claimId} IS NULL AND ${table.claimedAt} IS NULL AND ${table.finalizedAt} IS NULL AND ${table.providerMessageId} IS NULL)
      OR (${table.state} = 'in_flight' AND ${table.attemptCount} = 1 AND ${table.claimId} IS NOT NULL AND ${table.claimedAt} IS NOT NULL AND ${table.finalizedAt} IS NULL AND ${table.providerMessageId} IS NULL)
      OR (${table.state} IN ('accepted', 'rejected', 'uncertain') AND ${table.attemptCount} = 1 AND ${table.claimId} IS NOT NULL AND ${table.claimedAt} IS NOT NULL AND ${table.finalizedAt} IS NOT NULL)
      OR (${table.state} = 'expired' AND ${table.attemptCount} = 0 AND ${table.claimId} IS NULL AND ${table.claimedAt} IS NULL AND ${table.finalizedAt} IS NOT NULL AND ${table.providerMessageId} IS NULL)
    `),
  ],
);

/**
 * AUTH-01C2B4D2C4B3B3B: one shared, persisted, default-OFF operator switch.
 * No API/worker/operator ON action is provided in this stage. A missing or OFF
 * row blocks all new reservations. Epoch is durable and is never an auth token.
 */
export const activationMailDispatchControl = pgTable("activation_mail_dispatch_control", {
  id: integer("id").primaryKey(),
  enabled: boolean("enabled").default(false).notNull(),
  generation: integer("generation").default(0).notNull(),
  pilotId: varchar("pilot_id", { length: 36 }),
  pilotUserId: integer("pilot_user_id"),
  // Durable tombstone: deleting a job must never refund a pilot budget.
  pilotOutboxId: integer("pilot_outbox_id"),
  pilotArmedAt: timestamp("pilot_armed_at", { withTimezone: true }),
  pilotDispatchUsedAt: timestamp("pilot_dispatch_used_at", { withTimezone: true }),
  pilotClosedAt: timestamp("pilot_closed_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("activation_mail_dispatch_control_singleton_check", sql`${table.id} = 1`),
  check("activation_mail_dispatch_control_generation_check", sql`${table.generation} >= 0`),
  check("activation_mail_pilot_shape_check", sql`(
    (${table.pilotId} IS NULL AND ${table.pilotUserId} IS NULL AND ${table.pilotOutboxId} IS NULL AND ${table.pilotArmedAt} IS NULL AND ${table.pilotDispatchUsedAt} IS NULL AND ${table.pilotClosedAt} IS NULL)
    OR (${table.pilotId} IS NOT NULL AND ${table.pilotId} ~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' AND ${table.pilotUserId} IS NOT NULL AND ${table.pilotUserId} = 1 AND ${table.pilotArmedAt} IS NOT NULL
      AND (${table.pilotOutboxId} IS NULL OR ${table.pilotOutboxId} > 0)
      AND (${table.pilotDispatchUsedAt} IS NULL OR (${table.pilotOutboxId} IS NOT NULL AND ${table.pilotDispatchUsedAt} >= ${table.pilotArmedAt}))
      AND (${table.pilotClosedAt} IS NULL OR ${table.pilotClosedAt} >= ${table.pilotArmedAt}))
  )`),
]);

/**
 * AUTH-01 / R1C2C3: independent persisted, default-OFF password recovery gate.
 * This does not expose an operator ON endpoint and is not a send capability.
 * A missing row or disabled gate fails closed for all new reservations.
 */
export const passwordResetMailDispatchControl = pgTable("password_reset_mail_dispatch_control", {
  id: integer("id").primaryKey(),
  enabled: boolean("enabled").default(false).notNull(),
  generation: integer("generation").default(0).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("password_reset_mail_dispatch_control_singleton_check", sql`${table.id} = 1`),
  check("password_reset_mail_dispatch_control_generation_check", sql`
    ${table.generation} >= 0 AND (${table.enabled} = false OR ${table.generation} > 0)
  `),
]);

export const sessions = pgTable(
  "sessions",
  {
    id: serial("id").primaryKey(),

    userId: integer("user_id")
      .notNull()
      .references(
        () => users.id,
        { onDelete: "cascade" },
      ),

    /*
     * The browser receives a high-entropy opaque
     * session secret. PostgreSQL stores only its
     * SHA-256 digest.
     */
    tokenHash: varchar("token_hash", {
      length: 64,
    }).notNull(),

    expiresAt: timestamp("expires_at", {
      withTimezone: true,
    }).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    lastSeenAt: timestamp("last_seen_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique(
      "sessions_token_hash_unique",
    ).on(
      table.tokenHash,
    ),

    index(
      "sessions_user_id_idx",
    ).on(
      table.userId,
    ),

    index(
      "sessions_expires_at_idx",
    ).on(
      table.expiresAt,
    ),

    check(
      "sessions_token_hash_sha256_check",
      sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const userComics = pgTable(
  "user_comics",
  {
    id: serial("id").primaryKey(),

    userId: integer("user_id")
      .notNull()
      .references(
        () => users.id,
        { onDelete: "cascade" },
      ),

    comicId: integer("comic_id")
      .notNull()
      .references(
        () => comics.id,
        { onDelete: "cascade" },
      ),

    status: readingStatus("status")
      .default("WANT_TO_READ")
      .notNull(),

    promptChapterRating: boolean("prompt_chapter_rating").default(true).notNull(),
    trackingEnabled: boolean("tracking_enabled").default(true).notNull(),
    inLibrary: boolean("in_library").default(true).notNull(),

    readerLegacyChapterCounter:integer("reader_legacy_chapter_counter"),
    currentChapter: integer("current_chapter")
      .default(0)
      .notNull(),

    ratingPlot: integer("rating_plot"),

    ratingCharacters: integer("rating_characters"),

    ratingArt: integer("rating_art"),

    ratingDepth: integer("rating_depth"),

    ratingWorld: integer("rating_world"),

    personalNote: text("personal_note"),

    startedAt: timestamp("started_at", {
      withTimezone: true,
    }),

    completedAt: timestamp("completed_at", {
      withTimezone: true,
    }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("user_comics_user_id_comic_id_unique").on(
      table.userId,
      table.comicId,
    ),

    check(
      "user_comics_current_chapter_non_negative",
      sql`${table.currentChapter} >= 0`,
    ),

    check(
      "user_comics_rating_plot_range",
      sql`${table.ratingPlot} IS NULL OR (${table.ratingPlot} >= 1 AND ${table.ratingPlot} <= 5)`,
    ),

    check(
      "user_comics_rating_characters_range",
      sql`${table.ratingCharacters} IS NULL OR (${table.ratingCharacters} >= 1 AND ${table.ratingCharacters} <= 5)`,
    ),

    check(
      "user_comics_rating_art_range",
      sql`${table.ratingArt} IS NULL OR (${table.ratingArt} >= 1 AND ${table.ratingArt} <= 5)`,
    ),

    check(
      "user_comics_rating_depth_range",
      sql`${table.ratingDepth} IS NULL OR (${table.ratingDepth} >= 1 AND ${table.ratingDepth} <= 5)`,
    ),

    check(
      "user_comics_rating_world_range",
      sql`${table.ratingWorld} IS NULL OR (${table.ratingWorld} >= 1 AND ${table.ratingWorld} <= 5)`,
    ),
  ],
);


export const userChapterReads = pgTable("user_chapter_reads", {
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chapterId: integer("chapter_id").notNull().references(() => chapters.id, { onDelete: "restrict" }),
  readAt: timestamp("read_at", { withTimezone: true }).defaultNow().notNull(),
  rating: integer("rating"),
  origin: varchar("origin", { length: 16 }).default("EXPLICIT").notNull(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.chapterId] }),
  check("user_chapter_reads_rating_range", sql`${table.rating} BETWEEN 1 AND 5`),
  index("user_chapter_reads_chapter_idx").on(table.chapterId),
]);


// COMMUNITY-01: public content, independent from private diary/ratings.
export const communityComments = pgTable("community_comments", {
  id: serial("id").primaryKey(),
  comicId: integer("comic_id").notNull().references(() => comics.id, { onDelete: "cascade" }),
  chapterId: integer("chapter_id").references(() => chapters.id, { onDelete: "cascade" }),
  authorUserId: integer("author_user_id").references(() => users.id, { onDelete: "set null" }),
  parentId: integer("parent_id").references((): AnyPgColumn => communityComments.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").notNull(),
  requestDigest: varchar("request_digest", { length: 64 }).notNull(),
  body: text("body"),
  spoiler: boolean("spoiler").notNull().default(false),
  status: varchar("status", { length: 24 }).notNull().default("VISIBLE"),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  editedAt: timestamp("edited_at", { withTimezone: true, precision: 3 }),
  deletedAt: timestamp("deleted_at", { withTimezone: true, precision: 3 }),
}, t => [
  unique("community_comments_request_unique").on(t.authorUserId, t.requestId),
  index("community_comments_target_cursor_idx").on(t.comicId, t.chapterId, t.createdAt, t.id),
  index("community_comments_parent_idx").on(t.parentId),
  check("community_comments_status_check", sql`${t.status} IN ('VISIBLE','REMOVED_BY_AUTHOR','HIDDEN_BY_MODERATOR')`),
  check("community_comments_body_check", sql`(${t.status} = 'REMOVED_BY_AUTHOR' AND ${t.body} IS NULL AND ${t.deletedAt} IS NOT NULL) OR (${t.status} <> 'REMOVED_BY_AUTHOR' AND char_length(${t.body}) BETWEEN 1 AND 2000 AND ${t.body} IS NOT NULL AND ${t.deletedAt} IS NULL)`),
  check("community_comments_parent_check", sql`${t.parentId} IS NULL OR ${t.parentId} <> ${t.id}`),
  check("community_comments_digest_check", sql`${t.requestDigest} ~ '^[0-9a-f]{64}$'`),
  check("community_comments_time_check", sql`${t.updatedAt} >= ${t.createdAt} AND (${t.editedAt} IS NULL OR ${t.editedAt} >= ${t.createdAt}) AND (${t.deletedAt} IS NULL OR ${t.deletedAt} >= ${t.createdAt})`),
]);

// One row per participant is both the comment restriction and distributed quota lock.
export const communityControls = pgTable("community_comment_restrictions", {
  userId: integer("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  blockedUntil: timestamp("blocked_until", { withTimezone: true, precision: 3 }),
  reason: varchar("reason", { length: 500 }).notNull().default(""),
  moderatorUserId: integer("moderator_user_id").references(() => users.id, { onDelete: "set null" }),
  lastPostAt: timestamp("last_post_at", { withTimezone: true, precision: 3 }),
  postWindowAt: timestamp("post_window_at", { withTimezone: true, precision: 3 }),
  postCount: integer("post_count").notNull().default(0),
  reportWindowAt: timestamp("report_window_at", { withTimezone: true, precision: 3 }),
  reportCount: integer("report_count").notNull().default(0),
  editWindowAt: timestamp("edit_window_at", { withTimezone: true, precision: 3 }),
  editCount: integer("edit_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, t => [check("community_controls_counts_check", sql`${t.postCount} >= 0 AND ${t.reportCount} >= 0 AND ${t.editCount} >= 0`)]);

export const communityReports = pgTable("community_comment_reports", {
  id: serial("id").primaryKey(),
  commentId: integer("comment_id").notNull().references(() => communityComments.id, { onDelete: "cascade" }),
  reporterUserId: integer("reporter_user_id").references(() => users.id, { onDelete: "set null" }),
  reason: varchar("reason", { length: 16 }).notNull(),
  note: varchar("note", { length: 300 }),
  status: varchar("status", { length: 16 }).notNull().default("OPEN"),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true, precision: 3 }),
  moderatorUserId: integer("moderator_user_id").references(() => users.id, { onDelete: "set null" }),
}, t => [
  unique("community_reports_reporter_unique").on(t.commentId, t.reporterUserId),
  index("community_reports_queue_idx").on(t.status, t.createdAt, t.id),
  index("community_reports_reporter_idx").on(t.reporterUserId),
  check("community_reports_reason_check", sql`${t.reason} IN ('SPAM','INSULT','SPOILER','OTHER')`),
  check("community_reports_status_check", sql`${t.status} IN ('OPEN','RESOLVED','REJECTED')`),
  check("community_reports_resolution_check", sql`(${t.status} = 'OPEN' AND ${t.resolvedAt} IS NULL) OR (${t.status} <> 'OPEN' AND ${t.resolvedAt} IS NOT NULL)`),
]);

export const communityModerationEvents = pgTable("community_comment_moderation_events", {
  id: serial("id").primaryKey(),
  actorUserId: integer("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: varchar("action", { length: 16 }).notNull(),
  // Historical target references intentionally survive actual target deletion.
  commentId: integer("comment_id"),
  reviewId: integer("review_id"),
  reportId: integer("report_id"),
  targetUserId: integer("target_user_id"),
  reason: varchar("reason", { length: 500 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, t => [
  index("community_events_cursor_idx").on(t.createdAt, t.id),
  index("community_events_actor_idx").on(t.actorUserId),
  check("community_events_action_check", sql`${t.action} IN ('HIDE','RESTORE','RESOLVE','REJECT','RESTRICT','UNRESTRICT')`),
]);


export const teahouseNotes = pgTable("teahouse_notes", {
  id: serial("id").primaryKey(),
  placement: varchar("placement", { length: 16 }).$type<"CATALOG" | "ADMIN">().notNull(),
  title: varchar("title", { length: 120 }).notNull(),
  body: varchar("body", { length: 1000 }).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  startMinute: integer("start_minute"),
  endMinute: integer("end_minute"),
  revision: integer("revision").notNull().default(1),
}, t => [
  check("teahouse_notes_placement", sql`${t.placement} IN ('CATALOG','ADMIN')`),
  check("teahouse_notes_title", sql`length(trim(${t.title}))>0`),
  check("teahouse_notes_body", sql`length(trim(${t.body}))>0`),
  check("teahouse_notes_order", sql`${t.sortOrder} BETWEEN 0 AND 9999`),
  check("teahouse_notes_revision", sql`${t.revision}>0`),
  check("teahouse_notes_schedule", sql`(${t.startMinute} IS NULL AND ${t.endMinute} IS NULL) OR (${t.startMinute} IS NOT NULL AND ${t.endMinute} IS NOT NULL AND ${t.startMinute} BETWEEN 0 AND 1439 AND ${t.endMinute} BETWEEN 0 AND 1439 AND ${t.startMinute}<>${t.endMinute})`),
]);
export const teahouseNoteEvents = pgTable("teahouse_note_events", {
  id: serial("id").primaryKey(),
  noteId: integer("note_id").notNull(),
  actorUserId: integer("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: varchar("action", { length: 16 }).notNull(),
  revision: integer("revision").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [check("teahouse_note_events_action", sql`${t.action} IN ('CREATED','UPDATED','DELETED')`)]);


export const comicReadingSettings = pgTable("comic_reading_settings", {
  publishedReaderEditionId:uuid("published_reader_edition_id"),
  comicId: integer("comic_id").primaryKey().references(() => comics.id, {onDelete:"cascade"}),
  mode: varchar("mode", {length:8}).$type<"SINGLE"|"MULTI"|"WHOLE">().notNull(),
  totalPages: integer("total_pages"),
  readingMinutes: integer("reading_minutes"),
  pageUrlTemplate: varchar("page_url_template", {length:700}),
  revision: integer("revision").notNull(),
}, t => [foreignKey({columns:[t.comicId,t.publishedReaderEditionId],foreignColumns:[readerEditions.comicId,readerEditions.id]}),check("comic_reading_settings_mode",sql`${t.mode} IN ('SINGLE','MULTI','WHOLE')`),check("comic_reading_settings_pages",sql`${t.totalPages} BETWEEN 1 AND 100000`),check("comic_reading_settings_minutes",sql`${t.readingMinutes} BETWEEN 1 AND 100000`),check("comic_reading_settings_revision",sql`${t.revision}>0`),check("comic_reading_settings_whole_pages",sql`${t.mode}<>'WHOLE' OR ${t.totalPages} IS NOT NULL`)]);
export const wholeComicScenes = pgTable("whole_comic_scenes", {
  comicId: integer("comic_id").notNull().references(() => comicReadingSettings.comicId, {onDelete:"cascade"}),
  threshold: integer("threshold").notNull(),
  desktop: text("desktop"), mobile: text("mobile"), wide: text("wide"),
}, t => [primaryKey({columns:[t.comicId,t.threshold]}),check("whole_comic_scenes_threshold",sql`${t.threshold} BETWEEN 0 AND 100 AND ${t.threshold}%10=0`),check("whole_comic_scenes_desktop",sql`(${t.mobile} IS NULL AND ${t.wide} IS NULL) OR ${t.desktop} IS NOT NULL`)]);
export const wholeComicProgress = pgTable("whole_comic_progress", {
  userId: integer("user_id").notNull().references(() => users.id, {onDelete:"cascade"}),
  comicId: integer("comic_id").notNull().references(() => comics.id, {onDelete:"cascade"}),
  pages: integer("pages").notNull().default(0), revision: integer("revision").notNull(),
  updatedAt: timestamp("updated_at", {withTimezone:true}).notNull().defaultNow(),
}, t => [primaryKey({columns:[t.userId,t.comicId]}),foreignKey({columns:[t.userId,t.comicId],foreignColumns:[userComics.userId,userComics.comicId]}).onDelete("cascade"),check("whole_comic_progress_pages",sql`${t.pages} BETWEEN 0 AND 100000`),check("whole_comic_progress_revision",sql`${t.revision}>0`)]);

// Additive reader model. SQL 0058 additionally enforces immutable pages and
// a deferred position constraint so reorder remains an atomic permutation.
export const readerEditions = pgTable('reader_editions', {
 id:uuid('id').primaryKey(),comicId:integer('comic_id').notNull().references(()=>comics.id),
 chapterId:integer('chapter_id').references(()=>chapters.id),legacyPageMap:jsonb('legacy_page_map'),
 state:text('state').notNull().default('DRAFT'),revision:integer('revision').notNull().default(1),
 manifestSha:text('manifest_sha'),createdBy:integer('created_by').notNull().references(()=>users.id),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[unique().on(t.comicId,t.id)]);
export const readerPages = pgTable('reader_pages', {
 id:uuid('id').primaryKey(),editionId:uuid('edition_id').notNull().references(()=>readerEditions.id),
 logicalPageId:uuid('logical_page_id').notNull().defaultRandom(),
 position:integer('position').notNull(),filename:text('filename').notNull(),status:text('status').notNull().default('PENDING'),
 storageId:text('storage_id'),
 thumbnailKey:text('thumbnail_key'),thumbnailVersionId:text('thumbnail_version_id'),
 thumbnailSha256:text('thumbnail_sha256'),thumbnailBytes:integer('thumbnail_bytes'),
 assetKey:text('asset_key'),versionId:text('version_id'),sha256:text('sha256'),bytes:integer('bytes'),
 width:integer('width'),height:integer('height'),mime:text('mime'),
},t=>[unique().on(t.editionId,t.id),unique().on(t.editionId,t.position)]);
// MEDIA-STORAGE-05A1: additive foundation; SQL 0065 also owns immutable
// triggers and the active-pointer transition guard. No runtime use yet.
export const mediaContents = pgTable('media_contents', {
 id:uuid('id').primaryKey(),sha256:text('sha256').notNull(),bytes:integer('bytes').notNull(),
 mime:text('mime').notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[unique().on(t.id,t.sha256,t.bytes,t.mime),
 check('media_contents_sha256_check',sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
 check('media_contents_bytes_check',sql`${t.bytes} BETWEEN 1 AND 12582912`),
 check('media_contents_mime_check',sql`${t.mime} IN ('image/jpeg','image/png','image/webp')`)]);
export const mediaPlacements = pgTable('media_placements', {
 id:uuid('id').primaryKey(),contentId:uuid('content_id').notNull(),storageId:text('storage_id').notNull(),
 objectKey:text('object_key').notNull(),versionId:text('version_id').notNull(),sha256:text('sha256').notNull(),
 bytes:integer('bytes').notNull(),mime:text('mime').notNull(),
 verifiedAt:timestamp('verified_at',{withTimezone:true}).notNull(),verificationId:uuid('verification_id').notNull().unique(),
},t=>[unique().on(t.contentId,t.id),unique().on(t.storageId,t.objectKey,t.versionId),
 foreignKey({columns:[t.contentId,t.sha256,t.bytes,t.mime],foreignColumns:[mediaContents.id,mediaContents.sha256,mediaContents.bytes,mediaContents.mime]}),
 check('media_placements_storage_id_check',sql`${t.storageId} ~ '^[a-z][a-z0-9-]{0,62}$' AND ${t.storageId} <> 'reader-local-test-db'`),
 check('media_placements_object_key_check',sql`octet_length(${t.objectKey}) BETWEEN 1 AND 512 AND ${t.objectKey} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(/[A-Za-z0-9][A-Za-z0-9._-]{0,127})*$'`),
 check('media_placements_version_id_check',sql`octet_length(${t.versionId}) BETWEEN 1 AND 2048 AND ${t.versionId} <> 'null' AND ${t.versionId} !~ '[[:cntrl:]]'`)]);
export const mediaActivePlacements = pgTable('media_active_placements', {
 contentId:uuid('content_id').primaryKey().references(()=>mediaContents.id),placementId:uuid('placement_id').notNull(),
 revision:integer('revision').notNull().default(1),
},t=>[foreignKey({columns:[t.contentId,t.placementId],foreignColumns:[mediaPlacements.contentId,mediaPlacements.id]}),
 check('media_active_placements_revision_check',sql`${t.revision}>0`)]);
// 05A2A: frozen provider-backed variants, source is historical evidence only.
export const readerPageMediaBindings=pgTable('reader_page_media_bindings',{
 pageId:uuid('page_id').notNull(),editionId:uuid('edition_id').notNull(),variant:text('variant').notNull(),
 contentId:uuid('content_id').notNull().references(()=>mediaActivePlacements.contentId),
 originPlacementId:uuid('origin_placement_id').notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.pageId,t.variant]}),
 foreignKey({columns:[t.editionId,t.pageId],foreignColumns:[readerPages.editionId,readerPages.id]}),
 foreignKey({columns:[t.contentId,t.originPlacementId],foreignColumns:[mediaPlacements.contentId,mediaPlacements.id]}),
 index('reader_page_media_bindings_content_idx').on(t.contentId),
 check('reader_page_media_bindings_variant_check',sql`${t.variant} IN ('FULL','THUMB')`)]);
export const readerUploadSessions=pgTable('reader_upload_sessions',{
 id:uuid('id').primaryKey(),editionId:uuid('edition_id').notNull().references(()=>readerEditions.id),
 userId:integer('user_id').notNull().references(()=>users.id),requestId:uuid('request_id').notNull(),requestSha:text('request_sha').notNull(),
 expiresAt:timestamp('expires_at',{withTimezone:true}).notNull().default(sql`now()+interval '24 hours'`),
},t=>[unique().on(t.userId,t.requestId)]);
export const readerProgress=pgTable('reader_progress',{
 eventWindowAt:timestamp('event_window_at',{withTimezone:true}).notNull().defaultNow(),eventCount:integer('event_count').notNull().default(0),
 userId:integer('user_id').notNull().references(()=>users.id),editionId:uuid('edition_id').notNull().references(()=>readerEditions.id),
 completed:integer('completed').notNull().default(0),revision:integer('revision').notNull().default(0),
 baselineRevision:bigint('baseline_revision',{mode:'bigint'}).default(sql`0`),baselineOrigin:text('baseline_origin').notNull().default('V1_OBSERVED'),
 updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.userId,t.editionId]})]);
export const readerCursors=pgTable('reader_cursors',{
 userId:integer('user_id').notNull(),editionId:uuid('edition_id').notNull(),pageId:uuid('page_id').notNull(),
 pageOffset:real('page_offset').notNull(),mode:text('mode').notNull(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.userId,t.editionId]}),foreignKey({columns:[t.userId,t.editionId],foreignColumns:[readerProgress.userId,readerProgress.editionId]}),foreignKey({columns:[t.editionId,t.pageId],foreignColumns:[readerPages.editionId,readerPages.id]})]);
export const readerEventReceipts=pgTable('reader_event_receipts',{
 userId:integer('user_id').notNull(),editionId:uuid('edition_id').notNull(),eventId:uuid('event_id').notNull(),payloadSha:text('payload_sha').notNull(),
 result:jsonb('result').notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.userId,t.editionId,t.eventId]}),foreignKey({columns:[t.userId,t.editionId],foreignColumns:[readerProgress.userId,readerProgress.editionId]})]);

export const readerCanonicalRevisions=pgTable('reader_canonical_revisions',{userId:integer('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),comicId:integer('comic_id').notNull().references(()=>comics.id,{onDelete:'cascade'}),revision:bigint('revision',{mode:'bigint'}).notNull().default(sql`0`)},t=>[primaryKey({columns:[t.userId,t.comicId]})]);

// PERSONAL-SPACE: optional self-managed data, independent of canonical reading registers.
export const readerProfiles = pgTable('reader_profiles', {
 userId: integer('user_id').primaryKey().references(()=>users.id,{onDelete:'cascade'}),
 bio: varchar('bio',{length:280}).notNull().default(''),
 revision: integer('revision').notNull().default(0),
 updatedAt: timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[check('reader_profiles_revision_check',sql`${t.revision}>=0`)]);
export const readerProfileGenres = pgTable('reader_profile_genres', {
 userId: integer('user_id').notNull().references(()=>readerProfiles.userId,{onDelete:'cascade'}),
 genreId: integer('genre_id').notNull().references(()=>genres.id,{onDelete:'cascade'}),
},t=>[primaryKey({columns:[t.userId,t.genreId]})]);
export const readerFavorites = pgTable('reader_favorites', {
 userId: integer('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),
 comicId: integer('comic_id').notNull().references(()=>comics.id,{onDelete:'cascade'}),
 createdAt: timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.userId,t.comicId]})]);

export const achievementDefinitions=pgTable('achievement_definitions',{
 id:serial('id').primaryKey(),requestId:uuid('request_id').notNull().unique(),title:varchar('title',{length:80}).notNull(),description:varchar('description',{length:320}).notNull(),icon:text('icon').notNull(),rule:text('rule').notNull(),threshold:integer('threshold').notNull(),comicId:integer('comic_id').references(()=>comics.id),state:text('state').notNull().default('DRAFT'),revision:integer('revision').notNull().default(1),createdBy:integer('created_by').references(()=>users.id),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[check('achievement_definitions_title_check',sql`length(btrim(${t.title}))>0`),check('achievement_definitions_icon_check',sql`${t.icon} IN ('book','star','leaf','tea')`),check('achievement_definitions_rule_check',sql`${t.rule} IN ('CHAPTERS','WORKS','STREAK','BOOK','MANUAL')`),check('achievement_definitions_threshold_check',sql`${t.threshold} BETWEEN 1 AND 100000`),check('achievement_definitions_state_check',sql`${t.state} IN ('DRAFT','PUBLISHED','ARCHIVED')`),check('achievement_definitions_revision_check',sql`${t.revision}>0`),check('achievement_definitions_check',sql`(${t.rule}='BOOK' AND ${t.comicId} IS NOT NULL AND ${t.threshold}=1) OR (${t.rule}<>'BOOK' AND ${t.comicId} IS NULL)`),check('achievement_definitions_check1',sql`${t.rule}<>'MANUAL' OR ${t.threshold}=1`)]);
export const achievementGrants=pgTable('achievement_grants',{
 userId:integer('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),achievementId:integer('achievement_id').notNull().references(()=>achievementDefinitions.id),earnedAt:timestamp('earned_at',{withTimezone:true}).notNull().defaultNow(),origin:text('origin').notNull(),revokedAt:timestamp('revoked_at',{withTimezone:true}),reason:varchar('reason',{length:240}).notNull().default(''),
},t=>[primaryKey({columns:[t.userId,t.achievementId]}),check('achievement_grants_origin_check',sql`${t.origin} IN ('AUTO','MANUAL')`)]);
export const achievementEvents=pgTable('achievement_events',{
 id:bigserial('id',{mode:'number'}).primaryKey(),achievementId:integer('achievement_id').notNull().references(()=>achievementDefinitions.id),actorUserId:integer('actor_user_id').references(()=>users.id),targetUserId:integer('target_user_id').references(()=>users.id),action:text('action').notNull(),reason:varchar('reason',{length:240}).notNull().default(''),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[index('achievement_events_definition_idx').on(t.achievementId,t.id.desc()),check('achievement_events_action_check',sql`${t.action} IN ('CREATED','UPDATED','PUBLISHED','ARCHIVED','AUTO_GRANTED','MANUAL_GRANTED','REVOKED','RESTORED')`)]);

export const readerAnnotations=pgTable('reader_annotations',{userId:integer('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),editionId:uuid('edition_id').notNull(),pageId:uuid('page_id').notNull(),body:varchar('body',{length:1000}).notNull().default(''),bookmarked:boolean('bookmarked').notNull().default(false),revision:integer('revision').notNull(),requestId:uuid('request_id').notNull(),requestSha:varchar('request_sha',{length:64}).notNull(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()},t=>[primaryKey({columns:[t.userId,t.editionId,t.pageId]}),foreignKey({columns:[t.editionId,t.pageId],foreignColumns:[readerPages.editionId,readerPages.id]}).onDelete('cascade'),check('reader_annotations_revision_check',sql`${t.revision}>0`)]);

export const siteVisuals=pgTable('site_visuals',{
 key:text('key').primaryKey(),desktop:text('desktop'),mobile:text('mobile'),revision:integer('revision').notNull().default(1),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
});
export const comicMobileArt=pgTable('comic_mobile_art',{
 comicId:integer('comic_id').primaryKey().references(()=>comics.id,{onDelete:'cascade'}),coverMobile:text('cover_mobile'),bannerMobile:text('banner_mobile'),revision:integer('revision').notNull().default(1),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
});

// Cosmetic grants are independent of beta participation and application access policy.
export const cosmeticMedia=pgTable('cosmetic_media',{
 id:uuid('id').primaryKey(),kind:text('kind').notNull(),filename:text('filename').notNull().unique(),sha256:text('sha256').notNull(),bytes:integer('bytes').notNull(),width:integer('width').notNull(),height:integer('height').notNull(),createdBy:integer('created_by').references(()=>users.id,{onDelete:'set null'}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
});
export const cosmeticFrames=pgTable('cosmetic_frames',{
 id:serial('id').primaryKey(),legacyKey:text('legacy_key').unique(),requestId:uuid('request_id').notNull().unique(),title:varchar('title',{length:80}).notNull(),description:varchar('description',{length:500}).notNull().default(''),adminNote:varchar('admin_note',{length:2000}).notNull().default(''),mediaId:uuid('media_id').references(()=>cosmeticMedia.id),state:text('state').notNull().default('DRAFT'),publicEnabled:boolean('public_enabled').notNull().default(false),revision:integer('revision').notNull().default(1),createdBy:integer('created_by').references(()=>users.id,{onDelete:'set null'}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
});
export const cosmeticFrameSources=pgTable('cosmetic_frame_sources',{
 id:bigserial('id',{mode:'number'}).primaryKey(),userId:integer('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),frameId:integer('frame_id').notNull().references(()=>cosmeticFrames.id),kind:text('kind').notNull(),sourceKey:text('source_key').notNull(),grantedAt:timestamp('granted_at',{withTimezone:true}).notNull().defaultNow(),revokedAt:timestamp('revoked_at',{withTimezone:true}),
},t=>[unique().on(t.userId,t.frameId,t.kind,t.sourceKey)]);
export const cosmeticFrameEvents=pgTable('cosmetic_frame_events',{
 id:bigserial('id',{mode:'number'}).primaryKey(),frameId:integer('frame_id').notNull().references(()=>cosmeticFrames.id),sourceId:bigint('source_id',{mode:'number'}).references(()=>cosmeticFrameSources.id,{onDelete:'set null'}),actorUserId:integer('actor_user_id').references(()=>users.id,{onDelete:'set null'}),targetUserId:integer('target_user_id').references(()=>users.id,{onDelete:'set null'}),action:text('action').notNull(),reason:varchar('reason',{length:240}).notNull().default(''),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
});
export const achievementCosmetics=pgTable('achievement_cosmetics',{
 achievementId:integer('achievement_id').primaryKey().references(()=>achievementDefinitions.id),imageId:uuid('image_id').references(()=>cosmeticMedia.id),category:varchar('category',{length:80}).notNull().default(''),rarity:varchar('rarity',{length:40}).notNull().default('Обычная'),revision:integer('revision').notNull().default(1),
});
export const achievementFrameRewards=pgTable('achievement_frame_rewards',{
 achievementId:integer('achievement_id').notNull().references(()=>achievementDefinitions.id),frameId:integer('frame_id').notNull().references(()=>cosmeticFrames.id),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.achievementId,t.frameId]})]);
export const cosmeticProgressQueue=pgTable('cosmetic_progress_queue',{
 userId:integer('user_id').primaryKey().references(()=>users.id,{onDelete:'cascade'}),version:bigint('version',{mode:'number'}).notNull().default(1),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
});

// Append-only public design snapshots; administrative notes never enter this history.
export const cosmeticFrameVersions=pgTable('cosmetic_frame_versions',{
 frameId:integer('frame_id').notNull().references(()=>cosmeticFrames.id),revision:integer('revision').notNull(),title:varchar('title',{length:80}).notNull(),description:varchar('description',{length:500}).notNull(),mediaId:uuid('media_id').references(()=>cosmeticMedia.id),legacyKey:text('legacy_key'),actorUserId:integer('actor_user_id').references(()=>users.id,{onDelete:'set null'}),reason:varchar('reason',{length:240}).notNull(),operation:text('operation').notNull(),restoredFrom:integer('restored_from'),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.frameId,t.revision]})]);
