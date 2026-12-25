-- Incidents now keep their details in parts (kind, people, vehicles, items, action taken) in records.data. Each saved version keeps its own copy,
-- so a correction never loses what was said before.
alter table record_versions add column data jsonb;
create index records_kind_idx on records (organisation_id, (data->'details'->>'kind')) where type = 'incident';
