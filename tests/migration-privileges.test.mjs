/* Execute real migration SQL in disposable, in-memory PGlite PostgreSQL.
 * No Supabase/network connection and no concurrency acceptance claim.
 * Supply an external PGlite module path; no application dependency is added.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const modulePath = process.env.MMAC_PGLITE_MODULE;
const { PGlite } = modulePath ? await import(pathToFileURL(modulePath).href) : {};
const options = { skip: !modulePath && "Set MMAC_PGLITE_MODULE to run actual in-memory migration SQL" };
const directory = "supabase/migrations/";
const prerequisite = "20260919000000_normalize_assistance_request_privileges.sql";
const unit4 = "20260920000000_audited_request_status_workflow.sql";
const migrations = fs.readdirSync(directory).filter((f) => f.endsWith(".sql")).sort();
const sql = (file) => fs.readFileSync(directory + file, "utf8");

async function fixture(t, broad = false, nonSuperuserOwner = false) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key, email text);
    grant usage on schema public to anon, authenticated, service_role;
    ${nonSuperuserOwner ? `create role migration_owner bypassrls;
    grant usage, create on schema public to migration_owner;
    grant usage on schema auth to migration_owner;
    grant references on auth.users to migration_owner;
    set role migration_owner;` : ""}
    ${broad ? `alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;` : ""}
  `);
  for (const file of migrations.filter((f) => f < prerequisite)) await db.exec(sql(file));
  return db;
}

async function catalog(db) {
  return (await db.query(`select c.relowner, c.relacl::text, c.relrowsecurity,
    (select coalesce(jsonb_agg(p order by p.policyname), '[]') from pg_policies p
      where p.schemaname='public' and p.tablename='assistance_requests') as policies,
    (select jsonb_agg(d order by d.oid) from pg_default_acl d) as defaults,
    (select jsonb_agg(m order by m.oid) from pg_auth_members m) as memberships
    from pg_class c where c.oid='public.assistance_requests'::regclass`)).rows[0];
}

async function rejectsMigration(db, pattern) {
  await assert.rejects(db.exec(sql(prerequisite)), (e) => e.code === "P0001" && pattern.test(e.message));
  await db.exec("rollback");
}

async function checkAccess(db) {
  for (const role of ["anon", "authenticated", "service_role"]) {
    for (const statement of [
      "insert into public.assistance_requests (requester_person_id) values ('00000000-0000-4000-8000-000000000001')",
      "update public.assistance_requests set status='accepted'",
      "update public.assistance_requests set status_version=99",
      "delete from public.assistance_requests",
      "truncate public.assistance_requests", // FK dependency is irrelevant: ACL must reject first.
    ]) {
      await db.exec(`begin; set local role ${role};`);
      await assert.rejects(db.exec(statement), (e) => e.code === "42501");
      await db.exec("rollback");
    }
    await db.exec(`begin; set local role ${role};`);
    if (role === "service_role") {
      assert.equal((await db.query("select count(*)::int n from public.assistance_requests")).rows[0].n, 1);
    } else {
      await assert.rejects(db.query("select * from public.assistance_requests"), (e) => e.code === "42501");
    }
    await db.exec("rollback");
  }
}

for (const broad of [false, true]) {
  test(`migration chain and access boundary with ${broad ? "Supabase-style broad" : "restrictive"} defaults`, options, async (t) => {
    const db = await fixture(t, broad);
    t.diagnostic((await db.query("select version() as engine")).rows[0].engine);
    if (broad) await db.exec("grant all on public.assistance_requests to public");
    const before = await catalog(db);
    if (broad) {
      await assert.rejects(db.exec(sql(unit4)), (e) => e.code === "P0001" && /Unexpected effective status write access for anon/.test(e.message));
      await db.exec("rollback");
      assert.equal((await db.query("select exists(select 1 from pg_attribute where attrelid='public.assistance_requests'::regclass and attname='status_version') found")).rows[0].found, false);
    }
    await db.exec(sql(prerequisite));
    const after = await catalog(db);
    for (const key of ["relowner", "relrowsecurity", "policies", "defaults", "memberships"]) assert.deepEqual(after[key], before[key], key);
    // Repeat safely, including after Unit 4: never restore direct status UPDATE.
    await db.exec(sql(prerequisite));
    for (const file of migrations.filter((f) => f > prerequisite)) await db.exec(sql(file));
    await db.exec(sql(prerequisite));
    for (const file of ["public_submission_privileges.sql", "public_submission_idempotency.sql",
      "public_submission_services.sql", "public_submission_animals.sql",
      "assistance_request_events.sql", "assistance_request_status.sql", "unit4_privileges.sql"]) {
      await db.exec(fs.readFileSync("supabase/tests/" + file, "utf8"));
    }
    await db.exec(`insert into public.people (id, first_name, last_name)
      values ('00000000-0000-4000-8000-000000000001','Fictional','Privilege Test');
      insert into public.assistance_requests (requester_person_id)
      values ('00000000-0000-4000-8000-000000000001');`);
    await checkAccess(db);
  });
}

for (const grant of ["select", "update(status)", "insert(help_summary)", "delete", "truncate", "references(status)", "trigger", "maintain"]) {
  test(`inherited ${grant} rejects prerequisite and rolls back direct ACL changes`, options, async (t) => {
    const db = await fixture(t, true);
    await db.exec(`create role unexpected_access; grant ${grant} on public.assistance_requests to unexpected_access; grant unexpected_access to anon;`);
    const before = await catalog(db);
    await rejectsMigration(db, /Unexpected effective request/);
    assert.deepEqual(await catalog(db), before);
  });
}

for (const role of ["authenticated", "service_role"]) {
  test(`inherited status write for ${role} fails closed`, options, async (t) => {
    const db = await fixture(t);
    await db.exec(`create role unexpected_access; grant update(status) on public.assistance_requests to unexpected_access; grant unexpected_access to ${role};`);
    const before = await catalog(db);
    await rejectsMigration(db, /Unexpected effective request UPDATE/);
    assert.deepEqual(await catalog(db), before);
  });
}

test("owner membership without inheritance still fails closed", options, async (t) => {
  const db = await fixture(t, true);
  await db.exec("grant postgres to anon with inherit false, set true");
  const before = await catalog(db);
  await rejectsMigration(db, /can assume the request owner/);
  assert.deepEqual(await catalog(db), before);
});

test("a non-owner with grant options cannot normalize privileges", options, async (t) => {
  const db = await fixture(t, true);
  await db.exec("create role unrelated_migrator; grant usage on schema public to unrelated_migrator; grant all on public.assistance_requests to unrelated_migrator with grant option; set role unrelated_migrator");
  await rejectsMigration(db, /Trusted assistance_requests owner/);
  await db.exec("reset role");
  assert.equal((await db.query("select has_table_privilege('anon','public.assistance_requests','UPDATE') allowed")).rows[0].allowed, true);
});

test("the trusted non-superuser table owner can apply the complete chain", options, async (t) => {
  const db = await fixture(t, true, true);
  assert.equal((await db.query("select rolsuper from pg_roles where rolname=current_user")).rows[0].rolsuper, false);
  for (const file of migrations.filter((f) => f >= prerequisite)) await db.exec(sql(file));
  assert.equal((await db.query("select has_table_privilege('service_role','public.assistance_requests','SELECT') allowed")).rows[0].allowed, true);
  assert.equal((await db.query("select has_any_column_privilege('service_role','public.assistance_requests','UPDATE') allowed")).rows[0].allowed, false);
});

for (const fault of ["NO ACTION", "wrong constraint", "successful statement"]) {
  test(`event deletion assertion rejects ${fault}`, options, async (t) => {
    const db = await fixture(t);
    const state = Number((await db.query("show server_version_num")).rows[0].server_version_num) >= 180000 ? "23001" : "23503";
    if (fault === "NO ACTION") {
      // Deliberately damaged disposable fixture; never changes migration source.
      await db.exec(`alter table public.assistance_request_events
        drop constraint assistance_request_events_assistance_request_id_fkey,
        add constraint assistance_request_events_assistance_request_id_fkey
        foreign key (assistance_request_id) references public.assistance_requests(id) on delete no action;`);
    } else {
      await db.exec(`create function public.test_delete_fault() returns trigger language plpgsql as $$ begin
        ${fault === "wrong constraint" ? `raise exception 'Unrelated failure' using errcode='${state}',
          constraint='unrelated_constraint', schema='public', table='assistance_request_events';` : "return null;"}
        end; $$;
        create trigger test_delete_fault before delete on public.assistance_requests
        for each row execute function public.test_delete_fault();`);
    }
    await assert.rejects(db.exec(fs.readFileSync("supabase/tests/assistance_request_events.sql", "utf8")), (e) => {
      if (fault === "NO ACTION") return e.code === "P0001" && /Expected validated event RESTRICT/.test(e.message);
      if (fault === "successful statement") return e.code === "P0001" && /statement succeeded/.test(e.message);
      return e.code === state && e.constraint === "unrelated_constraint";
    });
    await db.exec("rollback");
  });
}

// Slice 2a: 20261117000000_submit_requested_services.sql
const slice2a = "20261117000000_submit_requested_services.sql";
const v1Call = (key, changes = {}) => {
  const p = { first_name: "Fictional", last_name: "Before2a", phone: "555-0105", species: "dog", help: "Fictional pre-2a request", ...changes };
  return `select assistance_request_id::text id from public.submit_public_assistance_request('${key}'::uuid,
    '${p.first_name}','${p.last_name}','${p.phone}','','','${p.species}','male','unknown',1.50,'','',
    '${p.help}',5.0,'','','unknown','unknown','','','',array['friday','monday'])`;
};
async function chainThrough(t, last, broad = false) {
  const db = await fixture(t, broad);
  for (const file of migrations.filter((f) => f >= prerequisite && f <= last)) await db.exec(sql(file));
  return db;
}

for (const broad of [false, true]) {
  test(`v1 receipts written before Slice 2a still verify after it (${broad ? "broad" : "restrictive"} defaults)`, options, async (t) => {
    const db = await chainThrough(t, "20261012000000_add_public_submission_idempotency.sql", broad);
    t.diagnostic((await db.query("select version() as engine")).rows[0].engine);
    const key = "7d3c8a5e-0b1f-4a8e-9c2d-000000002a01";
    await db.exec("set role service_role");
    const [{ id: original }] = (await db.query(v1Call(key))).rows;
    await db.exec("reset role");
    const receipt = (await db.query("select payload_hash, contract_version from public.public_assistance_submission_receipts")).rows[0];
    await db.exec(sql(slice2a));
    await db.exec("set role service_role");
    // Same submission through the NEW function (old app: new arguments omitted).
    assert.equal((await db.query(v1Call(key))).rows[0].id, original);
    await assert.rejects(db.query(v1Call(key, { help: "Different fictional help" })), (e) => e.code === "PT409");
    await db.exec("reset role");
    assert.deepEqual((await db.query("select payload_hash, contract_version from public.public_assistance_submission_receipts")).rows[0], receipt);
    assert.equal((await db.query("select count(*)::int n from public.assistance_requests")).rows[0].n, 1);
  });
}

test("Slice 2a fails closed on an unexpected submission overload", options, async (t) => {
  const db = await chainThrough(t, "20261012000000_add_public_submission_idempotency.sql");
  await db.exec("create function public.submit_public_assistance_request(p text) returns void language sql as 'select null'");
  await assert.rejects(db.exec(sql(slice2a)), (e) => e.code === "P0001" && /Unexpected submission overload/.test(e.message));
  await db.exec("rollback");
  // Rolled back: the old signature and the stray overload both remain; no new column.
  assert.equal((await db.query("select count(*)::int n from pg_proc where proname='submit_public_assistance_request'")).rows[0].n, 2);
  assert.equal((await db.query("select to_regprocedure('public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[])') is not null ok")).rows[0].ok, true);
  assert.equal((await db.query("select exists(select 1 from pg_attribute where attrelid='public.services'::regclass and attname='is_public_request_option') found")).rows[0].found, false);
});

test("Slice 2a fails closed when a category slug is taken by another row", options, async (t) => {
  const db = await chainThrough(t, "20261012000000_add_public_submission_idempotency.sql");
  await db.exec("insert into public.services (name, slug) values ('Surgery', 'surgery-legacy')");
  await assert.rejects(db.exec(sql(slice2a)), (e) => e.code === "P0001" && /Unexpected public request options/.test(e.message));
  await db.exec("rollback");
});

for (const broad of [false, true]) {
  test(`full chain plus seed, then submission SQL tests (${broad ? "broad" : "restrictive"} defaults)`, options, async (t) => {
    const db = await chainThrough(t, migrations.at(-1), broad);
    t.diagnostic((await db.query("select version() as engine")).rows[0].engine);
    await db.exec(fs.readFileSync("supabase/seed.sql", "utf8"));
    assert.deepEqual((await db.query("select slug from public.services where is_public_request_option order by sort_order")).rows.map((r) => r.slug),
      ["surgery", "medical-care", "vaccine-clinic"]);
    assert.equal((await db.query("select count(*)::int n from public.services where not is_public_request_option")).rows[0].n, 8);
    for (const file of ["public_submission_idempotency.sql", "public_submission_services.sql", "public_submission_animals.sql"]) {
      await db.exec(fs.readFileSync("supabase/tests/" + file, "utf8"));
    }
    // A v2 request with seeded data, read back the way the admin detail page does.
    const key = "7d3c8a5e-0b1f-4a8e-9c2d-000000002a02";
    await db.exec("set role service_role");
    await db.query(`select * from public.submit_public_assistance_request('${key}'::uuid,'Fictional','Seeded','555-0106','','',
      'cat','female','altered',null,'','','Fictional seeded request',null,'','','current','using','','','',array[]::text[],
      2::smallint, array['50000000-0000-0000-0000-000000000103','50000000-0000-0000-0000-000000000101']::uuid[], true)`);
    const rows = (await db.query(`select s.name, ra.service_advice_requested from public.request_animals ra
      join public.request_animal_services ras on ras.request_animal_id = ra.id join public.services s on s.id = ras.service_id
      order by s.sort_order`)).rows;
    await db.exec("reset role");
    assert.deepEqual(rows, [{ name: "Surgery", service_advice_requested: true }, { name: "Vaccine clinic", service_advice_requested: true }]);
  });
}

// Slice 2b (MMAC-35): 20261212000000_submit_multiple_animals.sql and its prepared down migration.
const slice2b = "20261212000000_submit_multiple_animals.sql";
const slice2bDown = fs.readFileSync("supabase/rollback/20261212000000_down_submit_multiple_animals.sql", "utf8");
const signature2a = "public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean)";
const signature2b = signature2a.replace("boolean)", "boolean,jsonb)");
const v2Call = (key, help = "Fictional pre-2b request") => `select assistance_request_id::text id from public.submit_public_assistance_request('${key}'::uuid,
  'Fictional','Before2b','555-0110','','Pre-2b dog','dog','female','unaltered',3,'','',
  '${help}',null,'','','current','using','','','Unknown',array['tuesday'],
  2::smallint, array['50000000-0000-0000-0000-000000000102']::uuid[], true)`;
const v3Call = (key, animals) => `select assistance_request_id::text id from public.submit_public_assistance_request(
  p_submission_id => '${key}'::uuid, p_first_name => 'Fictional', p_last_name => 'After2b', p_phone => '555-0111',
  p_email => '', p_animal_name => null, p_species => null, p_sex => null, p_altered_status => null, p_age_years => null,
  p_breed => null, p_color_description => null, p_help_summary => 'Fictional post-2b request',
  p_stated_contribution_amount => null, p_transportation_notes => '', p_additional_information => '',
  p_rabies_status => null, p_prevention_use_status => null, p_prevention_product => null, p_medical_concerns => null,
  p_last_heat_cycle_notes => null, p_available_days => array[]::text[], p_contract_version => 3::smallint,
  p_animals => '${JSON.stringify(animals)}'::jsonb)`;
const v3Animal = (name, species = "cat") => ({ name, species, sex: "male", altered_status: "altered", age_years: 1,
  breed: null, color_description: null, rabies_status: "unknown", prevention_use_status: "unknown",
  prevention_product: null, medical_concerns: null, last_heat_cycle_notes: null, service_ids: [], service_advice_requested: true });
const receiptsOf = async (db) => (await db.query(`select submission_id::text, assistance_request_id::text, payload_hash, contract_version
  from public.public_assistance_submission_receipts order by submission_id`)).rows;

// Chain through Slice 2a, then write a v1 and a v2 request (with receipts) the way
// the deployed apps did, before the Slice 2b migration exists.
async function databaseWithV1AndV2(t, broad) {
  const db = await chainThrough(t, slice2a, broad);
  await db.exec("set role service_role");
  const [{ id: v1 }] = (await db.query(v1Call("7d3c8a5e-0b1f-4a8e-9c2d-000000002b01"))).rows;
  const [{ id: v2 }] = (await db.query(v2Call("7d3c8a5e-0b1f-4a8e-9c2d-000000002b02"))).rows;
  await db.exec("reset role");
  return { db, v1, v2 };
}

for (const broad of [false, true]) {
  test(`v1 and v2 requests and receipts survive Slice 2b and still replay (${broad ? "broad" : "restrictive"} defaults)`, options, async (t) => {
    const { db, v1, v2 } = await databaseWithV1AndV2(t, broad);
    t.diagnostic((await db.query("select version() as engine")).rows[0].engine);
    const receipts = await receiptsOf(db);
    await db.exec(sql(slice2b));
    // Backfill: each existing request animal is first in its request.
    assert.deepEqual((await db.query(`select assistance_request_id::text id, sort_order from public.request_animals
      order by assistance_request_id`)).rows, [{ id: v1, sort_order: 1 }, { id: v2, sort_order: 1 }].sort((a, b) => a.id.localeCompare(b.id)));
    await db.exec("set role service_role");
    // The same saved attempts, retried after the deploy, replay their original receipts.
    assert.equal((await db.query(v1Call("7d3c8a5e-0b1f-4a8e-9c2d-000000002b01"))).rows[0].id, v1);
    assert.equal((await db.query(v2Call("7d3c8a5e-0b1f-4a8e-9c2d-000000002b02"))).rows[0].id, v2);
    await assert.rejects(db.query(v2Call("7d3c8a5e-0b1f-4a8e-9c2d-000000002b02", "Different fictional help")), (e) => e.code === "PT409");
    await db.exec("reset role");
    assert.deepEqual(await receiptsOf(db), receipts);
    assert.equal((await db.query("select count(*)::int n from public.assistance_requests")).rows[0].n, 2);
    for (const file of ["public_submission_idempotency.sql", "public_submission_services.sql", "public_submission_animals.sql"]) {
      await db.exec(fs.readFileSync("supabase/tests/" + file, "utf8"));
    }
  });
}

test("Slice 2b fails closed on an unexpected submission overload", options, async (t) => {
  const db = await chainThrough(t, slice2a);
  await db.exec("create function public.submit_public_assistance_request(p text) returns void language sql as 'select null'");
  await assert.rejects(db.exec(sql(slice2b)), (e) => e.code === "P0001" && /Unexpected submission overload/.test(e.message));
  await db.exec("rollback");
  // Rolled back: the 2a function and the stray overload remain; no new column.
  assert.equal((await db.query("select count(*)::int n from pg_proc where proname='submit_public_assistance_request'")).rows[0].n, 2);
  assert.equal((await db.query(`select to_regprocedure('${signature2a}') is not null ok`)).rows[0].ok, true);
  assert.equal((await db.query("select exists(select 1 from pg_attribute where attrelid='public.request_animals'::regclass and attname='sort_order') found")).rows[0].found, false);
});

for (const broad of [false, true]) {
  test(`down migration restores Slice 2a on a database with v1/v2 receipts only (${broad ? "broad" : "restrictive"} defaults)`, options, async (t) => {
    const { db, v1, v2 } = await databaseWithV1AndV2(t, broad);
    await db.exec(sql(slice2b));
    const receipts = await receiptsOf(db);
    await db.exec(slice2bDown);
    assert.equal((await db.query(`select to_regprocedure('${signature2a}') is not null ok`)).rows[0].ok, true);
    assert.equal((await db.query(`select to_regprocedure('${signature2b}') is null ok`)).rows[0].ok, true);
    assert.equal((await db.query("select count(*)::int n from pg_proc where proname='submit_public_assistance_request'")).rows[0].n, 1);
    assert.equal((await db.query("select exists(select 1 from pg_attribute where attrelid='public.request_animals'::regclass and attname='sort_order' and not attisdropped) found")).rows[0].found, false);
    assert.equal((await db.query(`select has_function_privilege('anon','${signature2a}','EXECUTE') a, has_function_privilege('service_role','${signature2a}','EXECUTE') s`)).rows[0].a, false);
    // Receipts constraint is back to v1/v2 only.
    await assert.rejects(db.query(`insert into public.public_assistance_submission_receipts (submission_id, assistance_request_id, payload_hash, contract_version)
      values (gen_random_uuid(), '${v1}', '\\x00', 3)`), (e) => e.code === "23514");
    await db.exec("set role service_role");
    assert.equal((await db.query(v1Call("7d3c8a5e-0b1f-4a8e-9c2d-000000002b01"))).rows[0].id, v1);
    assert.equal((await db.query(v2Call("7d3c8a5e-0b1f-4a8e-9c2d-000000002b02"))).rows[0].id, v2);
    await db.exec("reset role");
    assert.deepEqual(await receiptsOf(db), receipts);
    await db.exec(fs.readFileSync("supabase/tests/public_submission_idempotency.sql", "utf8"));
  });
}

for (const blocker of ["a v3 receipt", "a request with two animals"]) {
  test(`down migration stops when ${blocker} exists`, options, async (t) => {
    const { db } = await databaseWithV1AndV2(t, false);
    await db.exec(sql(slice2b));
    await db.exec("set role service_role");
    await db.query(v3Call("7d3c8a5e-0b1f-4a8e-9c2d-000000002b03",
      blocker === "a v3 receipt" ? [v3Animal("Solo cat")] : [v3Animal("First cat"), v3Animal("Second cat")]));
    await db.exec("reset role");
    if (blocker !== "a v3 receipt") {
      // Isolate the animal-count guard: relabel the receipt so only that guard can fire.
      await db.exec("alter table public.public_assistance_submission_receipts drop constraint public_submission_receipts_contract_version_check");
      await db.exec("update public.public_assistance_submission_receipts set contract_version = 2 where contract_version = 3");
      await db.exec("alter table public.public_assistance_submission_receipts add constraint public_submission_receipts_contract_version_check check (contract_version in (1, 2, 3))");
    }
    await assert.rejects(db.exec(slice2bDown), (e) => e.code === "P0001"
      && (blocker === "a v3 receipt" ? /Contract v3 receipts exist/ : /more than one animal/).test(e.message));
    await db.exec("rollback");
    assert.equal((await db.query(`select to_regprocedure('${signature2b}') is not null ok`)).rows[0].ok, true);
  });
}
