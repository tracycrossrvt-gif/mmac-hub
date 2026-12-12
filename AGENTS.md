Before starting any task, read docs/ROADMAP.md. Work only on the current step listed there, and update the roadmap when a step is complete.

# MMAC Hub — Agent Instructions

MMAC Hub is a production-oriented full-stack operations platform and public website for Macon Moves Animal Care (MMAC), a 501(c)(3) animal-welfare nonprofit.

This repository is not a generic animal-rescue website. It supports real operational workflows involving community assistance, animal-care coordination, TNR/community cats, community veterinary clinics, forms and documents, volunteers, resources, and nonprofit financial activity.

When making changes, preserve the product and architectural rules below.

---

## Product North Star

> The system should reduce administrative work, not create it.

Additional principles:

> Collect first. Organize automatically. Ask Stephanie only when a human decision is required.

> Make it extremely easy to ask for help. Do not make it easy to consume a scarce resource until MMAC has decided to give it to you.

> MMAC does not have to personally solve every problem to help someone reach a solution.

> MMAC Hub records the financial story of MMAC's work without trying to become its accounting software.

Prefer simple workflows, low cognitive load, plain language, and minimal administrative ceremony.

---

## Technology

Primary stack:

- Next.js
- TypeScript
- App Router
- Tailwind CSS
- PostgreSQL via Supabase
- Supabase Auth
- Supabase Storage
- Supabase Realtime where justified
- React Hook Form
- Zod
- Vercel

Do not introduce major frameworks, state-management systems, databases, ORMs, component libraries, or infrastructure without a clear architectural reason.

Do not introduce microservices.

MMAC Hub is a modular monolith.

---

## Code Organization

Application code belongs under `src/`.

Prefer domain-oriented organization:

```text
src/
  app/
  features/
    assistance/
    care-cases/
    colonies/
    clinics/
    finances/
    forms/
    resources/
    volunteers/
    partners/
    service-areas/
    auth/

  components/
    ui/
    layout/

  lib/
    supabase/
    permissions/
    validation/
    audit/
    documents/

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
