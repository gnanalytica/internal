import { relations, sql } from "drizzle-orm";
import type { CycleCadence } from "@/lib/cycle-cadence";
import type { CycleSchedule } from "@/lib/cycle-schedule";
import type { ContentDetails } from "@/lib/marketing";
import type { PricingModel } from "@/lib/pricing";
import type { StrategyModel } from "@/lib/strategy";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Schema for the combined Notion + Linear workspace (v1 "thin slice of both").
 * Statuses and priorities are stored as plain text and validated in the app
 * (see src/lib/constants.ts) to keep the schema simple for v1.
 */

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  slackWebhookUrl: text("slack_webhook_url"),
  githubRepo: text("github_repo"), // "owner/repo"
  githubToken: text("github_token"),
  // Company-level "focus this quarter" bets shown on the Overview home.
  bets: jsonb("bets").$type<string[] | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    // Tailwind-ish color token used to render the avatar fallback.
    avatarColor: text("avatar_color").notNull().default("#6366f1"),
    // The Slack member id (U…) this person acts as from Slack. Matched by email
    // on their first Slack interaction, or linked in Settings › Slack. See
    // src/lib/slack/users.ts.
    slackUserId: text("slack_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // Nulls never collide, so unlinked people are unaffected.
  (t) => [uniqueIndex("users_slack_user_id_idx").on(t.slackUserId)],
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("member"), // member | admin (access)
    // HR / directory fields (the People & HR home).
    title: text("title"), // job title, e.g. "Full-stack Engineer"
    entity: text("entity").notNull().default("Global"), // India | Netherlands | Global
    employment: text("employment").notNull().default("employee"), // employee | contractor
    startDate: timestamp("start_date", { withTimezone: true }),
    managerId: uuid("manager_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // Short prefix used in issue identifiers, e.g. "ENG" -> ENG-12.
    key: text("key").notNull(),
    description: text("description"),
    // Public-facing one-liner (from the marketing site), shown on the Overview.
    tagline: text("tagline"),
    // Live product URL, e.g. https://valytica.gnanalytica.com.
    url: text("url"),
    color: text("color").notNull().default("#6366f1"),
    // Which department modules are enabled for this project. null = the
    // default-on baseline (see src/lib/departments.ts); an explicit array
    // restricts to those slugs.
    enabledDepartments: jsonb("enabled_departments").$type<string[] | null>(),
    // 'project' = an app we ship (gets departments + CRM);
    // 'operation' = internal / back-office (no departments, no CRM).
    kind: text("kind").$type<"project" | "operation">().notNull().default("project"),
    // Confidential projects (e.g. Finance, People & HR) are visible to admins
    // (founders) only — enforced server-side and hidden from the nav.
    confidential: boolean("confidential").notNull().default(false),
    // Per-segment pricing model — the product's unit economics. Shape is
    // defined once in src/lib/pricing.ts. null = not set yet.
    pricingModel: jsonb("pricing_model").$type<PricingModel | null>(),
    // Strategy surface model (vision, stages, FDV signals, initiatives, …).
    // Shape is defined once in src/lib/strategy.ts. null = guided empty state.
    strategyModel: jsonb("strategy_model").$type<StrategyModel | null>(),
    // Repeating ceremonies stamped into every cycle (planning, standup, retro).
    // Shape is defined once in src/lib/cycle-cadence.ts. null = no cadence.
    cycleCadence: jsonb("cycle_cadence").$type<CycleCadence | null>(),
    // How long a cycle runs and when it starts; when enabled the project keeps its
    // current + upcoming cycles created. Shape is in src/lib/cycle-schedule.ts.
    cycleSchedule: jsonb("cycle_schedule").$type<CycleSchedule | null>(),
    // Builder hat: the person who owns making this product work. null = open seat.
    ownerId: uuid("owner_id").references(() => users.id, {
      onDelete: "set null",
    }),
    // Strategist hat: per-product strategy delegate. null = the founders (admins).
    strategistId: uuid("strategist_id").references(() => users.id, {
      onDelete: "set null",
    }),
    startDate: timestamp("start_date", { withTimezone: true }),
    targetDate: timestamp("target_date", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("projects_workspace_key_idx").on(t.workspaceId, t.key)],
);

export const labels = pgTable("labels", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  color: text("color").notNull().default("#a1a1aa"),
});

/** Time-boxed iterations (Linear-style cycles / sprints). */
export const cycles = pgTable(
  "cycles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // Cycles are project-scoped: planning + daily standups happen per project.
    // The company-wide "Weekly" is a rollup view, not a separate cadence.
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    number: integer("number").notNull(),
    startDate: timestamp("start_date", { withTimezone: true }).notNull(),
    endDate: timestamp("end_date", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("cycles_workspace_idx").on(t.workspaceId),
    index("cycles_project_idx").on(t.projectId),
  ],
);

export const issues = pgTable(
  "issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    cycleId: uuid("cycle_id").references(() => cycles.id, {
      onDelete: "set null",
    }),
    featureId: uuid("feature_id").references(() => features.id, {
      onDelete: "set null",
    }),
    // Direct milestone link, used when a task rolls up to a milestone without a
    // feature (Milestone → Task). When featureId is set, the feature's milestone
    // takes precedence for display.
    milestoneId: uuid("milestone_id").references(() => milestones.id, {
      onDelete: "set null",
    }),
    // Self-reference for sub-issues; null = top-level issue.
    parentId: uuid("parent_id"),
    // Per-project incrementing number, combined with project key for display.
    number: integer("number").notNull(),
    title: text("title").notNull(),
    // Functional category — a task isn't only engineering. See ISSUE_TYPES.
    type: text("type").notNull().default("engineering"),
    // TipTap JSON document for the issue description.
    description: jsonb("description"),
    status: text("status").notNull().default("backlog"),
    priority: text("priority").notNull().default("none"),
    assigneeId: uuid("assignee_id").references(() => users.id, {
      onDelete: "set null",
    }),
    creatorId: uuid("creator_id").references(() => users.id, {
      onDelete: "set null",
    }),
    // Fractional sort key for ordering within a board column / list.
    sortKey: text("sort_key").notNull().default("a0"),
    startDate: timestamp("start_date", { withTimezone: true }),
    dueDate: timestamp("due_date", { withTimezone: true }),
    estimate: integer("estimate"),
    // Points of the estimate already done, for credit before the task is Done
    // (0..estimate; null = none). Rollover credits it to the old cycle and
    // carries only the rest (see lib/cycle-rollover).
    pointsDone: integer("points_done"),
    githubUrl: text("github_url"),
    githubNumber: integer("github_number"),
    // Provenance for issues created by an integration rather than a human.
    // The (workspace, source, id) triple is unique, which is what makes
    // `POST /api/v1/issues` idempotent: a retried create after a timed-out but
    // successful first attempt returns the original issue instead of a
    // duplicate. `externalUrl` links back to the record in the source system.
    externalSource: text("external_source"), // e.g. "standup-ai"
    externalId: text("external_id"), // the source system's own record id
    externalUrl: text("external_url"), // deep link back to the source
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("issues_workspace_idx").on(t.workspaceId),
    index("issues_status_idx").on(t.workspaceId, t.status),
    uniqueIndex("issues_project_number_idx").on(t.projectId, t.number),
    // Integrations poll for "what changed since I last looked". Without this
    // they fall back to one GET per open issue per pass.
    index("issues_ws_updated_idx").on(t.workspaceId, t.updatedAt),
    uniqueIndex("issues_external_idx").on(t.workspaceId, t.externalSource, t.externalId),
  ],
);

export const issueLabels = pgTable(
  "issue_labels",
  {
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    labelId: uuid("label_id")
      .notNull()
      .references(() => labels.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.labelId] })],
);

/**
 * Multiple assignees per issue. `issues.assigneeId` is kept as the primary/lead
 * assignee (drives grouping, sort, board avatar); this table holds the full set
 * (including the primary).
 */
export const issueAssignees = pgTable(
  "issue_assignees",
  {
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.userId] })],
);

export const issueAssigneesRelations = relations(issueAssignees, ({ one }) => ({
  issue: one(issues, { fields: [issueAssignees.issueId], references: [issues.id] }),
  user: one(users, { fields: [issueAssignees.userId], references: [users.id] }),
}));

export const pages = pgTable(
  "pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // null = company wiki (handbook/SOPs/entity refs); set = that project's Docs.
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    parentId: uuid("parent_id"),
    title: text("title").notNull().default("Untitled"),
    icon: text("icon").notNull().default("📄"),
    // TipTap JSON document for the page body.
    content: jsonb("content"),
    // Plain-text extraction of `content` for full-text search.
    contentText: text("content_text").notNull().default(""),
    // Fractional sort key for ordering siblings in the page tree.
    position: text("position").notNull().default("a0"),
    creatorId: uuid("creator_id").references(() => users.id, {
      onDelete: "set null",
    }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("pages_workspace_parent_idx").on(t.workspaceId, t.parentId)],
);

/** Bidirectional links between an issue and a page. */
export const issuePageLinks = pgTable(
  "issue_page_links",
  {
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.pageId] })],
);

/** A user-defined database (Notion-style). */
export const databases = pgTable("databases", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("Untitled database"),
  icon: text("icon").notNull().default("🗃️"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A column/property of a database. */
export const databaseFields = pgTable(
  "database_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    databaseId: uuid("database_id")
      .notNull()
      .references(() => databases.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").notNull().default("text"), // text|number|select|checkbox|date|relation|rollup
    options: jsonb("options"), // for select: [{ label, color }]
    // For relation fields: the database whose rows this field links to.
    relationDatabaseId: uuid("relation_database_id"),
    // For rollup fields: { relationFieldId, targetFieldId, fn }.
    config: jsonb("config"),
    // Column width in px for the table view (null = default).
    width: integer("width"),
    position: text("position").notNull().default("a0"),
  },
  (t) => [index("database_fields_db_idx").on(t.databaseId)],
);

/** A row of a database; cell values stored as { [fieldId]: value }. */
export const databaseRows = pgTable(
  "database_rows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    databaseId: uuid("database_id")
      .notNull()
      .references(() => databases.id, { onDelete: "cascade" }),
    values: jsonb("values").notNull().default({}),
    position: text("position").notNull().default("a0"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("database_rows_db_idx").on(t.databaseId)],
);

/** Comments on an issue. */
export const comments = pgTable(
  "comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("comments_issue_idx").on(t.issueId)],
);

/** Activity log of issue events (status/assignee/etc. changes). */
export const activity = pgTable(
  "activity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    type: text("type").notNull(), // created | status | assignee | priority | title
    data: jsonb("data"), // { from, to }
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("activity_issue_idx").on(t.issueId)],
);

/** Per-user inbox notifications (assignment, comments). */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    type: text("type").notNull(), // assigned | commented | mentioned | status
    issueId: uuid("issue_id").references(() => issues.id, { onDelete: "cascade" }),
    // Page and project events (doc comments, status updates) had nowhere to
    // point before.
    pageId: uuid("page_id").references(() => pages.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    // A relative link for events about things that aren't rows here, such as
    // a prospect in the sheet ("/prospects?rec=valuer:IBBI/…"). Wins over the
    // ids above when set.
    href: text("href"),
    title: text("title").notNull(),
    body: text("body"),
    read: timestamp("read", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("notifications_user_idx").on(t.workspaceId, t.userId),
  ],
);

/** File attachments on issues (stored in Vercel Blob). */
export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    uploaderId: uuid("uploader_id").references(() => users.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    contentType: text("content_type"),
    size: integer("size").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("attachments_issue_idx").on(t.issueId)],
);

/** Directed relations between issues (blocks / related / duplicate). */
export const issueRelations = pgTable(
  "issue_relations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    relatedIssueId: uuid("related_issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // blocks | related | duplicate
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("issue_relations_issue_idx").on(t.issueId)],
);

/**
 * Cross-entity references extracted from rich-text bodies (the "graph" that
 * ties docs and work together). A reference points FROM a body (issue or page)
 * TO an entity (issue, page, or project).
 */
export const references = pgTable(
  "references",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    sourceType: text("source_type").notNull(), // issue | page
    sourceId: uuid("source_id").notNull(),
    targetType: text("target_type").notNull(), // issue | page | project
    targetId: uuid("target_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("references_unique_idx").on(
      t.sourceType,
      t.sourceId,
      t.targetType,
      t.targetId,
    ),
    index("references_target_idx").on(t.workspaceId, t.targetType, t.targetId),
    index("references_source_idx").on(t.sourceType, t.sourceId),
  ],
);

/** Linear-style project status updates (on track / at risk / off track). */
export const projectStatusUpdates = pgTable(
  "project_status_updates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    health: text("health").notNull(), // on_track | at_risk | off_track
    body: text("body").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("project_status_updates_project_idx").on(t.projectId)],
);

/** Workspace API keys for programmatic + AI-agent access. */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    keyPrefix: text("key_prefix").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    // "key": made by an admin in Settings for an integration — acts with admin
    // rights, as keys always have. "app": minted when a person signs in to the
    // mobile app — acts with that person's own, current workspace role.
    kind: text("kind").notNull().default("key"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("api_keys_workspace_idx").on(t.workspaceId)],
);

/** Outbound webhooks for workspace events. */
/**
 * Short-lived OAuth authorization codes for the "Connect" flow.
 *
 * Stored (hashed, never plaintext) rather than signed-and-stateless because an
 * authorization code MUST be single-use: it travels in a URL, so it can land in
 * browser history, a Referer header or a proxy log. `usedAt` is what makes a
 * replay a no-op — a stateless token could be redeemed twice and mint a second
 * API key.
 */
export const oauthCodes = pgTable(
  "oauth_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    codeHash: text("code_hash").notNull().unique(),
    clientId: text("client_id").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // Who approved the connection — becomes the API key's `createdBy`, so the
    // audit trail says a person authorised this, not "the integration".
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    // PKCE (S256) challenge, for public clients that cannot keep a secret.
    codeChallenge: text("code_challenge"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("oauth_codes_expires_idx").on(t.expiresAt)],
);

export const webhooks = pgTable(
  "webhooks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    secret: text("secret").notNull(),
    events: jsonb("events").notNull(), // string[] of event names, or ["*"]
    active: boolean("active").notNull().default(true),
    lastStatus: integer("last_status"),
    lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("webhooks_workspace_idx").on(t.workspaceId)],
);

/**
 * Which Slack channel hears about which events: one row per channel and scope.
 * `projectId` null means every project. `events` are ids from
 * src/lib/slack/events.ts; `filters` narrows some of them (e.g. prospects only
 * from "Demo done" on).
 */
export const slackChannelRules = pgTable(
  "slack_channel_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    slackChannelId: text("slack_channel_id").notNull(),
    // As it read when the rule was saved, for display; Slack's id is the key.
    slackChannelName: text("slack_channel_name").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    events: text("events").array().notNull().default(sql`'{}'::text[]`),
    filters: jsonb("filters").$type<{ minProspectStage?: string }>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("slack_channel_rules_ws_idx").on(t.workspaceId)],
);

/**
 * The Slack thread an app record was first announced in, per channel, so later
 * events for the same record reply in that thread (as Linear does). `recordId`
 * is text because prospects live in the sheet as "<kind>:<id>", not as uuids.
 */
export const slackThreads = pgTable(
  "slack_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    recordType: text("record_type").notNull(), // issue | prospect | deal | ticket | feedback | content
    recordId: text("record_id").notNull(),
    slackChannelId: text("slack_channel_id").notNull(),
    slackThreadTs: text("slack_thread_ts").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("slack_threads_record_channel_idx").on(t.recordType, t.recordId, t.slackChannelId),
    // Reverse lookup for thread sync: which record is this Slack thread about?
    index("slack_threads_channel_ts_idx").on(t.slackChannelId, t.slackThreadTs),
  ],
);

/**
 * Task comments that came from a reply in a linked Slack thread. Kept beside
 * `comments` rather than as columns on it, so reading comments never depends
 * on this table existing. It marks the comment as Slack's (so it isn't echoed
 * back into the thread it came from), dedupes a redelivered message (one row
 * per message and task), and — when the Slack author isn't linked to an app
 * user, so `comments.author_id` is null — keeps the name shown as
 * "Name via Slack".
 */
export const slackComments = pgTable(
  "slack_comments",
  {
    commentId: uuid("comment_id")
      .primaryKey()
      .references(() => comments.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    slackChannelId: text("slack_channel_id").notNull(),
    slackThreadTs: text("slack_thread_ts").notNull(),
    slackTs: text("slack_ts").notNull(),
    slackUserId: text("slack_user_id"),
    // The Slack display name, for comments whose author isn't linked.
    authorName: text("author_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("slack_comments_message_issue_idx").on(t.slackChannelId, t.slackTs, t.issueId)],
);

/** Named, workspace-shared issue views (filters + sort + grouping + layout). */
export const savedViews = pgTable(
  "saved_views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    config: jsonb("config").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("saved_views_workspace_idx").on(t.workspaceId)],
);

/** Per-user favorites (issues, pages, projects). */
export const favorites = pgTable(
  "favorites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // issue | page | project
    targetId: uuid("target_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("favorites_unique_idx").on(t.userId, t.kind, t.targetId),
    index("favorites_user_idx").on(t.workspaceId, t.userId),
  ],
);

/**
 * Who wants to hear about a thing.
 *
 * Distinct from `favorites`, which is bookmarking: a favourite puts something
 * in your sidebar, a subscription puts it in your inbox. Kept as its own table
 * so following a task you don't own doesn't also clutter your shortcuts.
 */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // issue | page | project
    targetId: uuid("target_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("subscriptions_unique_idx").on(t.userId, t.kind, t.targetId),
    // The hot path: "who should hear about this thing".
    index("subscriptions_target_idx").on(t.workspaceId, t.kind, t.targetId),
  ],
);

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  user: one(users, { fields: [subscriptions.userId], references: [users.id] }),
}));

/** Emoji reactions on comments. */
export const commentReactions = pgTable(
  "comment_reactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    commentId: uuid("comment_id")
      .notNull()
      .references(() => comments.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("comment_reactions_unique_idx").on(t.commentId, t.userId, t.emoji),
    index("comment_reactions_comment_idx").on(t.commentId),
  ],
);

/**
 * ---- Page collaboration (Notion parity, sub-projects B/C/D) ----
 *
 * Comments, version history and live presence on wiki/doc pages. Kept in
 * page-specific tables (issue `comments` stays untouched) so FKs stay honest;
 * generalizing across issues + pages is a "revisit when it hurts" seam.
 */

/** Threaded comments on a page, optionally anchored to an editor block. */
export const pageComments = pgTable(
  "page_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    // Self-reference for one level of threading (replies can't have replies).
    parentId: uuid("parent_id"),
    // The editor block's data-block-id this comment anchors to; null = page-level.
    blockId: text("block_id"),
    authorId: uuid("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    body: text("body").notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("page_comments_page_idx").on(t.pageId),
    index("page_comments_page_block_idx").on(t.pageId, t.blockId),
  ],
);

/** Emoji reactions on a page comment (mirrors comment_reactions). */
export const pageCommentReactions = pgTable(
  "page_comment_reactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pageCommentId: uuid("page_comment_id")
      .notNull()
      .references(() => pageComments.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("page_comment_reactions_unique_idx").on(
      t.pageCommentId,
      t.userId,
      t.emoji,
    ),
    index("page_comment_reactions_comment_idx").on(t.pageCommentId),
  ],
);

/** Point-in-time snapshots of a page's title + body for version history. */
export const pageVersions = pgTable(
  "page_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    content: jsonb("content"),
    authorId: uuid("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    cause: text("cause").notNull().default("auto"), // auto | restore
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("page_versions_page_idx").on(t.pageId, t.createdAt)],
);

/** Live presence: who's viewing a page and which block they're on. */
export const pagePresence = pgTable(
  "page_presence",
  {
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockId: text("block_id"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.userId] }),
    index("page_presence_page_idx").on(t.pageId, t.lastSeenAt),
  ],
);

// ---- Relations (for drizzle query API) ----

export const workspacesRelations = relations(workspaces, ({ many }) => ({
  members: many(workspaceMembers),
  projects: many(projects),
  issues: many(issues),
  pages: many(pages),
  labels: many(labels),
}));

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(workspaceMembers),
  assignedIssues: many(issues),
}));

export const cyclesRelations = relations(cycles, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [cycles.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, {
    fields: [cycles.projectId],
    references: [projects.id],
  }),
  issues: many(issues),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [projects.workspaceId],
    references: [workspaces.id],
  }),
  owner: one(users, {
    fields: [projects.ownerId],
    references: [users.id],
  }),
  issues: many(issues),
  cycles: many(cycles),
  pages: many(pages),
}));

export const issuesRelations = relations(issues, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [issues.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, {
    fields: [issues.projectId],
    references: [projects.id],
  }),
  cycle: one(cycles, {
    fields: [issues.cycleId],
    references: [cycles.id],
  }),
  feature: one(features, {
    fields: [issues.featureId],
    references: [features.id],
  }),
  milestone: one(milestones, {
    fields: [issues.milestoneId],
    references: [milestones.id],
  }),
  assignee: one(users, {
    fields: [issues.assigneeId],
    references: [users.id],
  }),
  creator: one(users, {
    fields: [issues.creatorId],
    references: [users.id],
  }),
  parent: one(issues, {
    fields: [issues.parentId],
    references: [issues.id],
    relationName: "issue_subissues",
  }),
  subIssues: many(issues, { relationName: "issue_subissues" }),
  labels: many(issueLabels),
  assignees: many(issueAssignees),
  pageLinks: many(issuePageLinks),
  comments: many(comments),
  activity: many(activity),
  attachments: many(attachments),
}));

export const databasesRelations = relations(databases, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [databases.workspaceId],
    references: [workspaces.id],
  }),
  fields: many(databaseFields),
  rows: many(databaseRows),
}));

export const databaseFieldsRelations = relations(databaseFields, ({ one }) => ({
  database: one(databases, {
    fields: [databaseFields.databaseId],
    references: [databases.id],
  }),
}));

export const databaseRowsRelations = relations(databaseRows, ({ one }) => ({
  database: one(databases, {
    fields: [databaseRows.databaseId],
    references: [databases.id],
  }),
}));

export const commentsRelations = relations(comments, ({ one, many }) => ({
  issue: one(issues, { fields: [comments.issueId], references: [issues.id] }),
  author: one(users, { fields: [comments.authorId], references: [users.id] }),
  reactions: many(commentReactions),
}));

export const commentReactionsRelations = relations(commentReactions, ({ one }) => ({
  comment: one(comments, {
    fields: [commentReactions.commentId],
    references: [comments.id],
  }),
  user: one(users, { fields: [commentReactions.userId], references: [users.id] }),
}));

export const pageCommentsRelations = relations(pageComments, ({ one, many }) => ({
  page: one(pages, { fields: [pageComments.pageId], references: [pages.id] }),
  author: one(users, { fields: [pageComments.authorId], references: [users.id] }),
  parent: one(pageComments, {
    fields: [pageComments.parentId],
    references: [pageComments.id],
    relationName: "page_comment_replies",
  }),
  replies: many(pageComments, { relationName: "page_comment_replies" }),
  reactions: many(pageCommentReactions),
}));

export const pageCommentReactionsRelations = relations(
  pageCommentReactions,
  ({ one }) => ({
    comment: one(pageComments, {
      fields: [pageCommentReactions.pageCommentId],
      references: [pageComments.id],
    }),
    user: one(users, {
      fields: [pageCommentReactions.userId],
      references: [users.id],
    }),
  }),
);

export const pageVersionsRelations = relations(pageVersions, ({ one }) => ({
  page: one(pages, { fields: [pageVersions.pageId], references: [pages.id] }),
  author: one(users, { fields: [pageVersions.authorId], references: [users.id] }),
}));

export const pagePresenceRelations = relations(pagePresence, ({ one }) => ({
  page: one(pages, { fields: [pagePresence.pageId], references: [pages.id] }),
  user: one(users, { fields: [pagePresence.userId], references: [users.id] }),
}));

export const issueRelationsRelations = relations(issueRelations, ({ one }) => ({
  issue: one(issues, {
    fields: [issueRelations.issueId],
    references: [issues.id],
    relationName: "relation_from",
  }),
  relatedIssue: one(issues, {
    fields: [issueRelations.relatedIssueId],
    references: [issues.id],
    relationName: "relation_to",
  }),
}));

export const favoritesRelations = relations(favorites, ({ one }) => ({
  user: one(users, { fields: [favorites.userId], references: [users.id] }),
}));

export const projectStatusUpdatesRelations = relations(
  projectStatusUpdates,
  ({ one }) => ({
    project: one(projects, {
      fields: [projectStatusUpdates.projectId],
      references: [projects.id],
    }),
    author: one(users, {
      fields: [projectStatusUpdates.authorId],
      references: [users.id],
    }),
  }),
);

export const activityRelations = relations(activity, ({ one }) => ({
  issue: one(issues, { fields: [activity.issueId], references: [issues.id] }),
  actor: one(users, { fields: [activity.actorId], references: [users.id] }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  issue: one(issues, { fields: [notifications.issueId], references: [issues.id] }),
  actor: one(users, { fields: [notifications.actorId], references: [users.id] }),
  user: one(users, { fields: [notifications.userId], references: [users.id] }),
}));

export const attachmentsRelations = relations(attachments, ({ one }) => ({
  issue: one(issues, { fields: [attachments.issueId], references: [issues.id] }),
  uploader: one(users, {
    fields: [attachments.uploaderId],
    references: [users.id],
  }),
}));

export const labelsRelations = relations(labels, ({ many }) => ({
  issues: many(issueLabels),
}));

export const issueLabelsRelations = relations(issueLabels, ({ one }) => ({
  issue: one(issues, {
    fields: [issueLabels.issueId],
    references: [issues.id],
  }),
  label: one(labels, {
    fields: [issueLabels.labelId],
    references: [labels.id],
  }),
}));

export const pagesRelations = relations(pages, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [pages.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, {
    fields: [pages.projectId],
    references: [projects.id],
  }),
  parent: one(pages, {
    fields: [pages.parentId],
    references: [pages.id],
    relationName: "page_children",
  }),
  children: many(pages, { relationName: "page_children" }),
  issueLinks: many(issuePageLinks),
}));

export const issuePageLinksRelations = relations(issuePageLinks, ({ one }) => ({
  issue: one(issues, {
    fields: [issuePageLinks.issueId],
    references: [issues.id],
  }),
  page: one(pages, {
    fields: [issuePageLinks.pageId],
    references: [pages.id],
  }),
}));

/**
 * ---- CRM / Sales / Marketing (the Project × Department matrix) ----
 *
 * Department records (deals, campaigns, …) carry `projectId` — that
 * link is the matrix: filter by project for the project lens, omit it
 * (and group by project) for the company-wide department lens. Accounts &
 * contacts are the shared CRM layer (workspace-wide) that Sales and Marketing
 * both read from (HubSpot-style). Enum-like columns are plain text validated in
 * the app (see src/lib/departments.ts), matching the issues/status convention.
 */

/** Shared CRM layer: companies / organisations. */
export const crmAccounts = pgTable(
  "crm_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    website: text("website"),
    industry: text("industry"),
    type: text("type").notNull().default("prospect"), // prospect | customer | partner | churned
    // How this account reaches us / we reach it. direct, rvo, association, lender, referral or inbound.
    channel: text("channel").notNull().default("direct"),
    // The account's deck, pitch or working notes — a page in this workspace.
    pageId: uuid("page_id").references(() => pages.id, { onDelete: "set null" }),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    entity: text("entity").notNull().default("Global"), // India | Netherlands | Global
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("crm_accounts_ws_idx").on(t.workspaceId)],
);

/** Shared CRM layer: people at accounts (leads/prospects/customers). */
export const crmContacts = pgTable(
  "crm_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    accountId: uuid("account_id").references(() => crmAccounts.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    email: text("email"),
    title: text("title"),
    phone: text("phone"),
    lifecycleStage: text("lifecycle_stage").notNull().default("lead"), // lead | qualified | customer
    source: text("source"), // where the contact came from (campaign, referral, …)
    // Prospect ranking carried over from lead research — higher is hotter.
    leadScore: integer("lead_score"),
    // How this person reaches us / we reach them. direct, rvo, association, lender, referral or inbound.
    channel: text("channel").notNull().default("direct"),
    // Self-reference: the contact who referred this one. App-managed, like
    // `pages.parentId` — null = not a referral.
    referredById: uuid("referred_by_id"),
    // This contact's deck, pitch or working notes — a page in this workspace.
    pageId: uuid("page_id").references(() => pages.id, { onDelete: "set null" }),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    entity: text("entity").notNull().default("Global"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),

    // ---- Prospects (moving here from the Google Sheet; see src/lib/prospects/to-contact.ts) ----
    // Who they are: valuer | firm | rvo | panel | bank | other. Null for a
    // contact that was never a prospect.
    kind: text("kind"),
    // The record this came from, "<sheet kind>:<id>" (e.g. "valuer:IBBI/RV/02/2019/1"):
    // what deals.prospect_ref, Slack threads and links already use, and what
    // makes the import safe to run again.
    externalRef: text("external_ref"),
    // The sales stage, one of STAGES in src/lib/prospects/schema.ts.
    prospectStage: text("prospect_stage"),
    city: text("city"),
    state: text("state"),
    nextStep: text("next_step"),
    nextStepDate: date("next_step_date"),
    lastContacted: date("last_contacted"),
    // Why we don't pursue them ("" = we do): DISQUALIFY_REASONS.
    disqualified: text("disqualified").notNull().default(""),
    // Where we found them, oldest first: IBBI register, LinkedIn, a referral, an
    // event… One person can come from several; adding a source to someone we
    // already have appends here rather than making a second contact.
    sources: jsonb("sources").$type<ProspectSource[]>().notNull().default([]),
    // Everything else the sheet held, by kind: register details, lenders,
    // software, drafts, scores, research, the bank office, the LinkedIn profile.
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    notes: text("notes").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("crm_contacts_ws_idx").on(t.workspaceId),
    // Nulls never collide, so contacts that were never prospects are unaffected.
    uniqueIndex("crm_contacts_external_ref_idx").on(t.workspaceId, t.externalRef),
    index("crm_contacts_ws_kind_idx").on(t.workspaceId, t.kind),
  ],
);

/** One place a prospect came from (crm_contacts.sources). */
export type ProspectSource = {
  /** ibbi | linkedin | referral | event | website | whatsapp | call | cold_list | sheet | other */
  source: string;
  /** The profile link, who referred them, which event… */
  detail?: string;
  addedBy?: string;
  /** yyyy-mm-dd */
  addedOn?: string;
};

/** Sales pipeline: a deal/opportunity, scoped to one project. */
export const deals = pgTable(
  "deals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    accountId: uuid("account_id").references(() => crmAccounts.id, {
      onDelete: "set null",
    }),
    contactId: uuid("contact_id").references(() => crmContacts.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    stage: text("stage").notNull().default("lead"), // lead|qualified|proposal|negotiation|won|lost
    value: integer("value").notNull().default(0),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    expectedClose: timestamp("expected_close", { withTimezone: true }),
    entity: text("entity").notNull().default("Global"),
    // Fractional sort key for ordering within a pipeline column.
    sortKey: text("sort_key").notNull().default("a0"),
    // The prospect (in the Prospects sheet) this deal was opened for, as
    // "<kind>:<id>" — e.g. "valuer:IBBI/RV/02/2019/1". Set only on deals the
    // prospects sync creates, so a prospect never gets two. See
    // src/lib/prospects/deals.ts.
    prospectRef: text("prospect_ref"),
    // Customer Success: the onboarding steps done since this deal's prospect
    // became a customer, as step id → ISO date done. The steps are in
    // src/lib/customer-success.ts.
    onboarding: jsonb("onboarding").$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("deals_ws_idx").on(t.workspaceId),
    index("deals_project_idx").on(t.projectId),
    // Nulls never collide, so hand-made deals are unaffected.
    uniqueIndex("deals_prospect_ref_idx").on(t.workspaceId, t.prospectRef),
  ],
);

/** CRM/Sales timeline entry (note, call, email, task, meeting). */
export const crmActivities = pgTable(
  "crm_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    accountId: uuid("account_id").references(() => crmAccounts.id, {
      onDelete: "cascade",
    }),
    contactId: uuid("contact_id").references(() => crmContacts.id, {
      onDelete: "cascade",
    }),
    dealId: uuid("deal_id").references(() => deals.id, { onDelete: "cascade" }),
    type: text("type").notNull().default("note"), // note|call|email|task|meeting
    body: text("body"),
    dueDate: timestamp("due_date", { withTimezone: true }),
    done: boolean("done").notNull().default(false),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // ---- A touch on a prospect (the sheet's Activity tab) ----
    channel: text("channel"), // WhatsApp | Email | Call | LinkedIn | Meeting | Other
    direction: text("direction"), // Outbound | Inbound
    outcome: text("outcome"), // OUTCOMES in src/lib/prospects/schema.ts
    durationMin: integer("duration_min"),
    stageAfter: text("stage_after"),
    // The person's name as the sheet had it, when it matched no member.
    actorName: text("actor_name"),
    // The Activity row's id, so the import can run again without doubling touches.
    externalRef: text("external_ref"),
  },
  (t) => [
    index("crm_activities_ws_idx").on(t.workspaceId),
    index("crm_activities_deal_idx").on(t.dealId),
    index("crm_activities_contact_idx").on(t.contactId),
    uniqueIndex("crm_activities_external_ref_idx").on(t.workspaceId, t.externalRef),
  ],
);

/** Marketing campaign, scoped to one project. */
export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    channel: text("channel").notNull().default("email"), // email|linkedin|events|content|paid|referral
    status: text("status").notNull().default("planned"), // planned|active|done
    startDate: timestamp("start_date", { withTimezone: true }),
    endDate: timestamp("end_date", { withTimezone: true }),
    budget: integer("budget").notNull().default(0),
    // Outcome metrics (e.g. WhatsApp reach / replies / conversions).
    reach: integer("reach").notNull().default(0),
    replies: integer("replies").notNull().default(0),
    conversions: integer("conversions").notNull().default(0),
    // The campaign brief — copy, targeting and creative links. The structured
    // fields above live in the row; everything unstructured lives on a page.
    pageId: uuid("page_id").references(() => pages.id, { onDelete: "set null" }),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    entity: text("entity").notNull().default("Global"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("campaigns_ws_idx").on(t.workspaceId),
    index("campaigns_project_idx").on(t.projectId),
  ],
);

/** Marketing content-calendar item, optionally attached to a campaign. */
export const contentItems = pgTable(
  "content_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    channel: text("channel"),
    status: text("status").notNull().default("idea"), // idea|draft|scheduled|published
    // Link to the actual deliverable (video URL, doc, sample report) + freeform notes/copy.
    url: text("url"),
    notes: text("notes"),
    publishDate: timestamp("publish_date", { withTimezone: true }),
    // What kind of piece it is (post|reel|article|email|pdf|webinar|message);
    // the fields it asks for live in `details` (see src/lib/marketing.ts).
    format: text("format"),
    details: jsonb("details").$type<ContentDetails | null>(),
    // Results, typed in by hand after it goes out.
    views: integer("views"),
    clicks: integer("clicks"),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("content_items_ws_idx").on(t.workspaceId),
    index("content_items_project_idx").on(t.projectId),
  ],
);

export const crmAccountsRelations = relations(crmAccounts, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [crmAccounts.workspaceId],
    references: [workspaces.id],
  }),
  owner: one(users, { fields: [crmAccounts.ownerId], references: [users.id] }),
  contacts: many(crmContacts),
  deals: many(deals),
}));

export const crmContactsRelations = relations(crmContacts, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [crmContacts.workspaceId],
    references: [workspaces.id],
  }),
  account: one(crmAccounts, {
    fields: [crmContacts.accountId],
    references: [crmAccounts.id],
  }),
  owner: one(users, { fields: [crmContacts.ownerId], references: [users.id] }),
}));

export const dealsRelations = relations(deals, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [deals.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, { fields: [deals.projectId], references: [projects.id] }),
  account: one(crmAccounts, {
    fields: [deals.accountId],
    references: [crmAccounts.id],
  }),
  contact: one(crmContacts, {
    fields: [deals.contactId],
    references: [crmContacts.id],
  }),
  owner: one(users, { fields: [deals.ownerId], references: [users.id] }),
  activities: many(crmActivities),
}));

export const crmActivitiesRelations = relations(crmActivities, ({ one }) => ({
  deal: one(deals, { fields: [crmActivities.dealId], references: [deals.id] }),
  account: one(crmAccounts, {
    fields: [crmActivities.accountId],
    references: [crmAccounts.id],
  }),
  contact: one(crmContacts, {
    fields: [crmActivities.contactId],
    references: [crmContacts.id],
  }),
  actor: one(users, { fields: [crmActivities.actorId], references: [users.id] }),
}));

export const campaignsRelations = relations(campaigns, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [campaigns.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, {
    fields: [campaigns.projectId],
    references: [projects.id],
  }),
  owner: one(users, { fields: [campaigns.ownerId], references: [users.id] }),
  content: many(contentItems),
}));

export const contentItemsRelations = relations(contentItems, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [contentItems.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, {
    fields: [contentItems.projectId],
    references: [projects.id],
  }),
  campaign: one(campaigns, {
    fields: [contentItems.campaignId],
    references: [campaigns.id],
  }),
  owner: one(users, { fields: [contentItems.ownerId], references: [users.id] }),
}));

/**
 * ---- Finance (the 4th department module) ----
 *
 * Project-level revenue tracking: invoices (optionally tied to a CRM account)
 * and expenses. This is the coordination/P&L layer per project — the regulated
 * statutory books stay per-entity in external tools (see docs/ORG.md).
 */
export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    accountId: uuid("account_id").references(() => crmAccounts.id, {
      onDelete: "set null",
    }),
    number: text("number"),
    status: text("status").notNull().default("draft"), // draft|sent|paid|overdue
    amount: integer("amount").notNull().default(0),
    entity: text("entity").notNull().default("Global"),
    issueDate: timestamp("issue_date", { withTimezone: true }),
    dueDate: timestamp("due_date", { withTimezone: true }),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("invoices_ws_idx").on(t.workspaceId),
    index("invoices_project_idx").on(t.projectId),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    vendor: text("vendor"),
    category: text("category").notNull().default("other"), // tooling|contractors|marketing|infra|other
    amount: integer("amount").notNull().default(0),
    status: text("status").notNull().default("planned"), // planned|paid
    entity: text("entity").notNull().default("Global"),
    spentDate: timestamp("spent_date", { withTimezone: true }),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("expenses_ws_idx").on(t.workspaceId),
    index("expenses_project_idx").on(t.projectId),
  ],
);

export const invoicesRelations = relations(invoices, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [invoices.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, { fields: [invoices.projectId], references: [projects.id] }),
  account: one(crmAccounts, {
    fields: [invoices.accountId],
    references: [crmAccounts.id],
  }),
  owner: one(users, { fields: [invoices.ownerId], references: [users.id] }),
}));

export const expensesRelations = relations(expenses, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [expenses.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, { fields: [expenses.projectId], references: [projects.id] }),
  owner: one(users, { fields: [expenses.ownerId], references: [users.id] }),
}));

/**
 * ---- Support (the 5th department module) ----
 *
 * Zendesk/Intercom-style ticket queue, project-scoped, on the shared CRM layer:
 * a ticket can link to a CRM account/contact. Conversation lives in
 * ticket_comments.
 */
export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    accountId: uuid("account_id").references(() => crmAccounts.id, {
      onDelete: "set null",
    }),
    contactId: uuid("contact_id").references(() => crmContacts.id, {
      onDelete: "set null",
    }),
    subject: text("subject").notNull(),
    body: text("body"),
    status: text("status").notNull().default("open"), // open|pending|solved|closed
    priority: text("priority").notNull().default("normal"), // urgent|high|normal|low
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    requesterEmail: text("requester_email"),
    // The task this ticket was converted into, so support work that became
    // engineering work keeps the thread back to who reported it.
    issueId: uuid("issue_id").references(() => issues.id, { onDelete: "set null" }),
    // Customer Success: the customer (their deal) a request came from, and how
    // it reached us — whatsapp|call|email|visit.
    dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
    via: text("via"),
    entity: text("entity").notNull().default("Global"),
    sortKey: text("sort_key").notNull().default("a0"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tickets_ws_idx").on(t.workspaceId),
    index("tickets_project_idx").on(t.projectId),
  ],
);

export const ticketComments = pgTable(
  "ticket_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ticket_comments_ticket_idx").on(t.ticketId)],
);

export const ticketsRelations = relations(tickets, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [tickets.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, { fields: [tickets.projectId], references: [projects.id] }),
  account: one(crmAccounts, {
    fields: [tickets.accountId],
    references: [crmAccounts.id],
  }),
  contact: one(crmContacts, {
    fields: [tickets.contactId],
    references: [crmContacts.id],
  }),
  assignee: one(users, { fields: [tickets.assigneeId], references: [users.id] }),
  issue: one(issues, { fields: [tickets.issueId], references: [issues.id] }),
  deal: one(deals, { fields: [tickets.dealId], references: [deals.id] }),
  comments: many(ticketComments),
}));

export const ticketCommentsRelations = relations(ticketComments, ({ one }) => ({
  ticket: one(tickets, { fields: [ticketComments.ticketId], references: [tickets.id] }),
  author: one(users, { fields: [ticketComments.authorId], references: [users.id] }),
}));

/**
 * Customer Success's saved answers: a question customers ask and the reply
 * that works, so the next request like it is answered in one click.
 */
export const supportAnswers = pgTable(
  "support_answers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_answers_project_idx").on(t.projectId)],
);

/**
 * ---- Milestones (project phases: MVP / v1.0 / Phase 1) ----
 *
 * A dated, named checkpoint *within* a project that bundles features toward a
 * release. Sits between Project and Feature: Project → Milestone → Feature →
 * Issue. Progress rolls up from the issues under the milestone's features.
 */
export const milestones = pgTable(
  "milestones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    targetDate: timestamp("target_date", { withTimezone: true }),
    // Gate verdict — see MILESTONE_STATUSES. Drives the weekly green/amber/red
    // review and the Go/No-Go call.
    status: text("status").notNull().default("planned"),
    sortKey: text("sort_key").notNull().default("a0"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("milestones_project_idx").on(t.projectId)],
);

export const milestonesRelations = relations(milestones, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [milestones.workspaceId],
    references: [workspaces.id],
  }),
  project: one(projects, {
    fields: [milestones.projectId],
    references: [projects.id],
  }),
  features: many(features),
  issues: many(issues),
}));

// ---- Org chart: positions/roles a person can hold ----
// Decoupled from workspaceMembers.managerId so one person can hold several
// positions (e.g. a founder who is both CEO and CTO). The tree is built from
// parentId (app-managed, like pages). userId is nullable for an open seat.
export const orgRoles = pgTable(
  "org_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    parentId: uuid("parent_id"),
    sortKey: text("sort_key").notNull().default("a0"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("org_roles_workspace_idx").on(t.workspaceId)],
);

export const orgRolesRelations = relations(orgRoles, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [orgRoles.workspaceId],
    references: [workspaces.id],
  }),
  user: one(users, {
    fields: [orgRoles.userId],
    references: [users.id],
  }),
}));

// ---- Features department (PM unit above engineering issues) ----
export const features = pgTable(
  "features",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    // The release phase this feature belongs to (null = unscheduled).
    milestoneId: uuid("milestone_id").references(() => milestones.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    // One line on why this feature is on the roadmap (shown on its card).
    summary: text("summary"),
    status: text("status").notNull().default("idea"), // idea|planned|building|shipped|archived
    startDate: timestamp("start_date", { withTimezone: true }),
    targetDate: timestamp("target_date", { withTimezone: true }),
    spec: jsonb("spec"),
    pageId: uuid("page_id").references(() => pages.id, { onDelete: "set null" }),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    sortKey: text("sort_key").notNull().default("a0"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("features_ws_idx").on(t.workspaceId),
    index("features_project_idx").on(t.projectId),
    index("features_milestone_idx").on(t.milestoneId),
  ],
);

export const featuresRelations = relations(features, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [features.workspaceId], references: [workspaces.id] }),
  project: one(projects, { fields: [features.projectId], references: [projects.id] }),
  milestone: one(milestones, {
    fields: [features.milestoneId],
    references: [milestones.id],
  }),
  owner: one(users, { fields: [features.ownerId], references: [users.id] }),
  page: one(pages, { fields: [features.pageId], references: [pages.id] }),
  issues: many(issues),
}));

/**
 * ---- Analytics department: product metrics ----
 *
 * A `metric` is a KPI definition (north-star, activation, retention, …) scoped
 * to a project; `metric_points` are its time-series values. Charts read from
 * points; cards show the latest point + delta vs the previous one.
 */
export const metrics = pgTable(
  "metrics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    unit: text("unit"), // e.g. "users", "%", "€", "/5"
    cadence: text("cadence").notNull().default("monthly"), // weekly | monthly | quarterly
    // The number this metric is steering towards, and which side of it is good.
    // A metric with no target just trends; one with a target reads on/off track.
    target: real("target"),
    targetDirection: text("target_direction").notNull().default("above"), // above | below
    isNorthStar: boolean("is_north_star").notNull().default(false),
    // Where the weekly number comes from: "manual" (typed in on the scorecard)
    // or an auto key the app counts at read time (see AUTO_SOURCES in
    // src/lib/scorecard.ts). Auto values are never stored as points.
    source: text("source").notNull().default("manual"),
    // Which scorecard group it sits in: sales | marketing | product | reliability.
    area: text("area").notNull().default("product"),
    sortKey: text("sort_key").notNull().default("a0"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("metrics_ws_idx").on(t.workspaceId),
    index("metrics_project_idx").on(t.projectId),
  ],
);

export const metricPoints = pgTable(
  "metric_points",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    metricId: uuid("metric_id")
      .notNull()
      .references(() => metrics.id, { onDelete: "cascade" }),
    periodDate: timestamp("period_date", { withTimezone: true }).notNull(),
    value: real("value").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("metric_points_metric_idx").on(t.metricId)],
);

export const metricsRelations = relations(metrics, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [metrics.workspaceId], references: [workspaces.id] }),
  project: one(projects, { fields: [metrics.projectId], references: [projects.id] }),
  points: many(metricPoints),
}));

export const metricPointsRelations = relations(metricPoints, ({ one }) => ({
  metric: one(metrics, { fields: [metricPoints.metricId], references: [metrics.id] }),
}));

/**
 * ---- Product department: feedback (discovery / voice-of-customer) ----
 *
 * Feature requests, interview notes and insights scoped to a project. A
 * feedback item can link to the roadmap `feature` it informs — that link is the
 * discovery → roadmap loop.
 */
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body"),
    source: text("source").notNull().default("customer"), // customer|sales|support|interview|internal|other
    status: text("status").notNull().default("new"), // new|reviewing|planned|declined|shipped
    votes: integer("votes").notNull().default(1),
    contact: text("contact"), // who / where it came from
    // What it is about, in a few words. Items sharing a theme are read (and
    // linked to a feature) together on the Product › Feedback tab.
    theme: text("theme"),
    featureId: uuid("feature_id").references(() => features.id, { onDelete: "set null" }),
    // What was sent here with "Send to Product", e.g. "touch:valuer:IBBI/RV/…:A12"
    // or "ticket:<id>". Set only on items sent from a touch or a request, so
    // the same remark can't land twice. See src/lib/send-to-product.ts.
    sourceRef: text("source_ref"),
    sortKey: text("sort_key").notNull().default("a0"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("feedback_ws_idx").on(t.workspaceId),
    index("feedback_project_idx").on(t.projectId),
    uniqueIndex("feedback_source_ref_idx").on(t.workspaceId, t.sourceRef).where(sql`${t.sourceRef} is not null`),
  ],
);

export const feedbackRelations = relations(feedback, ({ one }) => ({
  workspace: one(workspaces, { fields: [feedback.workspaceId], references: [workspaces.id] }),
  project: one(projects, { fields: [feedback.projectId], references: [projects.id] }),
  feature: one(features, { fields: [feedback.featureId], references: [features.id] }),
}));
