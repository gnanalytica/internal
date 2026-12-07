import { config } from "dotenv";
config({ path: ".env.local" });

import { mirrorToSheet } from "../lib/prospects/mirror";

/**
 * Copy the prospects database back into the Google Sheet, so the sheet stays a
 * current read-only copy once the app reads and writes the database
 * (PROSPECTS_STORE=db). It updates the cells that differ, adds rows and
 * Activity entries the sheet doesn't have, and never deletes; ID and formula
 * columns are left alone (see src/lib/prospects/mirror-plan.ts).
 *
 * It is also the way back: after a mirror, the sheet holds everything the app
 * changed, so PROSPECTS_STORE can be unset and the team works in the sheet again.
 *
 * Without --apply it only reads and reports what it would write.
 *
 *     pnpm tsx --env-file=.env.local src/db/mirror-prospects.ts            # dry run
 *     pnpm tsx --env-file=.env.local src/db/mirror-prospects.ts --apply    # write
 */
const APPLY = process.argv.includes("--apply");

mirrorToSheet({ apply: APPLY, log: (l) => console.log(l) }).then(
  () => {
    console.log(APPLY ? "Done." : "\nDry run: nothing written. Run again with --apply to write.");
    process.exit(0);
  },
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
