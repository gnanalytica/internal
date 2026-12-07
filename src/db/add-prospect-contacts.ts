import { config } from "dotenv";
config({ path: ".env.local" });
import { sql } from "drizzle-orm";
import { db } from "./index";

/**
 * Idempotent: the columns prospects need on crm_contacts, and the touch fields
 * on crm_activities, for moving them off the Google Sheet (see
 * src/lib/prospects/to-contact.ts and src/db/import-prospects.ts). Only adds
 * nullable or defaulted columns and indexes, so existing rows and the running
 * app are unaffected. Same change as `pnpm db:push` would make from schema.ts;
 * safe to run twice.
 *
 *     pnpm tsx --env-file=.env.local src/db/add-prospect-contacts.ts
 */
const STATEMENTS = [
  sql`alter table crm_contacts add column if not exists kind text`,
  sql`alter table crm_contacts add column if not exists external_ref text`,
  sql`alter table crm_contacts add column if not exists prospect_stage text`,
  sql`alter table crm_contacts add column if not exists city text`,
  sql`alter table crm_contacts add column if not exists state text`,
  sql`alter table crm_contacts add column if not exists next_step text`,
  sql`alter table crm_contacts add column if not exists next_step_date date`,
  sql`alter table crm_contacts add column if not exists last_contacted date`,
  sql`alter table crm_contacts add column if not exists disqualified text not null default ''`,
  sql`alter table crm_contacts add column if not exists sources jsonb not null default '[]'::jsonb`,
  sql`alter table crm_contacts add column if not exists details jsonb not null default '{}'::jsonb`,
  sql`alter table crm_contacts add column if not exists notes text not null default ''`,
  sql`alter table crm_contacts add column if not exists updated_at timestamptz not null default now()`,
  sql`create unique index if not exists crm_contacts_external_ref_idx on crm_contacts (workspace_id, external_ref)`,
  sql`create index if not exists crm_contacts_ws_kind_idx on crm_contacts (workspace_id, kind)`,

  sql`alter table crm_activities add column if not exists channel text`,
  sql`alter table crm_activities add column if not exists direction text`,
  sql`alter table crm_activities add column if not exists outcome text`,
  sql`alter table crm_activities add column if not exists duration_min integer`,
  sql`alter table crm_activities add column if not exists stage_after text`,
  sql`alter table crm_activities add column if not exists actor_name text`,
  sql`alter table crm_activities add column if not exists external_ref text`,
  sql`create index if not exists crm_activities_contact_idx on crm_activities (contact_id)`,
  sql`create unique index if not exists crm_activities_external_ref_idx on crm_activities (workspace_id, external_ref)`,
];

async function main() {
  for (const s of STATEMENTS) await db.execute(s);
  console.log(`crm_contacts / crm_activities: ${STATEMENTS.length} statements applied (or already there).`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
