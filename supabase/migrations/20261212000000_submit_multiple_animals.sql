-- Slice 2b: multiple animals per request (docs/slice2b-multiple-animals.md, MMAC-35).
-- Apply BEFORE deploying the matching application: p_animals defaults to null, so
-- the currently deployed application keeps working on contract v2 (and v1).
begin;

-- 1. Animal order -----------------------------------------------------------------
alter table public.request_animals add column sort_order smallint;

-- Every existing request has exactly one animal, so this sets 1.
update public.request_animals ra set sort_order = ordered.position
from (
  select id, row_number() over (partition by assistance_request_id order by created_at, id) as position
  from public.request_animals
) as ordered
where ordered.id = ra.id;

do $$
begin
  if exists (select 1 from public.request_animals where sort_order is null) then
    raise exception 'Unexpected unordered request animal; migration rolled back';
  end if;
end;
$$;

-- Nullable for a future staff-side "add animal". The public cap of 3 is a form
-- policy, so it lives in the submission function, not the table.
alter table public.request_animals
  add constraint request_animals_sort_order_check check (sort_order is null or sort_order >= 1),
  add constraint request_animals_request_sort_order_unique unique (assistance_request_id, sort_order);

-- 2. Receipts accept contract v3 ---------------------------------------------------
do $$
declare
  v_count bigint;
  v_name text;
begin
  -- Find the constraint by its definition, not its name.
  select count(*), min(conname) into v_count, v_name
    from pg_constraint
    where conrelid = 'public.public_assistance_submission_receipts'::regclass
      and contype = 'c' and pg_get_constraintdef(oid) = 'CHECK ((contract_version = ANY (ARRAY[1, 2])))';
  if v_count <> 1 then
    raise exception 'Receipt contract_version constraint not found exactly once; migration rolled back';
  end if;
  execute format('alter table public.public_assistance_submission_receipts drop constraint %I', v_name);
end;
$$;
alter table public.public_assistance_submission_receipts
  add constraint public_submission_receipts_contract_version_check check (contract_version in (1, 2, 3));

-- 3. Replace the submission function -------------------------------------------------
-- DROP the Slice 2a signature (never CREATE OR REPLACE alongside it). No CASCADE: an
-- unexpected dependency must stop the migration.
drop function public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean);

create function public.submit_public_assistance_request(
  p_submission_id uuid,
  p_first_name text,
  p_last_name text,
  p_phone text,
  p_email text,
  p_animal_name text,
  p_species text,
  p_sex text,
  p_altered_status text,
  p_age_years numeric,
  p_breed text,
  p_color_description text,
  p_help_summary text,
  p_stated_contribution_amount numeric,
  p_transportation_notes text,
  p_additional_information text,
  p_rabies_status text,
  p_prevention_use_status text,
  p_prevention_product text,
  p_medical_concerns text,
  p_last_heat_cycle_notes text,
  p_available_days text[],
  -- Transitional defaults: an omitted value means the frozen v1 contract.
  p_contract_version smallint default 1,
  p_service_ids uuid[] default '{}',
  p_service_advice_requested boolean default false,
  -- Contract v3 only: 1–3 animals in the applicant's order. The per-animal scalars
  -- above are then null. Omitted (null) for v1 and v2.
  p_animals jsonb default null
)
returns table (assistance_request_id uuid, status text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_person_id uuid;
  v_household_id uuid;
  v_animal_id uuid;
  v_assistance_request_id uuid := gen_random_uuid();
  v_request_animal_id uuid;
  v_day text;
  v_claimed_id uuid;
  v_fingerprint jsonb;
  v_hash bytea;
  v_receipt public.public_assistance_submission_receipts%rowtype;
  -- One internal shape for every contract version: the v3 array as given, or a
  -- one-element array built from the v1/v2 scalars.
  v_animals jsonb;
  v_animal jsonb;
  v_position bigint;
  v_service_ids uuid[];
  v_text_keys constant text[] := array['altered_status','breed','color_description',
    'last_heat_cycle_notes','medical_concerns','name','prevention_product',
    'prevention_use_status','rabies_status','sex','species'];
  v_animal_keys constant text[] := array['age_years','altered_status','breed',
    'color_description','last_heat_cycle_notes','medical_concerns','name',
    'prevention_product','prevention_use_status','rabies_status','service_advice_requested',
    'service_ids','sex','species'];
  v_uuid_pattern constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if p_submission_id is null then
    raise exception 'Invalid submission identifier' using errcode = 'PT422';
  end if;
  -- Server validation remains authoritative for the public form. These checks
  -- also reject invalid typed RPC inputs before replay lookup or entity creation.
  -- Shared (once per request) fields:
  if p_first_name is null or btrim(p_first_name) = ''
     or p_last_name is null or btrim(p_last_name) = ''
     or (coalesce(btrim(p_phone), '') = '' and coalesce(btrim(p_email), '') = '')
     or p_help_summary is null or char_length(btrim(p_help_summary)) < 5
     or p_stated_contribution_amount < 0 or p_stated_contribution_amount > 99999999.99
     or cardinality(p_available_days) > 7
     or exists (select 1 from unnest(p_available_days) d where d is null or d not in
       ('monday','tuesday','wednesday','thursday','friday','saturday','sunday'))
     or (select count(*) <> count(distinct d) from unnest(p_available_days) d) then
    raise exception 'Invalid submission data' using errcode = 'PT422';
  end if;

  -- Contract version and service-array shape. Separate IF statements: each
  -- condition is non-null.
  if p_contract_version is null or p_contract_version not in (1, 2, 3)
     or coalesce(array_ndims(p_service_ids), 1) <> 1 then
    raise exception 'Invalid submission data' using errcode = 'PT422';
  end if;

  if p_contract_version in (1, 2) then
    if p_animals is not null then
      raise exception 'Invalid submission data' using errcode = 'PT422';
    end if;
    if p_contract_version = 1 then
      -- v1 has no service inputs at all.
      if coalesce(cardinality(p_service_ids), 0) <> 0 or coalesce(p_service_advice_requested, false) then
        raise exception 'Invalid submission data' using errcode = 'PT422';
      end if;
    elsif p_service_ids is null or p_service_advice_requested is null
       or cardinality(p_service_ids) > 20
       or exists (select 1 from unnest(p_service_ids) s where s is null)
       or (select count(*) <> count(distinct s) from unnest(p_service_ids) s) then
      raise exception 'Invalid submission data' using errcode = 'PT422';
    end if;
    v_animals := jsonb_build_array(jsonb_build_object(
      'name', p_animal_name, 'species', p_species, 'sex', p_sex,
      'altered_status', p_altered_status, 'age_years', p_age_years, 'breed', p_breed,
      'color_description', p_color_description, 'rabies_status', p_rabies_status,
      'prevention_use_status', p_prevention_use_status, 'prevention_product', p_prevention_product,
      'medical_concerns', p_medical_concerns, 'last_heat_cycle_notes', p_last_heat_cycle_notes,
      'service_ids', to_jsonb(coalesce(p_service_ids, array[]::uuid[])),
      'service_advice_requested', coalesce(p_service_advice_requested, false)));
  else
    -- v3: the animals arrive only in p_animals. A v3 call can't smuggle another
    -- animal through the scalars.
    if p_animal_name is not null or p_species is not null or p_sex is not null
       or p_altered_status is not null or p_age_years is not null or p_breed is not null
       or p_color_description is not null or p_rabies_status is not null
       or p_prevention_use_status is not null or p_prevention_product is not null
       or p_medical_concerns is not null or p_last_heat_cycle_notes is not null
       or coalesce(cardinality(p_service_ids), 0) <> 0 or coalesce(p_service_advice_requested, false) then
      raise exception 'Invalid submission data' using errcode = 'PT422';
    end if;
    if p_animals is null or jsonb_typeof(p_animals) <> 'array'
       or jsonb_array_length(p_animals) not between 1 and 3 then
      raise exception 'Invalid submission data' using errcode = 'PT422';
    end if;
    for v_animal in select value from jsonb_array_elements(p_animals) loop
      -- Exactly the 14 keys; each value of the right JSON type. Service IDs are
      -- matched against the UUID pattern BEFORE any cast, so a malformed ID is
      -- PT422 rather than a cast error.
      if jsonb_typeof(v_animal) <> 'object' then
        raise exception 'Invalid submission data' using errcode = 'PT422';
      end if;
      if array(select k from jsonb_object_keys(v_animal) k order by k collate "C") <> v_animal_keys
         or exists (select 1 from unnest(v_text_keys) k
                    where jsonb_typeof(v_animal -> k) not in ('string', 'null'))
         or jsonb_typeof(v_animal -> 'age_years') not in ('number', 'null')
         or jsonb_typeof(v_animal -> 'service_advice_requested') <> 'boolean'
         or jsonb_typeof(v_animal -> 'service_ids') <> 'array' then
        raise exception 'Invalid submission data' using errcode = 'PT422';
      end if;
      if exists (select 1 from jsonb_array_elements(v_animal -> 'service_ids') e
                 where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ v_uuid_pattern) then
        raise exception 'Invalid submission data' using errcode = 'PT422';
      end if;
      if jsonb_array_length(v_animal -> 'service_ids') > 20
         or (select count(*) <> count(distinct (e::uuid))
             from jsonb_array_elements_text(v_animal -> 'service_ids') e) then
        raise exception 'Invalid submission data' using errcode = 'PT422';
      end if;
    end loop;
    v_animals := p_animals;
  end if;

  -- Per-animal rules, the same for every contract version (today's single-animal
  -- checks, applied to each animal).
  for v_animal in select value from jsonb_array_elements(v_animals) loop
    if not coalesce(v_animal ->> 'species' in ('dog','cat','other'), false)
       or not coalesce(v_animal ->> 'sex' in ('male','female','unknown'), false)
       or not coalesce(v_animal ->> 'altered_status' in ('altered','unaltered','unknown'), false)
       or not coalesce(v_animal ->> 'rabies_status' in ('current','not_current','unknown'), false)
       or not coalesce(v_animal ->> 'prevention_use_status' in ('using','not_using','unknown'), false)
       or (v_animal ->> 'sex' = 'female' and v_animal ->> 'altered_status' = 'unaltered'
           and coalesce(btrim(v_animal ->> 'last_heat_cycle_notes'), '') = '')
       or (v_animal ->> 'age_years')::numeric < 0 or (v_animal ->> 'age_years')::numeric > 999.9 then
      raise exception 'Invalid submission data' using errcode = 'PT422';
    end if;
    if p_contract_version >= 2 and (
         -- Required: at least one option, or "Not sure — I'd like advice".
         (jsonb_array_length(v_animal -> 'service_ids') = 0
          and not (v_animal ->> 'service_advice_requested')::boolean)
         -- Species "other" may only ask for advice.
         or (v_animal ->> 'species' = 'other' and jsonb_array_length(v_animal -> 'service_ids') > 0)) then
      raise exception 'Invalid submission data' using errcode = 'PT422';
    end if;
  end loop;

  -- v1 canonicalization is FROZEN: these keys and values must keep producing the
  -- same bytes so receipts written before Slice 2a still verify. Text has already
  -- been normalized by the server; optional empty/null values are equivalent.
  -- Numbers ignore display scale, not meaningful pre-rounding precision. Weekday
  -- order is immaterial. JSON exists only transiently; no raw payload is stored.
  -- jsonb_build_object accepts at most 100 arguments; extend with || instead.
  if p_contract_version in (1, 2) then
    v_fingerprint := jsonb_build_object(
      'contract_version', p_contract_version, 'submission_id', p_submission_id,
      'first_name', nullif(p_first_name, ''),
      'last_name', nullif(p_last_name, ''),
      'phone', nullif(p_phone, ''),
      'email', nullif(p_email, ''),
      'animal_name', nullif(p_animal_name, ''),
      'species', nullif(p_species, ''),
      'sex', nullif(p_sex, ''),
      'altered_status', nullif(p_altered_status, ''),
      'age_years', pg_catalog.trim_scale(p_age_years),
      'breed', nullif(p_breed, ''),
      'color_description', nullif(p_color_description, ''),
      'help_summary', nullif(p_help_summary, ''),
      'stated_contribution_amount', pg_catalog.trim_scale(p_stated_contribution_amount),
      'transportation_notes', nullif(p_transportation_notes, ''),
      'additional_information', nullif(p_additional_information, ''),
      'rabies_status', nullif(p_rabies_status, ''),
      'prevention_use_status', nullif(p_prevention_use_status, ''),
      'prevention_product', nullif(p_prevention_product, ''),
      'medical_concerns', nullif(p_medical_concerns, ''),
      'last_heat_cycle_notes', nullif(p_last_heat_cycle_notes, ''),
      'available_days', array(select d from unnest(coalesce(p_available_days, array[]::text[])) d order by d collate "C")
    );
    if p_contract_version = 2 then
      -- v2 (FROZEN): service order is immaterial; the uuid type canonicalizes case and format.
      v_fingerprint := v_fingerprint || jsonb_build_object(
        'service_ids', array(select s::text from unnest(p_service_ids) s order by s),
        'service_advice_requested', p_service_advice_requested
      );
    end if;
  else
    -- v3: shared fields with the same normalization, plus the animals in submitted
    -- order (order is data). Services within one animal are order-insensitive.
    v_fingerprint := jsonb_build_object(
      'contract_version', p_contract_version, 'submission_id', p_submission_id,
      'first_name', nullif(p_first_name, ''),
      'last_name', nullif(p_last_name, ''),
      'phone', nullif(p_phone, ''),
      'email', nullif(p_email, ''),
      'help_summary', nullif(p_help_summary, ''),
      'stated_contribution_amount', pg_catalog.trim_scale(p_stated_contribution_amount),
      'transportation_notes', nullif(p_transportation_notes, ''),
      'additional_information', nullif(p_additional_information, ''),
      'available_days', array(select d from unnest(coalesce(p_available_days, array[]::text[])) d order by d collate "C"),
      'animals', (
        select jsonb_agg(jsonb_build_object(
          'name', nullif(a.value ->> 'name', ''),
          'species', nullif(a.value ->> 'species', ''),
          'sex', nullif(a.value ->> 'sex', ''),
          'altered_status', nullif(a.value ->> 'altered_status', ''),
          'age_years', pg_catalog.trim_scale((a.value ->> 'age_years')::numeric),
          'breed', nullif(a.value ->> 'breed', ''),
          'color_description', nullif(a.value ->> 'color_description', ''),
          'rabies_status', nullif(a.value ->> 'rabies_status', ''),
          'prevention_use_status', nullif(a.value ->> 'prevention_use_status', ''),
          'prevention_product', nullif(a.value ->> 'prevention_product', ''),
          'medical_concerns', nullif(a.value ->> 'medical_concerns', ''),
          'last_heat_cycle_notes', nullif(a.value ->> 'last_heat_cycle_notes', ''),
          'service_ids', array(select s::uuid::text from jsonb_array_elements_text(a.value -> 'service_ids') s order by s::uuid),
          'service_advice_requested', (a.value ->> 'service_advice_requested')::boolean
        ) order by a.ordinality)
        from jsonb_array_elements(p_animals) with ordinality as a(value, ordinality)
      )
    );
  end if;
  v_hash := pg_catalog.sha256(pg_catalog.convert_to(v_fingerprint::text, 'UTF8'));

  insert into public.public_assistance_submission_receipts
    (submission_id, assistance_request_id, payload_hash, contract_version)
  values (p_submission_id, v_assistance_request_id, v_hash, p_contract_version)
  on conflict (submission_id) do nothing
  returning public_assistance_submission_receipts.assistance_request_id into v_claimed_id;

  if v_claimed_id is null then
    -- A NEW statement snapshot is essential after ON CONFLICT waits for another
    -- transaction. Do not combine this read with the INSERT in a CTE.
    select r.* into v_receipt from public.public_assistance_submission_receipts r
      where r.submission_id = p_submission_id;
    if not found then
      raise exception 'Submission receipt unavailable' using errcode = '40001';
    end if;
    if v_receipt.contract_version <> p_contract_version or v_receipt.payload_hash <> v_hash then
      raise exception 'Submission identifier conflicts with submitted data' using errcode = 'PT409';
    end if;
    -- Original acceptance receipt, never the mutable administrator workflow state.
    return query select v_receipt.assistance_request_id, 'new'::text;
    return;
  end if;

  -- Catalog checks run only for a first-time claim, AFTER the replay branch, so a
  -- committed request always replays even if an option was later deactivated.
  -- Raising here rolls back the claim. Each animal is checked against its own
  -- species; one bad animal rejects the whole request.
  for v_animal in select value from jsonb_array_elements(v_animals) loop
    v_service_ids := array(select s::uuid from jsonb_array_elements_text(v_animal -> 'service_ids') s);
    if cardinality(v_service_ids) > 0
       and (select count(*) from public.services s
            where s.id = any(v_service_ids)
              and s.is_active
              and s.is_public_request_option
              and v_animal ->> 'species' in ('dog', 'cat')
              and s.species_scope in ('all', v_animal ->> 'species')) <> cardinality(v_service_ids) then
      raise exception 'Invalid submission data' using errcode = 'PT422';
    end if;
  end loop;

  insert into public.people (
    first_name,
    last_name,
    phone,
    email
  )
  values (
    p_first_name,
    p_last_name,
    nullif(p_phone, ''),
    nullif(p_email, '')
  )
  returning id into v_person_id;

  insert into public.households (
    name
  )
  values (
    p_last_name || ' Household'
  )
  returning id into v_household_id;

  insert into public.household_members (
    household_id,
    person_id,
    is_primary_contact
  )
  values (
    v_household_id,
    v_person_id,
    true
  );

  insert into public.assistance_requests (
    id,
    requester_person_id,
    household_id,
    help_summary,
    stated_contribution_amount,
    transportation_notes,
    additional_information
  )
  values (
    v_assistance_request_id,
    v_person_id,
    v_household_id,
    p_help_summary,
    p_stated_contribution_amount,
    nullif(p_transportation_notes, ''),
    nullif(p_additional_information, '')
  )
  returning id into v_assistance_request_id;

  -- One animal, request_animal, service set and prescreen per animal, in order.
  for v_animal, v_position in
    select a.value, a.ordinality from jsonb_array_elements(v_animals) with ordinality as a(value, ordinality)
  loop
    insert into public.animals (
      household_id,
      name,
      species,
      sex,
      altered_status,
      age_years,
      breed,
      color_description
    )
    values (
      v_household_id,
      nullif(v_animal ->> 'name', ''),
      v_animal ->> 'species',
      v_animal ->> 'sex',
      v_animal ->> 'altered_status',
      (v_animal ->> 'age_years')::numeric,
      nullif(v_animal ->> 'breed', ''),
      nullif(v_animal ->> 'color_description', '')
    )
    returning id into v_animal_id;

    insert into public.request_animals (
      assistance_request_id,
      animal_id,
      sort_order,
      service_advice_requested
    )
    values (
      v_assistance_request_id,
      v_animal_id,
      v_position,
      (v_animal ->> 'service_advice_requested')::boolean
    )
    returning id into v_request_animal_id;

    insert into public.request_animal_services (
      request_animal_id,
      service_id
    )
    select v_request_animal_id, s::uuid
    from jsonb_array_elements_text(v_animal -> 'service_ids') s
    order by s::uuid;

    insert into public.prescreens (
      request_animal_id,
      rabies_status,
      prevention_use_status,
      prevention_product,
      medical_concerns,
      last_heat_cycle_notes
    )
    values (
      v_request_animal_id,
      v_animal ->> 'rabies_status',
      v_animal ->> 'prevention_use_status',
      nullif(v_animal ->> 'prevention_product', ''),
      nullif(v_animal ->> 'medical_concerns', ''),
      nullif(v_animal ->> 'last_heat_cycle_notes', '')
    );
  end loop;

  foreach v_day in array coalesce(p_available_days, array[]::text[])
  loop
    insert into public.request_availability (
      assistance_request_id,
      day_of_week
    )
    values (
      v_assistance_request_id,
      v_day
    );
  end loop;

  -- The deferred FK forbids an orphan claim at commit. Any error rolls back the
  -- claim AND all entity writes. There is deliberately no exception suppression.
  return query select v_assistance_request_id, 'new'::text;
end;
$$;

revoke all on function public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean,jsonb) to service_role;

-- 4. Read access the application needs ------------------------------------------------
-- Inspect effective privileges BEFORE adding any existing-table grant. Nothing is revoked.
do $$
begin
  if has_column_privilege('service_role', 'public.request_animals', 'sort_order', 'SELECT') then
    raise notice 'Existing SELECT covers request_animals.sort_order';
  else
    raise notice 'Adding SELECT on request_animals.sort_order for service_role';
    grant select (sort_order) on public.request_animals to service_role;
  end if;
end;
$$;

-- 5. Post-conditions ---------------------------------------------------------------------
do $$
declare
  app_role text;
  object_owner oid;
  rpc_oid oid := 'public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean,jsonb)'::regprocedure;
begin
  if current_user in ('anon','authenticated','service_role') then
    raise exception 'Trusted migration owner required';
  end if;
  -- Overload guard (same as 20261117000000): exactly one function by this name.
  if to_regprocedure('public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[])') is not null
     or to_regprocedure('public.submit_public_assistance_request(uuid,text,text,text,text,text,text,text,text,numeric,text,text,text,numeric,text,text,text,text,text,text,text,text[],smallint,uuid[],boolean)') is not null
     or (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'submit_public_assistance_request') <> 1 then
    raise exception 'Unexpected submission overload; migration rolled back';
  end if;
  foreach app_role in array array['anon','authenticated','service_role'] loop
    if has_any_column_privilege(app_role, 'public.public_assistance_submission_receipts', 'SELECT')
       or has_any_column_privilege(app_role, 'public.public_assistance_submission_receipts', 'INSERT')
       or has_any_column_privilege(app_role, 'public.public_assistance_submission_receipts', 'UPDATE')
       or has_any_column_privilege(app_role, 'public.public_assistance_submission_receipts', 'REFERENCES')
       or has_table_privilege(app_role, 'public.public_assistance_submission_receipts', 'DELETE,TRUNCATE,TRIGGER') then
      raise exception 'Unexpected receipt access for %', app_role;
    end if;
    -- Do not silently revoke unexpected existing-table grants.
    if has_any_column_privilege(app_role, 'public.assistance_requests', 'INSERT') then
      raise exception 'Unexpected direct case creation access for %', app_role;
    end if;
    for object_owner in
      select relowner from pg_class where oid in ('public.public_assistance_submission_receipts'::regclass,
        'public.assistance_requests'::regclass, 'public.request_animals'::regclass,
        'public.prescreens'::regclass, 'public.request_animal_services'::regclass)
      union select proowner from pg_proc where oid = rpc_oid
    loop
      if pg_has_role(app_role, object_owner, 'MEMBER') then
        raise exception 'Application role % can assume an owner', app_role;
      end if;
    end loop;
    if has_function_privilege(app_role, rpc_oid, 'EXECUTE') <> (app_role = 'service_role') then
      raise exception 'Unexpected submission execution access for %', app_role;
    end if;
  end loop;
  if not has_column_privilege('service_role', 'public.request_animals', 'sort_order', 'SELECT') then
    raise exception 'service_role requires sort_order SELECT; migration rolled back';
  end if;
end;
$$;
notify pgrst, 'reload schema';
commit;
