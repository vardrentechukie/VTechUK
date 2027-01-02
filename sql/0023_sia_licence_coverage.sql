-- SIA licensing by what each licence covers. Sites say what work is done there; older values (licence names) still read correctly.
-- In-house: officers employed by the business whose site it is, not supplied under a contract. Then only door supervision needs a licence.
alter table sites add column if not exists sia_in_house boolean not null default false;
