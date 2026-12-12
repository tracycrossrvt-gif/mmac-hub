-- Slice 2b multiple animals per request (MMAC-35). Disposable development database only.
-- Run as the trusted database owner. All fixtures roll back.
begin;
create function pg_temp.assert_true(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Assertion failed: %', message; end if; end; $$;
create function pg_temp.expect_error(statement text, expected_state text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlstate = expected_state then return; end if;
    raise exception 'Expected %, got % (%)', expected_state, sqlstate, sqlerrm;
  end;
  raise exception 'Expected error %', expected_state;
end; $$;

-- Option IDs fixed by the Slice 2a migration; 0001 is a detailed (non-public) service.
select set_config('t.surgery', '50000000-0000-0000-0000-000000000101', true);
select set_config('t.medical', '50000000-0000-0000-0000-000000000102', true);
select set_config('t.vaccine', '50000000-0000-0000-0000-000000000103', true);
select set_config('t.detailed', '50000000-0000-0000-0000-000000000001', true);
insert into public.services (id, name, slug, species_scope)
values (current_setting('t.detailed')::uuid, 'Spay / Neuter', 'spay-neuter', 'all') on conflict do nothing;

-- One fictional animal (v3 JSON shape); changes override keys, '-key' removes one.
create function pg_temp.animal(changes jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'name','Test dog','species','dog','sex','male','altered_status','unknown','age_years',3,
    'breed',null,'color_description',null,'rabies_status','unknown','prevention_use_status','unknown',
    'prevention_product',null,'medical_concerns',null,'last_heat_cycle_notes',null,
    'service_ids',jsonb_build_array(current_setting('t.surgery')),'service_advice_requested',false) || changes; $$;
-- Three valid animals: dog + Surgery, cat + advice, other + advice.
create function pg_temp.three() returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.animal(),
    pg_temp.animal('{"name":"Test cat","species":"cat","sex":"female","altered_status":"altered","service_ids":[],"service_advice_requested":true}'),
    pg_temp.animal('{"name":null,"species":"other","sex":"unknown","age_years":null,"service_ids":[],"service_advice_requested":true}')); $$;

-- v3 caller: shared fields, per-animal scalars null, animals in p_animals.
-- scalars lets a test set a per-animal scalar that v3 must refuse.
create function pg_temp.submit_v3(k uuid, animals jsonb, scalars jsonb default '{}', help text default 'Fictional animals test')
returns table (assistance_request_id uuid, status text) language sql as $$
  select * from public.submit_public_assistance_request(
    p_submission_id => k, p_first_name => 'Fictional', p_last_name => 'Animals', p_phone => '555-0107',
    p_email => '', p_animal_name => scalars->>'animal_name', p_species => scalars->>'species', p_sex => null,
    p_altered_status => null, p_age_years => null, p_breed => null, p_color_description => null,
    p_help_summary => help, p_stated_contribution_amount => 15, p_transportation_notes => '',
    p_additional_information => '', p_rabies_status => null, p_prevention_use_status => null,
    p_prevention_product => null, p_medical_concerns => null, p_last_heat_cycle_notes => null,
    p_available_days => array['wednesday','monday'], p_contract_version => 3::smallint,
    p_service_ids => coalesce(array(select jsonb_array_elements_text(scalars->'service_ids'))::uuid[], '{}'),
    p_service_advice_requested => coalesce((scalars->>'advice')::boolean, false),
    p_animals => animals);
$$;
-- v2 caller (the deployed Slice 2a app) and v1 caller (new arguments omitted).
create function pg_temp.submit_v2(k uuid, animals jsonb default null)
returns table (assistance_request_id uuid, status text) language sql as $$
  select * from public.submit_public_assistance_request(
    p_submission_id => k, p_first_name => 'Fictional', p_last_name => 'TwoA', p_phone => '555-0108',
    p_email => '', p_animal_name => 'Single dog', p_species => 'dog', p_sex => 'male',
    p_altered_status => 'unknown', p_age_years => 2.50, p_breed => '', p_color_description => '',
    p_help_summary => 'Fictional v2 test', p_stated_contribution_amount => null, p_transportation_notes => '',
    p_additional_information => '', p_rabies_status => 'unknown', p_prevention_use_status => 'unknown',
    p_prevention_product => '', p_medical_concerns => '', p_last_heat_cycle_notes => '',
    p_available_days => array[]::text[], p_contract_version => 2::smallint,
    p_service_ids => array[current_setting('t.surgery')::uuid], p_service_advice_requested => false,
    p_animals => animals);
$$;
create function pg_temp.submit_v1(k uuid, animals jsonb default null)
returns table (assistance_request_id uuid, status text) language sql as $$
  select * from public.submit_public_assistance_request(
    p_submission_id => k, p_first_name => 'Fictional', p_last_name => 'Legacy', p_phone => '555-0109',
    p_email => '', p_animal_name => '', p_species => 'cat', p_sex => 'female', p_altered_status => 'altered',
    p_age_years => null, p_breed => '', p_color_description => '', p_help_summary => 'Fictional legacy test',
    p_stated_contribution_amount => null, p_transportation_notes => '', p_additional_information => '',
    p_rabies_status => 'current', p_prevention_use_status => 'using', p_prevention_product => '',
    p_medical_concerns => '', p_last_heat_cycle_notes => '', p_available_days => array[]::text[],
    p_animals => animals);
$$;
create function pg_temp.counts() returns jsonb language plpgsql as $$
declare t text; n bigint; result jsonb := '{}'; begin
  foreach t in array array['people','households','household_members','animals','assistance_requests',
    'request_animals','request_animal_services','prescreens','request_availability',
    'public_assistance_submission_receipts'] loop
    execute format('select count(*) from public.%I',t) into n;
    result := result || jsonb_build_object(t,n);
  end loop;
  return result;
end; $$;
create function pg_temp.request_for(k uuid) returns uuid language sql as $$
  select assistance_request_id from public.public_assistance_submission_receipts where submission_id = k; $$;
-- Per request: one line per animal in sort_order: "order:species:name:services:advice:rabies".
create function pg_temp.animals_for(k uuid) returns text[] language sql as $$
  select coalesce(array_agg(ra.sort_order || ':' || a.species || ':' || coalesce(a.name, '-') || ':'
    || coalesce((select string_agg(s.slug, ',' order by s.slug) from public.request_animal_services ras
                 join public.services s on s.id = ras.service_id where ras.request_animal_id = ra.id), '-')
    || ':' || ra.service_advice_requested || ':' || p.rabies_status order by ra.sort_order), '{}')
  from public.request_animals ra
  join public.animals a on a.id = ra.animal_id
  join public.prescreens p on p.request_animal_id = ra.id
  where ra.assistance_request_id = pg_temp.request_for(k); $$;
create temporary table animals_test_state as select pg_temp.counts() before_counts;

-- 1. Single function / overload guard ------------------------------------------------
select pg_temp.assert_true((select count(*) = 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'submit_public_assistance_request'), 'exactly one submit function');
select pg_temp.assert_true(to_regprocedure('public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[])') is null,
  '22-argument signature dropped');
select pg_temp.assert_true(to_regprocedure('public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean)') is null,
  '25-argument signature dropped');
select pg_temp.assert_true((select prosecdef and proconfig = array['search_path=""'] from pg_proc
  where oid = 'public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean,jsonb)'::regprocedure),
  'new signature: security definer with empty search_path');

-- 2. Valid v3 with three animals -----------------------------------------------------
set local role service_role;
select set_config('t.k1', gen_random_uuid()::text, true);
select * from pg_temp.submit_v3(current_setting('t.k1')::uuid, pg_temp.three());
reset role;
select set_config('t.r1', pg_temp.request_for(current_setting('t.k1')::uuid)::text, true);
select pg_temp.assert_true(pg_temp.animals_for(current_setting('t.k1')::uuid) = array[
  '1:dog:Test dog:surgery:false:unknown', '2:cat:Test cat:-:true:unknown', '3:other:-:-:true:unknown'],
  'three animals in order, each with its own services, advice flag and prescreen');
select pg_temp.assert_true(pg_temp.counts() = s.before_counts || jsonb_build_object(
  'people', (s.before_counts->>'people')::int + 1,
  'households', (s.before_counts->>'households')::int + 1,
  'household_members', (s.before_counts->>'household_members')::int + 1,
  'assistance_requests', (s.before_counts->>'assistance_requests')::int + 1,
  'animals', (s.before_counts->>'animals')::int + 3,
  'request_animals', (s.before_counts->>'request_animals')::int + 3,
  'prescreens', (s.before_counts->>'prescreens')::int + 3,
  'request_animal_services', (s.before_counts->>'request_animal_services')::int + 1,
  'request_availability', (s.before_counts->>'request_availability')::int + 2,
  'public_assistance_submission_receipts', (s.before_counts->>'public_assistance_submission_receipts')::int + 1),
  'one request, one household, three animals') from animals_test_state s;
select pg_temp.assert_true((select count(distinct a.household_id) = 1 from public.request_animals ra
  join public.animals a on a.id = ra.animal_id where ra.assistance_request_id = current_setting('t.r1')::uuid),
  'all animals in the one household');
select pg_temp.assert_true((select contract_version = 3 from public.public_assistance_submission_receipts
  where submission_id = current_setting('t.k1')::uuid), 'v3 receipt');
update animals_test_state set before_counts = pg_temp.counts();

set local role service_role;
-- 3. Animal count and array shape -----------------------------------------------------
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), '[]')$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.three() || jsonb_build_array(pg_temp.animal()))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.animal())$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), null)$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), '["not an object"]')$q$, 'PT422');
-- 4. Keys and JSON types -------------------------------------------------------------
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal('{"microchip":"123"}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal() - 'breed'))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal('{"age_years":"3"}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal('{"species":5}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal('{"service_advice_requested":"false"}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal('{"service_ids":"x"}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal('{"service_ids":["not-a-uuid"]}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal('{"service_ids":[null]}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal(jsonb_build_object('service_ids',
  jsonb_build_array(current_setting('t.surgery'), upper(current_setting('t.surgery')))))))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal(jsonb_build_object('service_ids',
  (select jsonb_agg(gen_random_uuid()) from generate_series(1, 21))))))$q$, 'PT422');
-- 5. v3 with a per-animal scalar set ---------------------------------------------------
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.three(), '{"species":"dog"}')$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.three(), '{"animal_name":""}')$q$, 'PT422');
select pg_temp.expect_error(format($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.three(), '{"service_ids":["%s"]}')$q$, current_setting('t.surgery')), 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.three(), '{"advice":true}')$q$, 'PT422');
-- 6. One invalid animal among valid ones rejects the whole request -------------------
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal(), pg_temp.animal('{"sex":"neutered"}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal(), pg_temp.animal('{"sex":"female","altered_status":"unaltered","last_heat_cycle_notes":" "}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal(), pg_temp.animal('{"species":"other"}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal(), pg_temp.animal(jsonb_build_object('service_ids', jsonb_build_array(current_setting('t.detailed'))))))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal(), pg_temp.animal('{"service_ids":[],"service_advice_requested":false}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal(), pg_temp.animal('{"age_years":1000}')))$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), jsonb_build_array(pg_temp.animal(), pg_temp.animal(jsonb_build_object('service_ids', jsonb_build_array(gen_random_uuid())))))$q$, 'PT422');
reset role;
select pg_temp.assert_true(pg_temp.counts() = (select before_counts from animals_test_state), 'rejections add nothing');

-- Late failure on the third animal's prescreen rolls back every row and the receipt.
create function public.test_reject_third_prescreen() returns trigger language plpgsql as $$
begin
  if (select sort_order from public.request_animals where id = new.request_animal_id) = 3 then
    raise exception 'Injected test failure' using errcode = '23514';
  end if;
  return new;
end; $$;
create trigger test_reject_third_prescreen before insert on public.prescreens
  for each row execute function public.test_reject_third_prescreen();
set local role service_role;
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.three())$q$, '23514');
reset role;
drop trigger test_reject_third_prescreen on public.prescreens;
drop function public.test_reject_third_prescreen();
select pg_temp.assert_true(pg_temp.counts() = (select before_counts from animals_test_state), 'late failure rolls back everything');

-- 7. The same service on two animals is accepted -----------------------------------
set local role service_role;
select set_config('t.k2', gen_random_uuid()::text, true);
select * from pg_temp.submit_v3(current_setting('t.k2')::uuid, jsonb_build_array(
  pg_temp.animal(jsonb_build_object('service_ids', jsonb_build_array(current_setting('t.vaccine'), current_setting('t.surgery')))),
  pg_temp.animal(jsonb_build_object('name', 'Second dog', 'service_ids', jsonb_build_array(current_setting('t.surgery'))))));
reset role;
select pg_temp.assert_true(pg_temp.animals_for(current_setting('t.k2')::uuid) = array[
  '1:dog:Test dog:surgery,vaccine-clinic:false:unknown', '2:dog:Second dog:surgery:false:unknown'], 'shared service on two animals');
select set_config('t.r2', pg_temp.request_for(current_setting('t.k2')::uuid)::text, true);
update animals_test_state set before_counts = pg_temp.counts();

-- 8. Replay and conflicts --------------------------------------------------------------
set local role service_role;
select pg_temp.assert_true((select assistance_request_id = current_setting('t.r1')::uuid
  from pg_temp.submit_v3(current_setting('t.k1')::uuid, pg_temp.three())), 'identical replay');
select pg_temp.assert_true((select assistance_request_id = current_setting('t.r2')::uuid
  from pg_temp.submit_v3(current_setting('t.k2')::uuid, jsonb_build_array(
    pg_temp.animal(jsonb_build_object('service_ids', jsonb_build_array(current_setting('t.surgery'), upper(current_setting('t.vaccine'))))),
    pg_temp.animal(jsonb_build_object('name', 'Second dog', 'service_ids', jsonb_build_array(current_setting('t.surgery'))))))),
  'services reordered (and case-changed) within an animal replay');
-- Animals reordered, one removed, one edited, shared field edited → PT409.
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(current_setting('t.k1')::uuid,
  jsonb_build_array(pg_temp.three()->1, pg_temp.three()->0, pg_temp.three()->2))$q$, 'PT409');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(current_setting('t.k1')::uuid, pg_temp.three() - 2)$q$, 'PT409');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(current_setting('t.k1')::uuid,
  jsonb_set(pg_temp.three(), '{1,name}', '"Renamed cat"'))$q$, 'PT409');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(current_setting('t.k1')::uuid,
  jsonb_set(pg_temp.three(), '{0,service_ids}', jsonb_build_array(current_setting('t.medical'))))$q$, 'PT409');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(current_setting('t.k1')::uuid, pg_temp.three(), '{}', 'Different fictional help')$q$, 'PT409');
reset role;
select pg_temp.assert_true(pg_temp.counts() = (select before_counts from animals_test_state), 'replays and conflicts add nothing');
-- Equivalent forms hash the same: empty optional text is null, display scale is ignored.
set local role service_role;
select pg_temp.assert_true((select assistance_request_id = current_setting('t.r1')::uuid
  from pg_temp.submit_v3(current_setting('t.k1')::uuid, jsonb_set(jsonb_set(pg_temp.three(), '{0,breed}', '""'), '{0,age_years}', '3.00'))),
  'empty text and display scale are canonical');
reset role;

-- 9. Replay after a used option is deactivated → original receipt ---------------------
update public.services set is_active = false where id = current_setting('t.surgery')::uuid;
set local role service_role;
select pg_temp.assert_true((select assistance_request_id = current_setting('t.r1')::uuid
  from pg_temp.submit_v3(current_setting('t.k1')::uuid, pg_temp.three())), 'replay survives catalog change');
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.three())$q$, 'PT422');
reset role;
update public.services set is_active = true where id = current_setting('t.surgery')::uuid;
select pg_temp.assert_true(pg_temp.counts() = (select before_counts from animals_test_state), 'catalog replay adds nothing');

-- 10. v2 and v1 compatibility -----------------------------------------------------------
set local role service_role;
select set_config('t.k3', gen_random_uuid()::text, true);
select set_config('t.k4', gen_random_uuid()::text, true);
select * from pg_temp.submit_v2(current_setting('t.k3')::uuid);
select * from pg_temp.submit_v1(current_setting('t.k4')::uuid);
reset role;
select set_config('t.r3', pg_temp.request_for(current_setting('t.k3')::uuid)::text, true);
select set_config('t.r4', pg_temp.request_for(current_setting('t.k4')::uuid)::text, true);
select pg_temp.assert_true(pg_temp.animals_for(current_setting('t.k3')::uuid) = array['1:dog:Single dog:surgery:false:unknown'],
  'v2 creates a single-animal request with sort_order 1');
select pg_temp.assert_true(pg_temp.animals_for(current_setting('t.k4')::uuid) = array['1:cat:-:-:false:current'],
  'v1 creates a single-animal request with sort_order 1');
select pg_temp.assert_true((select array_agg(contract_version order by contract_version) = array[1, 2]::smallint[]
  from public.public_assistance_submission_receipts where submission_id in (current_setting('t.k3')::uuid, current_setting('t.k4')::uuid)),
  'v1 and v2 receipts');
update animals_test_state set before_counts = pg_temp.counts();
set local role service_role;
select pg_temp.assert_true((select assistance_request_id = current_setting('t.r3')::uuid
  from pg_temp.submit_v2(current_setting('t.k3')::uuid)), 'v2 replay');
select pg_temp.assert_true((select assistance_request_id = current_setting('t.r4')::uuid
  from pg_temp.submit_v1(current_setting('t.k4')::uuid)), 'v1 replay');
select pg_temp.expect_error($q$select * from pg_temp.submit_v2(gen_random_uuid(), pg_temp.three())$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v1(gen_random_uuid(), pg_temp.three())$q$, 'PT422');
select pg_temp.expect_error($q$select * from pg_temp.submit_v2(gen_random_uuid(), '[]')$q$, 'PT422');
-- 11. Contract versions never cross ----------------------------------------------------
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(current_setting('t.k3')::uuid, pg_temp.three())$q$, 'PT409');
select pg_temp.expect_error($q$select * from pg_temp.submit_v2(current_setting('t.k1')::uuid)$q$, 'PT409');
select pg_temp.expect_error($q$select * from pg_temp.submit_v1(current_setting('t.k1')::uuid)$q$, 'PT409');
reset role;
select pg_temp.assert_true(pg_temp.counts() = (select before_counts from animals_test_state), 'v1/v2 replays and misuse add nothing');

-- 12. sort_order: no unordered rows; one order per request -------------------------------
select pg_temp.assert_true(not exists (select 1 from public.request_animals where sort_order is null), 'every request animal is ordered');
select pg_temp.expect_error(format($q$update public.request_animals set sort_order = 1
  where assistance_request_id = %L and sort_order = 2$q$, current_setting('t.r1')), '23505');
select pg_temp.expect_error(format($q$update public.request_animals set sort_order = 0
  where assistance_request_id = %L and sort_order = 2$q$, current_setting('t.r1')), '23514');

-- 13. Privileges ------------------------------------------------------------------------------
select pg_temp.assert_true(not has_function_privilege('anon', 'public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean,jsonb)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean,jsonb)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean,jsonb)', 'EXECUTE'),
  'EXECUTE only for service_role');
select pg_temp.assert_true(has_column_privilege('service_role', 'public.request_animals', 'sort_order', 'SELECT'),
  'service_role can read sort_order');
set local role service_role;
select pg_temp.assert_true((select array_agg(sort_order order by sort_order) = array[1, 2, 3]::smallint[]
  from public.request_animals where assistance_request_id = current_setting('t.r1')::uuid), 'service_role reads sort_order');
reset role;
set local role anon;
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.three())$q$, '42501');
reset role;
set local role authenticated;
select pg_temp.expect_error($q$select * from pg_temp.submit_v3(gen_random_uuid(), pg_temp.three())$q$, '42501');
reset role;

do $$ begin raise notice 'Slice 2b multiple-animal assertions passed; rolling back fixtures.'; end $$;
rollback;
