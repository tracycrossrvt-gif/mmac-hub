# Slice 2b — Multiple animals per request

Status: **design ready for Tracy's review (MMAC-34), 2026-12-12.** Nothing in this
document has been applied to code, migrations, or any database. Product decisions in §0
are Tracy's defaults and still need MMAC's review (tracked in MMAC-38).

Scope: let one Get Help request cover **up to three animals**, each with its own details,
health prescreen, and requested services (the Slice 2a per-animal design). Contact,
household, help summary, availability, transportation, contribution, and additional
information stay **once per request**.

Goal in one sentence: a household with two cats and a dog submits **one** request
instead of three, it saves atomically under one submission ID, and Stephanie sees each
animal as its own block in the admin view, in the order the applicant entered them.

Follows the structure of docs/slice2a-requested-services.md. Supersedes the 2026-12-09
outline draft.

---

## 0. Decisions — Tracy defaults, pending MMAC review

| # | Decision | Default |
|---|---|---|
| D1 | How many animals per request | **At least 1, up to 3.** Enforced in the form, the Zod schema, and the database function. |
| D2 | Asked **once per request** (shared) | Contact (name, phone, email), "Tell us what you need help with" (help summary), transportation, availability days, additional information, stated contribution. |
| D3 | Asked **per animal** | Name, species, sex, spay/neuter status, age, breed, color/description; rabies status, prevention use and product, medical concerns, last heat cycle; requested services and "Not sure — I'd like advice". Every Slice 2a service rule applies per animal (species "Other" → advice only). |
| D4 | More than 3 animals | No fourth slot. At 3, the form says: "You can add up to 3 animals. If you have more, tell us about them under “Anything else?”" Wording pending MMAC review. |
| D5 | Removing an animal | Animals 2 and 3 have a "Remove" button. Animal 1 can't be removed. No confirmation dialog; the removal is announced. |
| D6 | Adding an animal | "Add another animal" starts a **blank** animal. Nothing is copied from the previous animal (no "same as above"). |
| D7 | Animal order | Kept as entered and **stored**, so admin shows animals in the applicant's order. |
| D8 | Animal labels | "Animal 1", "Animal 2", "Animal 3". Once a name is entered, headings and error messages add it: "Animal 2 (Pepper)". |
| D9 | One contribution | The stated contribution stays one amount for the whole request, not per animal. |
| D10 | Success card | Lists the submitted animals by name (e.g. "We received your request for Biscuit, Pepper and Animal 3"). Unnamed animals use the D8 labels. Decided by Tracy 2026-12-12. |

**Why a cap (D1):** AGENTS.md: "Make it extremely easy to ask for help. Do not make it
easy to consume a scarce resource until MMAC has decided to give it to you." Three keeps
one request reviewable in one sitting and the form short on a phone. Larger groups
(colonies, hoarding situations) are a different conversation for MMAC, not a longer form.

**Why the help summary stays shared (D2):** applicants describe their situation once
("I just moved here and none of my pets are fixed"). Per-animal specifics already have a
home in each animal's medical concerns and service choices. One free-text box per
animal would triple the typing for the common case.

---

## 1. Current state and data changes

### What already supports many animals

- `request_animals` links one request to many animals: unique on
  `(assistance_request_id, animal_id)`, `animal_id → animals on delete restrict`.
- `prescreens` (unique `request_animal_id`), `request_animal_services`, and
  `request_animals.service_advice_requested` are already **per animal**. Slice 2a
  designed them that way on purpose.
- Admin detail (`getRequestDetail.ts`, `CaseAnimals.tsx`) already reads and renders an
  **array** of request animals. `CaseSummary.tsx` already shows "N animals · names" and
  a per-animal requested-services list.

### What is single-animal today

- `submit_public_assistance_request` takes one animal as scalar parameters
  (`p_animal_name`, `p_species`, … `p_service_ids`, `p_service_advice_requested`) and
  inserts exactly one `animals`, `request_animals`, and `prescreens` row.
- `getHelpSchema` and `GetHelpForm.tsx` hold one animal's fields at the top level.
- The submission contract is v2; v1 is still accepted for attempts saved before Slice 2a.
- `request_animals` has **no order column**. Insert order is not a guarantee, and the
  admin list page shows `request_animals[0]` only.

### Rows written per request (after 2b)

| Table | Rows per request | Notes |
|---|---|---|
| `people`, `households`, `household_members` | 1 each | Unchanged. All animals belong to the one household. |
| `assistance_requests` | 1 | Unchanged; holds the shared fields (D2). |
| `animals` | 1–3 | One per submitted animal. |
| `request_animals` | 1–3 | One per animal; new `sort_order` 1..n; `service_advice_requested` per animal. |
| `prescreens` | 1–3 | One per request animal. |
| `request_animal_services` | 0–60 | Per request animal, 0–20 each (Slice 2a bound). Realistically 0–3 each. |
| `request_availability` | 0–7 | Unchanged, shared. |
| `public_assistance_submission_receipts` | 1 | One per submission ID, not per animal. |

### Migration (one new file, e.g. `2026MMDDhhmmss_submit_multiple_animals.sql`)

Wrapped in `begin; … commit;`, same structure as `20261117000000`.

1. **Animal order:** `alter table public.request_animals add column sort_order smallint;`
   - Backfill existing rows: `row_number() over (partition by assistance_request_id order
     by created_at, id)`. Every existing request has exactly one animal, so this sets 1.
     The migration asserts that afterward no row has a null `sort_order`.
   - `check (sort_order is null or sort_order >= 1)` and
     `unique (assistance_request_id, sort_order)`. Nullable so a future staff-side
     "add animal" can choose its own rule; the public function always sets it. The upper
     bound of 3 is a public-form policy, so it lives in the function, not the table.
   - Grant `service_role` SELECT on `request_animals.sort_order` with the
     check-then-grant pattern and NOTICE output from 2a §4.1 / migration step 5.
2. **Receipts accept v3:** find the `check (contract_version in (1, 2))` constraint by
   definition in `pg_constraint` (fail unless found exactly once), drop it, add
   `check (contract_version in (1, 2, 3))`.
3. **Replace the function:** drop the current 25-argument signature (no CASCADE), create
   the new one (§2), revoke/grant EXECUTE, overload guard. See §2.1.
4. **Post-conditions:** same DO block as 2a, extended: exactly one overload; the 22- and
   25-argument signatures resolve to null; EXECUTE only for `service_role`; no app role
   can assume the owner of the function, receipts, `assistance_requests`,
   `request_animals`, `prescreens`, or `request_animal_services`; `service_role` can read
   `sort_order`.
5. `notify pgrst, 'reload schema';`

No change to `animals`, `prescreens`, `services`, or `request_animal_services` schemas.
No seed change is required. A fictional three-animal request in `seed.sql` for local
demos is optional (parked).

### Rollback

- **Code only (most likely):** redeploy the previous Vercel build. It calls the new
  function with v2 arguments, which still work (§3).
- **Database:** a prepared, reviewed (not pre-applied) forward down migration that stops
  if any v3 receipt exists or any request has more than one `request_animals` row
  (unless overridden after deciding what to do with those fictional requests); restores
  the exact 2a function body, grants and guard; restores `check (contract_version in
  (1, 2))`; drops `request_animals.sort_order`. Never a SQL Editor edit.
- **Last resort:** restore the pre-push backup (§6).

---

## 2. Submission contract v3

### 2.1 Function signature

Keep the existing 25 parameters in place and add **one** trailing parameter:

```sql
p_animals jsonb default null
```

Why not a brand-new jsonb-only signature: saved v1 and v2 attempts must replay to the
**same fingerprint** they were first sent with (§3). Keeping the scalar parameters lets
the v1/v2 code path stay byte-for-byte identical. PostgreSQL requires that parameters
after the first default all have defaults, and the per-animal scalars sit before the
defaults, so a v3 call passes them explicitly as `null` (the server action does this;
the RPC is service-role-only, so no other caller exists).

Alternative considered: one jsonb parameter for the whole submission, with v1/v2 mapped
into it by the server action. Rejected because the v1/v2 fingerprints would then depend
on a new mapping being exactly right, and a mistake would turn every pending retry into
a `PT409` conflict.

Overload guard, privileges, `security definer set search_path = ''`, and
`revoke … from public, anon, authenticated, service_role; grant execute … to
service_role` are the same as 2a §4.2 / §4.7.

### 2.2 Inputs

**Shared (scalar, unchanged meaning):** `p_submission_id`, `p_first_name`, `p_last_name`,
`p_phone`, `p_email`, `p_help_summary`, `p_stated_contribution_amount`,
`p_transportation_notes`, `p_additional_information`, `p_available_days`,
`p_contract_version`.

**Per animal (v1/v2):** the existing scalars `p_animal_name` … `p_last_heat_cycle_notes`,
`p_service_ids`, `p_service_advice_requested`.

**Per animal (v3):** `p_animals`, a JSON array of 1–3 objects, in the applicant's order:

```json
[{
  "name": "Pepper", "species": "cat", "sex": "female", "altered_status": "unaltered",
  "age_years": 2, "breed": null, "color_description": "Grey tabby",
  "rabies_status": "unknown", "prevention_use_status": "not_using",
  "prevention_product": null, "medical_concerns": null,
  "last_heat_cycle_notes": "Unknown",
  "service_ids": ["50000000-0000-0000-0000-000000000101"],
  "service_advice_requested": false
}]
```

Every key is required (nullable ones as `null`); unknown keys are rejected.

### 2.3 Server-side rules (inside the function; Zod mirrors the shape rules)

Before the receipt lookup, all raising `PT422 'Invalid submission data'`:

- `p_contract_version in (1, 2, 3)`.
- **v1/v2:** `p_animals is null`, then exactly today's checks.
- **v3:**
  - every per-animal scalar is null, `p_service_ids` is null or empty, and
    `p_service_advice_requested` is null or false (a v3 call can't smuggle a fourth
    animal through the scalars);
  - `jsonb_typeof(p_animals) = 'array'` and `jsonb_array_length(p_animals) between 1
    and 3` (**D1**);
  - each element is an object whose key set is exactly the 14 keys above;
  - each value has the right JSON type (strings or null for text, number or null for
    `age_years`, array of strings for `service_ids`, boolean for
    `service_advice_requested`). Service IDs are matched against a UUID regex **before**
    casting, so a malformed ID raises `PT422` rather than a cast error (which would
    surface as "unconfirmed");
  - per animal, the same rules as today's single animal: species/sex/altered/rabies/
    prevention enums; age 0–999.9; heat-cycle answer required for unaltered females;
    Slice 2a service shape (≤ 20, no nulls, no duplicates, at least one service or
    advice; species `other` → advice only);
  - shared rules (name, contact, help summary, contribution, days) unchanged.

After the replay branch, before any entity insert (same ordering reason as 2a §4.5):
the catalog check runs **for every animal** against its own species. One bad animal
rejects the whole request. The same service may appear on different animals.

Implementation note: to keep one insert path, the function first builds an internal
`v_animals jsonb` — the v3 array as given, or a one-element array built from the v1/v2
scalars — then validates and inserts by looping over it. The v1/v2 **fingerprint** is
still computed from the scalars exactly as today.

### 2.4 One atomic save

For each animal, in array order (`with ordinality`): insert `animals`, then
`request_animals` (with `sort_order` = position and `service_advice_requested`), then
`request_animal_services`, then `prescreens`. People, household, request and
availability insert once, as today. Everything happens inside the one function call, so
all rows commit or none do. No exception suppression; the deferred receipt FK still
forbids an orphan claim.

### 2.5 Idempotency (existing submission ID)

- One submission UUID per request, as today. No per-animal IDs.
- **v1 and v2 fingerprints are frozen**: the same `jsonb_build_object(...)` and the same
  v2 `||` extension, byte for byte.
- **v3 fingerprint:** the shared fields with the same normalization (`nullif`,
  `trim_scale`, sorted days), `'contract_version', 3`, plus `'animals'`: a JSON array,
  in submitted order, of one canonical object per animal (same per-field normalization
  as v1; `service_ids` sorted as `uuid`). Built with `jsonb_build_object` per animal and
  `jsonb_agg(... order by ordinality)` to stay well under the 100-argument limit.
- Consequences: same ID + same animals in the same order → same receipt. Same ID +
  animals **reordered**, added, removed or edited → `PT409`. Order is part of the data
  (D7), and the browser never reorders a saved attempt, so this can't happen from the
  real client. Services reordered within one animal → same receipt.
- Replay comparison is unchanged: `contract_version` or `payload_hash` differs → `PT409`.

### 2.6 Server action (`submitGetHelpRequest.ts`)

- `getHelpSubmissionSchema` becomes a three-way union: v3 (`contractVersion: 3`), v2
  (`contractVersion: 2`), v1 (no `contractVersion`). Strict envelopes, as now.
- v3: sends `p_contract_version: 3`, shared fields, per-animal scalars as `null`,
  `p_service_ids: []`, `p_service_advice_requested: false`, and `p_animals` built from
  `data.animals` (age converted to a number, empty optional text sent as `null`).
- v1/v2: exactly today's call, plus nothing (`p_animals` is omitted and defaults to
  null).
- Error mapping unchanged: `PT409` → `submission_conflict`; everything else →
  `unconfirmed`. Fixed log messages only.

### 2.7 Zod (`getHelpSchema.ts`)

- Split today's `baseFields` into `sharedFields` and `animalFields`.
- `animalSchema` = `animalFields` + `serviceIds` + `serviceAdviceRequested`, with the
  heat-cycle rule, services-required rule, and species-"other" rule moved onto the
  animal object (paths stay relative to the animal, e.g. `["animals", 1, "serviceIds"]`).
- `getHelpSchema` (v3) = `sharedFields` + `animals: z.array(animalSchema).min(1).max(3,
  "You can add up to 3 animals.")`, plus the contact rule.
- `getHelpV2Schema` = today's `getHelpSchema`, frozen. `getHelpV1Schema` unchanged.
- `fieldsPassed` must look one level deeper for animal rules (the field is
  `path[2]` under `["animals", i, …]`, and only issues for that same animal count).

---

## 3. Compatibility with saved attempts

A browser tab can hold a pending attempt saved **before** the 2b deploy: v1 (before
Slice 2a) or v2 (Slice 2a). It must still retry and replay exactly as saved.

- **Storage record unchanged:** key `mmac.public-assistance-attempt.v1`, record
  `version: 1`, same guard key. Only the submission inside gains a v3 shape.
  `attemptSchema` already embeds `getHelpSubmissionSchema`, so adding v3 to that union
  is the only change. A v1 or v2 snapshot parses against its own frozen schema.
- **Retry sends the snapshot as saved.** The action routes v1/v2 to today's scalar call;
  the database computes today's fingerprint; a committed attempt replays its original
  receipt and an uncommitted one creates a single-animal request.
- **Display of an old snapshot:** the form restores a pending attempt with
  `reset(saved.submission.data)`. A v1/v2 snapshot is flat, so a small pure mapper
  `toFormValues(submission)` turns it into the v3 form shape (one animal) **for display
  only**. The form stays disabled while an attempt exists (unchanged), and retry always
  sends `attempt.submission`, never the displayed form values.
- `freezeAttempt` also freezes `data.animals`, each animal object, and each animal's
  `serviceIds`.
- `beginSubmissionAttempt` creates `contractVersion: 3`. Once MMAC-17 ships, no new v2
  attempts are created; v2 acceptance in the database is retired later by a parked
  follow-up migration (with v1), once no saved attempts can remain.
- Before MMAC-17 ships (after MMAC-35), the form still creates v2 attempts. That is
  fine: v2 stays fully supported.

---

## 4. Form flow (`GetHelpForm.tsx`)

### 4.1 Layout

Card order changes from today's single-animal flow to:

1. About You (unchanged)
2. **One card per animal** — "Animal 1", "Animal 2 (Pepper)", … Each holds, in order:
   animal details (today's "About Your Animal"), **Health & prevention** (h3), and
   **Which services are you asking about for Pepper?** (the Slice 2a fieldset, moved
   here from "What Help Do You Need?").
3. "Add another animal" button, or the D4 limit message at 3.
4. What Help Do You Need? — now only the shared help summary textarea.
5. Transportation & Availability, Anything Else?, Your Contribution (unchanged).

Uses React Hook Form `useFieldArray({ name: "animals" })` with `field.id` keys. Default
values: one blank animal.

### 4.2 Add and remove

- **Add:** a secondary button "Add another animal" below the last animal card,
  `min-h-11`, full width below `sm`. It appends a blank animal (D6), moves focus to the
  new card's heading (`tabIndex={-1}`), and a polite live region says "Animal 2 added."
  At 3 animals the button is replaced by the D4 message (not just disabled, so nobody
  hunts for a dead control).
- **Remove:** on animals 2 and 3 only (D5). Accessible name names the animal: "Remove
  Animal 2 (Pepper)". On remove, later animals renumber, focus moves to the heading of
  the animal above, and the live region says "Animal 2 (Pepper) removed. 2 animals in
  this request." Errors for the removed animal disappear with it.
- Species pruning from 2a works per animal; its announcement names the animal: "Animal
  2: Surgery was removed. For other animals, choose “Not sure” …" One shared polite live
  region serves add, remove and prune announcements.

### 4.3 Per-animal fields and IDs

- Every per-animal control gets an index-based id, e.g. `animal-2-species`,
  `animal-2-service-first`, `animal-2-last-heat-cycle`. Labels, `aria-describedby`, and
  `FieldError` ids follow the same pattern, so nothing collides across animals.
- Each animal card is a `<section aria-labelledby="animal-2-heading">`; the services
  group stays a `<fieldset>` with a `<legend>`.
- Heat-cycle and services rules apply per animal (D3).

### 4.4 Errors that name the animal

- `errorFields` becomes a function of the animal count: shared fields first in form
  order, then for each animal its fields in form order, then the shared fields after the
  animal cards. Summary order matches visual order.
- Summary entries for animal fields are prefixed: **"Animal 2 (Pepper): Select a
  species."** Unnamed: "Animal 2: Select a species." Links target the indexed id.
- Inline errors keep today's wording; the card heading and legend give context.
- Array-level errors ("You can add up to 3 animals.") can't happen from the UI but are
  mapped to the add button area for completeness.
- On failed submit, focus moves to the error summary (unchanged).

### 4.5 Keyboard, screen reader, and 375px

- Tab order follows visual order; add/remove are real `<button type="button">`s.
- Headings: card h2 "Animal 2 (Pepper)", subsections h3. A screen-reader user can jump
  between animals by heading.
- No drag-to-reorder, no accordions, no modals.
- At 375px: single column, full-width add/remove buttons, the remove button sits at the
  top of the card next to the heading (wrapping below it if needed), tap targets ≥ 44px.
  Verify at 375 / 768 / 1280 with one and three animals.

### 4.6 Success card

The success card lists the submitted animals by name (D10): "We received your request
for Biscuit, Pepper and Animal 3." It joins the names as a list ("Biscuit", "Biscuit and
Pepper", "Biscuit, Pepper and Animal 3"). An unnamed animal uses its D8 label, based on its
position in the submission.

- **Names come from the saved attempt**, never from the live form values. They're read
  from `attempt.submission.data.animals` (or `animalName` for a one-animal v1/v2
  attempt) when the success result arrives. They're correct after a retry, and after a
  reload while the attempt is still pending, because both use the same frozen snapshot.
- **After a reload once the request is complete:** `finishSubmissionAttempt` replaces
  the record with only `submissionId` and `requestId`, so no submitted data survives
  confirmed success. The names aren't available then, and the card falls back to "We
  received your request." Keeping names in the completed record would change that
  privacy rule, so it's a separate decision (not proposed here).
- Names are rendered as text (no HTML) and are part of the card's existing status
  announcement.

---

## 5. Admin view

### 5.1 Request detail (`/admin/requests/[requestId]`)

- `getRequestDetail` adds `sort_order` to the `request_animals` select and schema
  (nullable). After parsing, the loader sorts animals by `sort_order` (nulls last), then
  `created_at`, then `id`. Sorting in the loader keeps the order deterministic and
  testable without relying on PostgREST nested ordering.
- `CaseAnimals` already renders every animal. Heading becomes "Animal 2 of 3 · Pepper ·
  cat" when there is more than one; a single-animal request keeps today's heading.
- `CaseSummary` already shows "3 animals · Pepper, Biscuit, Unnamed animal" and lists
  requested services per animal. It uses the sorted order; no other change.
- **Old single-animal requests:** backfilled `sort_order = 1`, display exactly as today.

### 5.2 Request list (`/admin/requests`)

- Today it shows `request_animals[0]` only. It selects `sort_order`, sorts each
  request's animals the same way, and shows:
  - one animal: "Belikin · dog" (unchanged);
  - more: "3 animals: Pepper (cat), Biscuit (dog), Unnamed animal (cat)".
- The shared ordering helper lives next to `caseDisplay.ts` so both pages use it.

---

## 6. Tests and rollout

### SQL (`supabase/tests/public_submission_animals.sql`, same harness; everything rolls back)

1. Single function / overload guard: one overload; 22- and 25-argument signatures null.
2. Valid v3 with three animals (dog + Surgery, cat + advice, other + advice) → 3
   `animals`, 3 `request_animals` with `sort_order` 1, 2, 3, 3 `prescreens`, correct
   service rows and advice flags per animal, one receipt with `contract_version = 3`.
3. Zero animals, four animals, `p_animals` not an array → `PT422`, no rows.
4. Unknown key, missing key, wrong JSON type, malformed UUID string → `PT422`.
5. v3 with any per-animal scalar set → `PT422`.
6. One invalid animal among valid ones (bad enum; unaltered female with no heat-cycle
   answer; `other` + Surgery; non-public service) → `PT422`, **no rows at all**.
7. Same service on two animals → accepted.
8. Replay same v3 payload → same request ID, no new rows. Services reordered within an
   animal → same receipt. Animals reordered, one removed, or one edited → `PT409`.
9. Replay after a used option is deactivated → original receipt (2a ordering kept).
10. v2 compatibility: today's v2 call → single-animal request, `sort_order = 1`; replay
    → same receipt. v1 likewise. v1/v2 call with `p_animals` set → `PT422`.
11. A v2 receipt replayed as v3 (or the reverse) → `PT409`.
12. Backfill: a pre-existing request animal ends with `sort_order = 1`; unique
    `(assistance_request_id, sort_order)` rejects a duplicate.
13. Privileges: anon/authenticated can't EXECUTE; service_role can read `sort_order`.

`public_submission_idempotency.sql` and `public_submission_services.sql` must pass
**unchanged**: they are the v1 and v2 compatibility tests.

### Node (`node --test`)

- Schema: 1–3 animals; per-animal rules and paths; `fieldsPassed` per animal; v1, v2,
  v3 envelopes; v2 data can't be relabelled v3 and vice versa.
- `assistance-submission.test.mjs`: v3 sends `p_animals` in order with scalars null;
  v1/v2 calls unchanged (snapshot of the argument object); error mapping unchanged; no
  submitted values in logs.
- `public-submission-attempt.test.mjs`: v1, v2, v3 snapshots restore and retry as saved;
  nested freezing; tampered snapshot rejected; `toFormValues` maps v1/v2 to one animal.
- Form: add to 3 then limit message; remove 2 of 3 renumbers and moves focus;
  announcements; indexed ids unique; summary prefixes and order; species pruning per
  animal; restored v2 attempt displays one animal and stays disabled.
- Admin: detail sorts by `sort_order` with nulls last; multi-animal headings; list
  count line; single-animal display unchanged.

### PGlite migration rehearsal

Extend `tests/migration-privileges.test.mjs`: full chain + new migration + seed in fresh
PGlite, then all three submission SQL files. Include a database that already holds
v1 and v2 requests and receipts before the new migration runs, then confirm they replay.
Run on PGlite 0.3.14 (PG 17.5) and 0.5.8 (PG 18.3) with `MMAC_PGLITE_MODULE`. Rehearse
the down migration on a database with v1/v2 receipts only. Then `npx tsc --noEmit`,
`npm run lint`, `npm run build`, `git diff --check`.

### Rollout to the dev project (live demo database)

Same steps as 2a §6: backup (schema + data, outside the repo) → `migration list` shows
25 applied, 1 pending → `db push --dry-run` (stop unless the only pending file is this
one and the linked project is dev) → `db push`, save NOTICEs → verify (26 recorded; one
function with the new signature; EXECUTE only service_role; receipts check `in (1, 2,
3)`; `sort_order` present and no nulls; run the new SQL test file).

**Apply the migration to the dev DB BEFORE merging MMAC-35 to `main`.** Migration first
is safe: the deployed app's v2 call still works because `p_animals` defaults to null.
Code first would break the live demo: the new admin pages read `sort_order` and the new
action calls a parameter that doesn't exist yet.

Production (Phase 4.5) is unaffected until the planned `db push` of all migrations.

---

## 7. How the work maps to tickets

| Ticket | Delivers | Depends on | Merge gate |
|---|---|---|---|
| **MMAC-35 — Save** | Migration (§1), function (§2), down migration (reviewed, not applied), SQL tests, PGlite rehearsal; Zod v3 + v2 freeze, submission union, server action, attempt-library v3 support and `toFormValues`; Node tests for those. The form keeps creating v2 attempts. | MMAC-34 approved | **Migration applied to dev DB (§6) before merge.** |
| **MMAC-36 — Admin view** | `sort_order` in detail select/schema, loader sorting, multi-animal headings, list count line, shared ordering helper; tests. | MMAC-35 merged (needs `sort_order`) | Normal PR. |
| **MMAC-17 — Form** | `useFieldArray` layout (§4), add/remove, per-animal ids and errors, live region, `beginSubmissionAttempt` → v3; success card lists the animals (§4.6, D10), with a test covering one, two and three animals, unnamed labels, names after a retry, and the fallback after a reload once complete; form tests; 375/768/1280 check; browser end-to-end with three fictional animals. When the form switches to v3, rename getHelpSchema → getHelpV2Schema (frozen) and getHelpV3Schema → getHelpSchema, per §2.7. | MMAC-35 merged | Normal PR, after MMAC-36. |

Recommended order: **35 → 36 → 17**, so the admin view can show multi-animal requests
in the right order before the public form can create them.

---

## 8. For MMAC's review

Confirm or change Tracy's defaults (§0, D1–D10), plus:

1. Is 3 the right limit? What should someone with more animals do (D4)?
2. Is one "Tell us what you need help with" box for the whole request enough, or do you
   want a short note per animal?
3. Confirm: should the success card list the animals (D10)?
4. Are households with many animals (colonies, community cats) something the Get Help
   form should route elsewhere, rather than a longer form?
