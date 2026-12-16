# MMAC Hub Roadmap

This is the single source of truth for where the project stands. Humans and coding agents read it at the start of every session and update it at the end of every step.

**Current step:** Between sprints. Sprint 2 complete 2026-12-12 (Slice 2b + MMAC-32). Sprint 3 planning on 2026-12-20.
**Next step:** MMAC-40: outdated page after a deploy can't submit (from the Parking lot), then go-live risks in order: MMAC-27, MMAC-29, MMAC-30, MMAC-37.
**Live demo:** https://mmac-hub.vercel.app (portfolio demo, test data only). Deployed from `main` 2026-11-08; now includes Slice 2a (requested services).
**Launch target:** live portfolio demo by Sunday 2026-11-08 evening. Shared with MMAC and employers; test data only.
**Active branch:** none between sprints (work on short-lived branches, merged by pull request)
**Last updated:** 2026-12-16

---

## How we work

Each step follows the same loop:

1. **Brief:** what we're doing, why, and what "done" means.
2. **Scoped prompt:** Claude Code does that one step only. No drive-by refactors.
3. **Verify:** run the checklist, review the diff, and only then commit.
4. **Explain:** write 2–3 sentences on how I'd describe this work in an interview.

Rules for agents:

- Work only on the **current step**. If you notice something else, add it to "Parking lot" below. Do not fix it.
- Never log or commit applicant contact or medical data. Use obviously fictional test data only.
- Never run migrations or SQL against the hosted Supabase project unless the current step explicitly says to.
- Never apply schema changes through the Supabase SQL Editor. All schema changes go through migration files and the Supabase CLI, so migration history stays accurate.
- Visual and content decisions follow docs/DESIGN.md. Don't invent copy, stats, or links — park gaps instead.
- When a step is complete, tick it here, move **Current step** forward, and update **Last updated**.

---

## Phase 0 — Housekeeping

- [x] Push Slice 1 commits to GitHub (`549ce11`, `4320e73`, `cf57251`), done 2026-11-07
- [x] Add this roadmap to the repo

## Phase 1 — Fix the intake form (immediate blocker) ✅ Complete 2026-11-07

- [x] **1a. Diagnose** why `/get-help` won't submit. Use temporary dev-only `onInvalid` logging with field names and messages only, never values. Hypotheses:
  - a saved sessionStorage attempt is locking the form
  - some fields fail validation with no visible error
  - object-level `.refine()` rules only run after field checks pass
  - Cause: dev database was four migrations behind the branch; also age errors were invisible and cross-field rules ran late.
- [x] **1b. Minimal fix** so a valid submission goes through and every invalid field shows its error. Remove all `TEMP-DIAGNOSTIC` code.
  - Code fix done in 3d91178. Done-criteria (a valid submission goes through) unblocked by 1b-db.
- [x] **1b-db. Apply the four pending migrations to the dev Supabase project** (20260916000000, 20260919000000, 20260920000000, 20261012000000) in filename order via `supabase db reset --linked`, after checking none were hand-applied and completing the read-only privilege review in docs/slice1-privilege-correction.md. Then re-test the admin history and status pages.
  - Done 2026-11-07. Migrations 0916 and 0920 had been hand-applied (unrecorded). Backed up, rehearsed all 24 migrations + seed in PGlite (18/18 tests passed), then ran db reset --linked. Verified: 24 migrations recorded, all new objects present, one uuid submit function, seed counts correct, only service_role has SELECT on request tables. Admin login recreated; end-to-end fictional submission, admin view, and audited status change all work.
- [x] **1c. Verify** on desktop and a mobile-width viewport.
  - Done 2026-11-07. Mobile: end-to-end submission. Desktop: visual check.

## Phase 2 — Slice 1 acceptance

Follow `docs/slice1-idempotency-acceptance.md`, using the development Supabase project and fictional data only.

- [x] Successful submission creates one complete record set
- [x] Retrying with the same submission ID creates no duplicate
- [x] Recovery after a page reload
- [x] The submitted case appears correctly in the admin interface (detail, timeline, status)

Verified 2026-11-07 in browser against dev DB. Retry test used DevTools Offline, so the first attempt never reached the server; the committed-but-response-lost case is covered by automated DB tests (supabase/tests/public_submission_idempotency.sql) and remains in After launch for browser verification.

## Phase 3 — Branded public frontend (live proof of concept)

Direction: photographic hero, approachable service cards, warm sage and blue palette, MMAC branding.

- [x] Build landing page (/) and intake page (/get-help) per docs/DESIGN.md
  - 3b done 2026-11-08: home (/), Our Programs (/programs) and Get Involved (/get-involved) pages built. programs.jpg pending from MMAC. Intake page (/get-help) is 3c.
- [x] Demo banner, header, stats bar, footer per docs/DESIGN.md
- [ ] Mobile + keyboard + contrast check at 375/768/1280

## Phase 4 — Deployment readiness

- [x] Review the 14 `npm audit` findings and fix or document each
  - Done 2026-11-08: next 16.4.5, zod 4.6, npm audit fix. Production: 0 vulnerabilities. 8 dev-only moderate (minimatch via typescript-eslint) accepted; no upstream fix.
- [x] Privilege correction applied to the hosted dev project via db reset --linked (2026-11-07, see 1b-db).
- [x] Before sharing the demo, confirm the dev database holds only fictional data (clear today's test submissions if needed).
  - Confirmed 2026-11-08: fictional records only.
- [x] Final security and cross-browser checks
  - Done 2026-11-08: secret key server-only and absent from the client bundle and git history; .env files ignored; raw DB error logging removed. Browsers checked: phone and desktop smoke tests.
- [x] Merge to `main` and deploy the demo to Vercel
  - Done 2026-11-08: PR #1 merged; live at https://mmac-hub.vercel.app.
- [x] Update the README status note once `main` is current
- [ ] Record admin flow screenshots or a short video for the case study
- [x] Smoke-test the live site on a phone
  - Passed 2026-11-08: phone browse, Donate → Zeffy, live fictional submission, admin login, status change.
- [x] Make the demo banner controlled by an environment setting (on for the demo, off for production).
  - Done 2026-11-08: NEXT_PUBLIC_DEMO_MODE (on unless "false"); also sets noindex.

## Phase 4.5 — MMAC pilot (live use)

Gate: Stephanie reviews the portfolio demo and signs off. Do not start until then.

- [ ] Stephanie demo review and sign-off (record date and any requested changes)
  - Demo script: docs/DEMO.md (MMAC-14); meeting postponed; to be rescheduled.
- [ ] Decide account ownership (MMAC-owned Supabase/Vercel vs Tracy's) and Supabase plan (paid tier to avoid pausing)
- [ ] New production Supabase project: link, db push all migrations (no seed), verify with the 1b-db queries (D1–D5)
- [ ] Production Vercel deployment with its own env vars; demo banner turned off via setting
- [ ] Email notification to MMAC on each new request
- [ ] Privacy notice on the form (what's collected, who sees it, retention)
- [ ] Finish the "After launch" acceptance tests (conflict, lost response, duplicate tab, storage failure, log check)
- [ ] "Submit another request" on the success card (move from Parking lot)
- [x] **MMAC-26** — test-harness bug; app behavior correct. Done 2026-11-28.
  - `node tests/unit3-http.mjs --unit4` got /admin/login instead of /admin/denied when the build had read `.env.local`: the real Supabase URL was inlined, so the harness's mock and session cookie were ignored. The harness now builds its own copy into `.next-test` against the mock.
  - Manual check, 2026-11-28: Tracy signed in locally as a non-admin test user → /admin/denied; then visited /admin/requests directly → /admin/denied. Real-browser non-admin denial verified.
- [x] **MMAC-32** Distinguish auth service errors from 'not signed in' in requireAdmin and signInAdmin; log error type only.
  - 2026-12-12: done on `MMAC-32-auth-service-errors` (not merged). New access reason "unavailable" alongside "unauthenticated" and "forbidden". Auth errors are classified by auth-js type and HTTP status, never message text: no session, or a 4xx answer other than 429 (bad or expired token, wrong email or password) → not signed in; network failure, 5xx/52x, 429, an unreadable response, an unrecognized error or anything thrown → unavailable. Unavailable goes to the new `/admin/unavailable` page ("We can't verify access right now. Please try again in a moment." with a plain "Try again" link to /admin, no automatic retry), from page access, admin actions and sign-in. A wrong email or password still shows the normal sign-in error and doesn't reveal whether the account exists. Logs carry only the error class and status (e.g. "AuthRetryableFetchError 503"). Who is allowed in is unchanged. The HTTP harness now also simulates a 503 from Auth end to end.
  - Merged to `main` via PR #14 (2026-12-12).
- [ ] Admin account for Stephanie + 20-minute walkthrough
- [ ] Go live; portfolio demo stays separate on the dev database

## After launch

Not required for the Sunday demo. Pick these up once the demo is live.

**Phase 2 acceptance (remaining):** follow `docs/slice1-idempotency-acceptance.md`.

- [ ] A conflicting payload is rejected (PT409) with no new rows
- [ ] Recovery after an interrupted response
- [ ] Duplicate-tab double send produces one case
- [ ] Storage-failure scenarios fail closed
- [ ] Console and server logs contain no contact or medical data, secrets, or raw DB errors

**Frontend:**

- [ ] Service information pages
- [ ] Accessibility pass (full audit)

**Demo access:**

- [ ] Read-only demo admin login

**Codebase walkthrough (Tracy):** Tracy can explain every part of the MVP in an interview. The walkthrough happens in the Claude planning chat, in small readable chunks. No code changes.

- [ ] Form + Zod schema, including `fieldsPassed` and the `when` gating on cross-field rules
- [ ] Server action and the public submission contract
- [ ] Idempotency: submission UUID, receipts table, sessionStorage recovery
- [ ] Database migrations and privileges
- [ ] Admin auth (allowlist, protected routes) and the audited status workflow
- [ ] Write a one-paragraph interview explanation for each area above

## Phase 5 — Phased rollout of the full ERD

After the pilot is live and in use, break the target ERD into modules and ship one at a time, each with its own brief, migrations, tests, and Stephanie review. Order to be decided with MMAC.

These are product capabilities, not prerequisites for the demo:

- Multiple animals and services per request
- Granular assistance decisions
- Provider coordination
- Bookings
- Service-delivery reporting
- Community cat / TNR projects, vaccine clinics, volunteer and donate flows

## Phase 5 — Slice 2a

Step 3 of the Get Help workflow ("Request Services") for a single animal, using the existing `services` and `request_animal_services` tables. Phase 4 leftovers (admin screenshots, Supabase pause plan) remain open above.

- [x] **Slice 2a — Requested services (single animal)** ✅ Complete 2026-11-20
  - [x] Design doc: docs/slice2a-requested-services.md (approved by Tracy 2026-11-17; broad public categories, Tracy defaults pending Stephanie review)
  - [x] Step 1: migration + seed + SQL tests (`3e43e70`, 2026-11-17). PGlite 0.3.14 / PG 17.5 rehearsal passed. PG 18 check not run because PGlite 0.5.8 isn't installed.
  - [x] Step 2: application code (options loader, form, schema/action, saved-attempt v1 compatibility, admin advice flag) + Node tests (2026-11-17). 328/328 tests with PGlite; lint, typecheck, build clean.
  - [x] Step 3: rollout to the dev project: backup, dry run, db push, verify (design §6)
    - Done 2026-11-20: migration 20261117000000 applied to the dev project (backup, dry run, db push). Verified: 25 migrations recorded, both new columns present, one submit function, public options = Surgery, Medical care, Vaccine clinic.
  - [x] Step 4: browser check, then PR and merge to `main` (Vercel deploys)
    - Done 2026-11-20: browser-tested locally (dog + Surgery submission shows "Belikin: Surgery" under Requested Help in admin detail). Merged to `main` via PR #3; Vercel deployed.
  - **Merge order: apply the migration to the dev DB (step 3) BEFORE merging to main.** The new code asks for columns and function inputs that only exist after the migration. Merging first breaks the live admin detail page and public submissions.
- [x] **Slice 2b — Multiple animals per request** ✅ Complete 2026-12-12
  - 2026-12-06: Sprint 2 planned in Jira. Slice 2b split into design doc (MMAC-34), save (MMAC-35), form (MMAC-17) and admin view (MMAC-36); MMAC-32 secondary. Default: up to 3 animals per request, pending MMAC review. New go-live tracking: MMAC-37 open product decisions, MMAC-38 register of defaults awaiting MMAC review, MMAC-39 post-go-live support plan.
  - [x] **MMAC-34** Design doc: docs/slice2b-multiple-animals.md (full design 2026-12-12; merged via PR #10; defaults D1–D10 pending MMAC review)
  - [x] **MMAC-35** Save: migration, contract v3, SQL + Node tests. Apply the migration to the dev DB before merging to `main`.
    - 2026-12-12: code and tests done on `MMAC-35-save-multiple-animals`. Migration 20261212000000; down migration prepared in `supabase/rollback/` (not applied). Node 361/361 with PGlite; PGlite rehearsal 31/31 on 0.3.14 (PG 17.5) and 0.5.8 (PG 18.3); tsc, lint, build clean.
    - Done 2026-12-12: migration 20261212000000 applied to the dev project (`ejvhnioxqsorqxgdvkix`): backup outside the repo, dry run, db push. Verified: 26 migrations recorded; one submit function with the new `p_animals` signature; EXECUTE only for service_role; receipts check allows (1, 2, 3); `sort_order` present, 9 rows, no nulls; `public_submission_animals.sql` passed and rolled back. NOTICE: existing SELECT covers `request_animals.sort_order`. Live demo still works on the deployed v2 code (fictional request submitted and checked in admin).
    - Merged to `main` via PR #11 after the dev DB rollout; Vercel deployed.
  - [x] **MMAC-36** Admin view: every animal in entered order; animal count on the request list
    - 2026-12-12: done on `MMAC-36-admin-multiple-animals` (not merged). Shared ordering helper (sort_order, nulls last, then created_at, then id); detail sorts animals and numbers cards ("Animal 2 of 3 · Pepper · Cat") when there's more than one, keeping the page's existing species capitalisation; list shows "N animals: …" and no longer hides a request with no animals. No migration needed (service_role already has table SELECT on request_animals). Node 372/372 with PGlite; tsc, lint, build clean. Single-animal markup identical before and after; browser check against the dev project at 375 and 1280 matched the live site (Tracy, 2026-12-12).
    - Merged to `main` via PR #12.
  - [x] **MMAC-17** Form: add/remove up to 3 animals, per-animal prescreen and services
    - 2026-12-12: code and tests done on `MMAC-17-multi-animal-form` (not merged). One card per animal (useFieldArray), "Add another animal" up to 3, then the limit message (D4); Remove on animals 2 and 3 only (D5), with focus moving to the card above and one polite live region for added / removed / pruned-services announcements; ids prefixed `animal-N-`; error summary entries name the animal ("Animal 2 (Pepper): …", D8) in page order; services and their pruning per animal. New attempts are contract v3; saved v1/v2 attempts restore as one animal, stay locked and retry exactly as saved. Restore now uses `toFormValues`. Schemas renamed per design §7: `getHelpSchema` is v3, `getHelpV2Schema` is the frozen v2. Success card (D10, copy chosen by Tracy): heading "Request received." with "We received your request for Biscuit, Pepper and Animal 3. Macon Moves Animal Care will review it."; after a reload once complete it shows the existing text. The Slice 2a hint "Start with one animal…" is removed (Tracy). Node 392/392 with PGlite; tsc, lint, build clean. Local dev server against the dev project: two fictional v3 requests (one animal; three animals: dog with Surgery, unaltered female cat, unnamed other) sent through the form's Server Action, both returned success with status new. Browser check passed at 375 / 768 / 1280 (Tracy, 2026-12-12): add/remove including keyboard, error summary naming, three-animal submit, success card, and the admin view.
    - Merged to `main` via PR #13 (2026-12-12).

---

## Open product decisions

- **Server-rejected submissions lock the form permanently**, with no "start over" option. This protects the data, but it's a dead end for a stressed user. Decide before Phase 3.
  - Launch: locked card points to MMAC contact with demo note (per DESIGN.md); revisit before real use.
- ~~**No verified public MMAC contact method is in the repo.**~~ **Resolved:** Contact method: MMAC's public phone/email (from maconmovesanimalcare.com) shown in footer and on the failure/locked card.
- **sessionStorage holds unresolved contact and medical data** until the submission resolves. Confirm this is acceptable and say so on the form.
- ~~**Demo database:** a separate Supabase project, or the existing hosted test project?~~ **Resolved:** Demo database: existing dev Supabase project, test data only.

## End-of-project cleanup

- [x] Correct the stack on the portfolio case study: Next.js App Router, TypeScript, React, Tailwind, Supabase Auth + PostgreSQL, React Hook Form, Zod (done 2026-11-22, MMAC-11)
- [ ] Use one organization name everywhere. Some diagrams say "Macon Moves Animal Coalition."
- [ ] Regenerate or redraw the Target ERD images, which have garbled table names
- [ ] Relabel the "Core Workflows (MVP)" image as product vision. Clinics and volunteer/donate are not in the MVP.

## Parking lot

Things noticed during a step but out of scope. Triage these between steps.

- ~~Show one Retry message instead of two on submission failure (Phase 3 polish)~~ Done in 3c (2026-11-08).
- Free Supabase projects pause after inactivity — plan for keeping the demo awake or upgrading (Phase 4)
- Supabase CLI v3.0.0 is available (pinned at 2.116.0) — evaluate upgrading between phases, not mid-step.
- Ask MMAC for the original logo file (SVG or high-res transparent PNG).
- Get Involved page is one section for launch — add volunteer sign-up and other ways to help later.
- Service tiles have names only — add one-line descriptions from MMAC.
- `services` and `request_animal_services` likely carry Supabase's default anon/authenticated write grants (blocked by RLS with no policies). Consider a privilege-normalization step like 20260919000000. Found in Slice 2a.
- Public free-text fields (help summary, medical concerns, notes) have no maximum length in Zod or the database. Slice 2b triples the per-animal text per request; consider sensible caps. Found in MMAC-34.
- ~~The admin request list joins `request_animals!inner`, so a request with no animals would not appear at all. Not reachable from the public form; matters once staff can create or edit requests. Found in MMAC-34.~~ Done in MMAC-36 (2026-12-12): the list no longer uses an inner join and shows "No animals recorded"; covered by a test.
- Optional: a fictional three-animal request in `seed.sql` for local demos of Slice 2b. Found in MMAC-34.
- Slice 2a's design (§4.8) promised a prepared down migration, but none was committed. Slice 2b's down migration restores the 2a function, so 2a's own rollback is still missing. Found in MMAC-35.
- ~~`supabase/rollback/` is a new folder for prepared down migrations (kept out of `supabase/migrations` so `db push` never runs them). Mention it in the README or a contributing note. Found in MMAC-35.~~ Done 2026-12-16: README now has a "Database migrations and rollbacks" section.
- ~~`GetHelpForm.tsx` restores a saved attempt with `reset(saved.submission.data)`. That still type-checks now that the data can be v3, so nothing will flag it; MMAC-17 must switch it to `toFormValues`. Found in MMAC-35.~~ Done in MMAC-17 (2026-12-12): restore uses `toFormValues`; a restored v2 attempt shows one animal (tested).
- The session-refresh proxy (`src/lib/supabase/proxy.ts`) ignores `getUser` errors silently. That's fine (pages re-check), but an Auth outage now logs once per page check and not at all in the proxy. Consider whether outage logs need rate limiting or an alert once the pilot is live. Found in MMAC-32.
- After a deploy, a tab still open on the old build calls a Server Action ID that no longer exists ("Failed to find Server Action", per the Next.js docs). For a pending saved attempt, the form treats that as "could not confirm" and offers Retry, which fails the same way until the page is reloaded. Consider telling the applicant to reload when this happens, or pinning action IDs across deploys. Found in MMAC-17. Now MMAC-40.
- Form tests run the component in a `vm` sandbox; RHF only clones plain objects from its own realm, so the shared test harness (`tests/helpers/get-help-form.mjs`) copies the form defaults across. Worth knowing before writing new form tests. Found in MMAC-17.
