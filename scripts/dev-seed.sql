-- Development only: one organisation and two sites with invented names. Run against a local database.
insert into organisations (id, legal_name) values ('11111111-1111-4111-8111-111111111111', 'Example Security Ltd (dev)')
  on conflict do nothing;
insert into sites (id, organisation_id, name) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'Harbour Works (dev)'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111', 'Riverside Depot (dev)')
  on conflict do nothing;
