-- Deleting a whole organisation, from the platform console only.
-- Everything the organisation holds goes, the history tables included. The one way in is delete_organisation() below,
-- which only the platform role may call, only for a suspended organisation, and only with its organisation code typed back.

/* The history tables still refuse every change, with two exceptions: the timed purges (app.purging, as before),
   and the deletion of one whole organisation, which can reach only that organisation's rows. The application and platform
   roles have no delete right on these tables, so neither setting opens anything to them. The platform audit is never touched. */
create or replace function refuse_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and tg_table_name in ('record_versions', 'item_versions', 'licence_checks', 'responses') and current_setting('app.purging', true) = 'on' then return old; end if;
  if tg_op = 'DELETE' and tg_table_name <> 'platform_audit' and nullif(current_setting('app.deleting_org', true), '') = old.organisation_id::text then return old; end if;
  raise exception '% is append-only', tg_table_name;
end $$;

create function delete_organisation(p_org uuid, p_slug text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o record; t text; n bigint; blocked integer := 0; why text; counts jsonb := '{}'; docs text[]; evidence_files integer;
begin
  select id, slug, legal_name, status into o from organisations where id = p_org for update;
  if o.id is null then raise exception 'There is no such organisation' using errcode = 'P0002'; end if;
  if o.slug is distinct from p_slug then raise exception 'The organisation code does not match' using errcode = '22023'; end if;
  if o.status <> 'suspended' then raise exception 'Suspend the organisation before deleting it' using errcode = '55000'; end if;

  -- Row level security still applies to the owner, so the purge works as that organisation, and the history tables let only its rows go.
  perform set_config('app.org_id', p_org::text, true);
  perform set_config('app.deleting_org', p_org::text, true);

  -- Files live outside the database. Document files are removed by the caller; evidence files are held by the bucket's retention lock.
  select coalesce(array_agg(object_key), '{}') into docs from document_versions where organisation_id = p_org and object_key is not null;
  select count(*) into evidence_files from evidence where organisation_id = p_org and object_key is not null;

  -- Tables refer to one another, so delete in passes: a table that is still referred to is tried again once the others are gone.
  for pass in 1..30 loop
    blocked := 0;
    for t in select c.table_name::text from information_schema.columns c join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name
             where c.table_schema = 'public' and c.column_name = 'organisation_id' and x.table_type = 'BASE TABLE' and c.table_name <> 'platform_audit' order by 1 loop
      begin
        execute format('delete from %I where organisation_id = $1', t) using p_org;
        get diagnostics n = row_count;
        if n > 0 then counts := jsonb_set(counts, array[t], to_jsonb(coalesce((counts ->> t)::bigint, 0) + n)); end if;
      exception when foreign_key_violation then
        blocked := blocked + 1; why := sqlerrm;
      end;
    end loop;
    exit when blocked = 0;
  end loop;
  if blocked > 0 then raise exception 'Some of the organisation could not be deleted: %', why; end if;

  update signup_requests set created_org = null where created_org = p_org;
  delete from organisations where id = p_org;
  perform set_config('app.deleting_org', '', true);
  return jsonb_build_object('slug', o.slug, 'legalName', o.legal_name, 'rows', counts, 'documentKeys', to_jsonb(docs), 'evidenceFiles', evidence_files);
end $$;
revoke all on function delete_organisation(uuid, text) from public;
grant execute on function delete_organisation(uuid, text) to vardren_platform;
