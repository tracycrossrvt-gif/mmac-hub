// Slice 2b (MMAC-36): admin sees every animal in a request, in the applicant's order.
// Fictional data only.
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { appLoader } from "./helpers/load-app.mjs";
import { caseFixture } from "./fixtures/case.mjs";

const plain = (value) => JSON.parse(JSON.stringify(value));
const order = appLoader()("src/features/assistance/components/animalOrder.ts");
const { sortRequestAnimals, requestAnimalsLine } = order;

// Request-animal rows as PostgREST returns them; ids are fixed so tie-breaks are checkable.
const row = (n, name, species, sort_order, created_at = "2026-12-12T12:00:00Z") => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, sort_order, created_at, animal: { name, species },
});
const names = (rows) => plain(rows.map((r) => r.animal.name));
const pepper = row(1, "Pepper", "cat", 1);
const biscuit = row(2, "Biscuit", "dog", 2);
const unnamed = row(3, null, "cat", 3);

// --- Ordering helper ---------------------------------------------------------------

test("animals sort by sort_order, whatever order they arrive in", () => {
  assert.deepEqual(names(sortRequestAnimals([unnamed, pepper, biscuit])), ["Pepper", "Biscuit", null]);
  const input = [biscuit, pepper];
  sortRequestAnimals(input);
  assert.deepEqual(names(input), ["Biscuit", "Pepper"], "input is not mutated");
});

test("null sort_order goes last, then created_at, then id", () => {
  const staffAdded = row(4, "Staff added", "dog", null, "2026-01-01T00:00:00Z");
  assert.deepEqual(names(sortRequestAnimals([staffAdded, biscuit, pepper])), ["Pepper", "Biscuit", "Staff added"]);
  const older = row(5, "Older", "dog", null, "2026-01-01T00:00:00Z");
  const newer = row(6, "Newer", "dog", null, "2026-02-01T00:00:00Z");
  const sameTimeHigherId = row(9, "Same time, higher id", "dog", null, "2026-01-01T00:00:00Z");
  assert.deepEqual(names(sortRequestAnimals([newer, sameTimeHigherId, older])), ["Older", "Same time, higher id", "Newer"]);
  // Equal sort_order (not possible under the unique constraint) still resolves by time, then id.
  assert.deepEqual(names(sortRequestAnimals([row(8, "B", "dog", 1), row(7, "A", "dog", 1)])), ["A", "B"]);
});

test("request list line: none, one (unchanged format) and several", () => {
  assert.equal(requestAnimalsLine([]), "No animals recorded");
  assert.equal(requestAnimalsLine([row(1, "Belikin", "dog", 1)]), "Belikin · dog");
  assert.equal(requestAnimalsLine([row(1, null, "cat", 1)]), "Unnamed animal · cat");
  assert.equal(requestAnimalsLine([pepper, biscuit]), "2 animals: Pepper (cat), Biscuit (dog)");
  assert.equal(requestAnimalsLine([pepper, biscuit, unnamed]), "3 animals: Pepper (cat), Biscuit (dog), Unnamed animal (cat)");
});

// --- Request detail ------------------------------------------------------------------

function detailHarness(request) {
  const selects = [];
  const chain = (data) => {
    const query = {
      select: (columns) => { selects.push(columns); return query; },
      eq: () => query, order: () => query, limit: () => query, lt: () => query,
      maybeSingle: async () => ({ data: request, error: null }),
      then: (resolve) => resolve({ data, error: null }),
    };
    return query;
  };
  const load = appLoader({
    "@/features/auth/server/requireAdmin": { requireAdmin: async () => ({}) },
    "@/lib/supabase/admin": { createAdminClient: () => ({ from: (table) => chain(table === "assistance_request_events" ? [] : null) }) },
  });
  return { selects, getRequestDetail: load("src/features/assistance/server/getRequestDetail.ts").getRequestDetail };
}

// caseFixture animals renamed and reordered; three animals arrive out of order.
function threeAnimalRequest() {
  const request = caseFixture();
  const [dog, cat] = request.request_animals;
  request.request_animals = [
    { ...cat, id: "00000000-0000-4000-8000-000000000003", sort_order: 3, animal: { ...cat.animal, name: null } },
    { ...cat, id: "00000000-0000-4000-8000-000000000001", sort_order: 1, animal: { ...cat.animal, name: "Pepper" } },
    { ...dog, id: "00000000-0000-4000-8000-000000000002", sort_order: 2, animal: { ...dog.animal, name: "Biscuit" } },
  ];
  return request;
}

test("detail selects sort_order and created_at, and sorts animals into the applicant's order", async () => {
  const fixture = threeAnimalRequest();
  const h = detailHarness(fixture);
  const { request } = await h.getRequestDetail(fixture.id);
  assert.match(h.selects[0], /request_animals \(\s*id, sort_order, created_at,/);
  assert.deepEqual(plain(request.request_animals.map((a) => a.animal.name)), ["Pepper", "Biscuit", null]);
});

test("detail accepts a null sort_order and puts that animal last", async () => {
  const request = threeAnimalRequest();
  request.request_animals[1].sort_order = null; // Pepper
  const { request: parsed } = await detailHarness(request).getRequestDetail(request.id);
  assert.deepEqual(plain(parsed.request_animals.map((a) => a.animal.name)), ["Biscuit", null, "Pepper"]);
});

test("detail schema requires the sort_order key and created_at on every animal", () => {
  const { requestDetailSchema } = appLoader({ "@/lib/supabase/admin": {}, "@/features/auth/server/requireAdmin": {} })(
    "src/features/assistance/server/getRequestDetail.ts");
  for (const key of ["sort_order", "created_at"]) {
    const request = caseFixture();
    delete request.request_animals[0][key];
    assert.equal(requestDetailSchema.safeParse(request).success, false, key);
  }
});

const load = appLoader();
const { CaseAnimals } = load("src/features/assistance/components/CaseAnimals.tsx");
const { CaseSummary } = load("src/features/assistance/components/CaseSummary.tsx");
const headings = (html) => [...html.matchAll(/<h3 class="text-lg font-semibold">(.*?)<\/h3>/g)].map((m) => m[1].replaceAll("<!-- -->", ""));

test("animal headings: an old single-animal request keeps its original heading", () => {
  const request = caseFixture();
  request.request_animals = [request.request_animals[0]]; // backfilled sort_order 1
  assert.deepEqual(headings(renderToStaticMarkup(createElement(CaseAnimals, { animals: request.request_animals }))), ["Roscoe · Dog"]);
  request.request_animals[0].sort_order = null;
  assert.deepEqual(headings(renderToStaticMarkup(createElement(CaseAnimals, { animals: request.request_animals }))), ["Roscoe · Dog"]);
});

test("animal headings: two and three animals are numbered in order", async () => {
  assert.deepEqual(headings(renderToStaticMarkup(createElement(CaseAnimals, { animals: caseFixture().request_animals }))),
    ["Animal 1 of 2 · Roscoe · Dog", "Animal 2 of 2 · Pigeon · Cat"]);
  const { request } = await detailHarness(threeAnimalRequest()).getRequestDetail(threeAnimalRequest().id);
  assert.deepEqual(headings(renderToStaticMarkup(createElement(CaseAnimals, { animals: request.request_animals }))),
    ["Animal 1 of 3 · Pepper · Cat", "Animal 2 of 3 · Biscuit · Dog", "Animal 3 of 3 · Unnamed animal · Cat"]);
});

test("case summary lists animals and their services in the sorted order", async () => {
  const { request } = await detailHarness(threeAnimalRequest()).getRequestDetail(threeAnimalRequest().id);
  const html = renderToStaticMarkup(createElement(CaseSummary, { request })).replaceAll("<!-- -->", "");
  assert.match(html, /3 animals · Pepper, Biscuit, Unnamed animal/);
  const serviceLines = [...html.matchAll(/<span class="font-medium">(.*?): <\/span>/g)].map((m) => m[1]);
  assert.deepEqual(serviceLines, ["Pepper", "Biscuit", "Unnamed animal"]);
});

// --- Request list ----------------------------------------------------------------------

async function renderList(rows) {
  const selects = [];
  const query = {
    select: (columns) => { selects.push(columns); return query; },
    order: () => query, returns: async () => ({ data: rows, error: null }),
  };
  const listLoad = appLoader({
    "@/lib/supabase/admin": { createAdminClient: () => ({ from: () => query }) },
    "@/features/auth/server/requireAdmin": { requireAdmin: async () => ({}) },
    "@/features/auth/components/SignOutButton": { SignOutButton: () => null },
    "next/link": { __esModule: true, default: (props) => createElement("a", { href: props.href }, props.children) },
  }, {}, { Date });
  const html = renderToStaticMarkup(await listLoad("src/app/admin/requests/page.tsx").default());
  const lines = [...html.matchAll(/<p class="mt-1">(.*?)<\/p>/g)].map((m) => m[1].replaceAll("<!-- -->", ""));
  return { selects, lines };
}
const listRequest = (n, animals) => ({ id: `10000000-0000-4000-8000-00000000000${n}`, status: "new", help_summary: "Fictional",
  submitted_at: "2026-12-12T12:00:00Z", requester: { first_name: "Fictional", last_name: `Requester ${n}` }, request_animals: animals });

test("request list: one, two and three animals, sorted; old single-animal requests unchanged", async () => {
  const { lines } = await renderList([
    listRequest(1, [row(1, "Belikin", "dog", 1)]),
    listRequest(2, [biscuit, pepper]),
    listRequest(3, [unnamed, biscuit, pepper]),
    listRequest(4, [row(4, "Legacy", "cat", null)]),
  ]);
  assert.deepEqual(lines, ["Belikin · dog", "2 animals: Pepper (cat), Biscuit (dog)",
    "3 animals: Pepper (cat), Biscuit (dog), Unnamed animal (cat)", "Legacy · cat"]);
});

test("request list: a request with no animals still appears", async () => {
  const { selects, lines } = await renderList([listRequest(1, []), listRequest(2, [row(1, "Belikin", "dog", 1)])]);
  assert.deepEqual(lines, ["No animals recorded", "Belikin · dog"]);
  assert.doesNotMatch(selects[0], /request_animals!inner/);
  assert.match(selects[0], /request_animals \(\s*id,\s*sort_order,\s*created_at,/);
});
