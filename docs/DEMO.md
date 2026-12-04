# MMAC Hub — Demo Guide

A short guide for demoing MMAC Hub to MMAC leadership.

## 1. Purpose

Give a 5-minute walkthrough of the live demo (https://mmac-hub.vercel.app), then hand over the mouse.

**Goal:** sign-off to start the pilot.

## 2. Before the meeting

- **Warm up the site 10–15 minutes ahead.** Open the home page, `/get-help`, and the admin request list. Free-tier Supabase and Vercel are slow after idle.
- **Sign in to admin in advance** in one window.
- **Use a fresh incognito window for any live submission.** The form locks after a successful submit to prevent duplicates.
- **Demo data:** fictional requests only (555-01xx phone numbers, example.com emails). Older "Test" requests remain because request history is append-only by design.

## 3. Walkthrough script

1. **Home** — the public front door: MMAC brand, Macon/Jackson/Rabun Counties, one clear action.
2. **Get Help** — plain-language form, broad service categories (Surgery, Medical care, Vaccine clinic, Not sure), rabies note. Scroll; don't submit.
3. **Admin sign-in** — staff-only access.
4. **Request queue** — every request lands here, newest first, with status.
5. **Request detail** — the requester, the animal, requested services ("Biscuit: Surgery"), the prescreen.
6. **Timeline** — status change and call note, each recorded with who and when.

**Close:** "Requests come in organized, nothing gets lost, and every action is recorded."

## 4. Known limitations (mention if asked)

- **Free tiers.** The demo is slow after idle, and the database pauses after a week of inactivity. The pilot uses a paid Supabase plan (~$25/month).
- **No email alert on new requests yet.** Pilot item.
- **One request per browser tab.** "Submit another request" is a pilot item.
- **One animal per request.** Multiple animals is the next build slice (2b).

## 5. Questions for MMAC

### Pilot setup

- Who should receive an email when a new request comes in?
- Who needs an admin login?
- **Account ownership:** should the Supabase and Vercel accounts belong to MMAC? Can MMAC cover a paid Supabase plan (~$25/month) so the site stays fast and never pauses?
- **Privacy:** how long should requests be kept, and who may see them?

### Intake content

- Are "Surgery", "Medical care", "Vaccine clinic" and "Not sure" the right public categories? Any wording changes?
- Should each category have a one-line description?
- Should "Other" species (e.g. rabbits) see any categories, or only "Not sure"?
- One-line descriptions for the Our Programs service tiles.

### Assets

- The original MMAC logo file (SVG or high-resolution PNG).
- A photo for the Our Programs page.

### What comes next

- After intake, what slows MMAC down most today: tracking cases, scheduling appointments, coordinating with vets, or something else? (This sets the order of the next modules.)
