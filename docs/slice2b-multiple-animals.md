# Slice 2b — Multiple animals per request

Status: **DRAFT, awaiting Tracy's review.** Nothing in this document has been applied to
code, migrations, or any database. Product decisions in §0 are Tracy's defaults and still
need Stephanie's review.

Scope: let one Get Help request cover **more than one animal**, each with its own details,
health prescreen, and requested services (the Slice 2a per-animal design). Contact,
household, availability, and contribution stay **once per request**.

Goal in one sentence: a household with, say, two cats and a dog submits **one** request
instead of three, and Stephanie sees each animal as its own block in the admin view.

---

## 0. Decisions — Tracy defaults, pending Stephanie review

| # | Decision | Default |
|---|---|---|
| D1 | Max animals per request | **3.** Revisit after MMAC review. Enforced in the form, the Zod schema, and the database function. |
| D2 | Min animals per request | **1.** Same as today. |
| D3 | Per-animal fields | Everything the form asks about the one animal today: details, prescreen, requested services / "Not sure". |
| D4 | Per-request fields | Contact, help summary, contribution, transportation, availability, additional information. Unchanged. |
| D5 | Removing an animal | Allowed for animals 2 and 3 before submit. Animal 1 can't be removed. |

**Why a cap (D1):** AGENTS.md: "Make it extremely easy to ask for help. Do not make it
easy to consume a scarce resource until MMAC has decided to give it to you." A small cap
keeps one request reviewable in one sitting; larger households can contact MMAC or send
a second request.

---

## 1. Current state

What already supports many animals:

- `request_animals` links one request to many animals, unique on
  `(assistance_request_id, animal_id)`.
- `prescreens`, `request_animal_services`, and `request_animals.service_advice_requested`
  are already **per animal** (Slice 2a was designed this way on purpose).
- Admin detail (`CaseAnimals.tsx`) already maps over an **array** of request animals.

What is single-animal today:

- `submit_public_assistance_request` takes one animal as scalar parameters
  (`p_animal_name`, `p_species`, …, `p_service_ids`, `p_service_advice_requested`).
- `getHelpSchema` / the form hold one animal's fields at the top level.
- The submission contract is v2 (v1 still accepted for attempts saved before Slice 2a).

---

## 2. Proposed approach (outline, to be detailed after review)

1. **Contract v3:** submission `data` gains `animals: [...]` (1–3 items, each the current
   per-animal fields). v1 and v2 stay accepted so saved browser attempts still retry
   exactly as saved.
2. **Database function:** a new signature that takes the animals as one `jsonb` array
   and loops inside the same transaction. Validates count 1–3 server-side. All animals
   insert, or none do. Old signatures dropped per the Slice 2a pattern (no CASCADE).
3. **Form:** React Hook Form `useFieldArray` for the animal section, with "Add another
   animal" (hidden at 3) and "Remove". Each animal block has its own heading for
   screen readers ("Animal 2 of 3").
4. **Idempotency:** unchanged. One submission UUID per request, not per animal.
5. **Admin:** no structural change expected; confirm ordering (form order) and headings.

## 3. Open questions

- Should species "Other" still see only "Not sure — I'd like advice" per animal? (Assume yes.)
- Ordering of animals in admin: store a `position` column, or rely on insert order?
- Does the success card need to list the animals submitted?

## 4. Rollout (same shape as Slice 2a)

Migration + SQL tests → application code + Node tests → dev project rollout (backup, dry
run, db push, verify) → browser check → PR and merge to `main`.
**Apply the migration to the dev DB before merging to `main`.**
