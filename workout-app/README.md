# Workout app

The iPhone workout screen and desktop history share the Cloudflare D1 database at https://workout.calebsponheim.com. Cloudflare Access allows the owner’s email address via a one-time PIN. Its application session is configured for seven days. The Worker also checks the signature and audience of the Access token before serving the app or data API.

## Use on iPhone

1. Open the site in Safari and sign in. Under Share, tap **Add to Home Screen**.
2. Open the Home Screen app while online at least once to install the offline files.
3. A lifting day is one list: **Warm-up** (jog in + mobility checklist), each exercise, then **Cool-down** (stretches + jog home). Tap the check on each item. Exercises with ramp-up sets show `W1–W3` rows above the working sets, pre-filled with suggested weights (empty bar → ~50% → ~75%). Grey numbers are suggestions; type over them or just tap the check to accept. Tap a checked set again to edit it.
4. Logging a working set starts a rest timer in the bottom bar (tap it to dismiss). When an exercise is complete, the next one opens. Record last-set RIR with the 0–5+ buttons; progression needs it.
5. Tap **Finish** when you’re done. The status in the header reads **On phone** while queued and **Synced** once the server has it. Tap the status for **Sync now** or **Sign out**. If you see **Sign in to sync**, tap it to renew your session.

The calendar follows the supplied November 30, 2026–March 14, 2027 block in New York time. The app uses the lower end of the prescribed range to start. Future loaded targets start from your last logged load and use a conservative 5 lb increase only when all sets reached the top of the range at the same planned load and you recorded enough reps in reserve. Dumbbell weights are entered per dumbbell. Warm-up sets don’t count toward progression. You can override targets before logging. Weight suggestions are independent of Garmin; the existing Garmin importer is in the parent directory.

## Development

Use Node.js 22 or later.

```sh
npm ci
npm run db:local
npm run dev
```

The local development server listens on loopback and uses its own D1 database. Open `http://127.0.0.1:8787/?demo=1` for the first workout with sample data. The production site uses the current day and Cloudflare Access.

`npm run check` validates JavaScript syntax. To deploy future revisions with an authenticated Wrangler session, apply any new migrations with `npx wrangler d1 migrations apply DB --remote`, then run `npm run deploy`. The initial database schema was applied through the Cloudflare API. The first deployment used `node tools/package-worker.mjs` to bundle the same Worker and protected assets into one module for the multipart Cloudflare API. Wrangler deploys the files directly. Bump the service worker cache version in `public/sw.js` whenever the offline assets change.
