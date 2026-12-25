-- A password someone else chose for the first administrator of an organisation. It works until due_at. The row goes once they choose their own.
create table temporary_passwords (
  person_id uuid primary key, organisation_id uuid not null references organisations (id),
  /* When the sign-in service last saw the password change. Later than this means they have chosen their own. */ issued_ms bigint not null default 0,
  due_at timestamptz not null, /* Salted, and only here to stop the same password being chosen again. */ hash text not null, set_by text not null, created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
alter table temporary_passwords enable row level security;
alter table temporary_passwords force row level security;
create policy tenant on temporary_passwords using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
grant select, insert, update, delete on temporary_passwords to vardren_app;
