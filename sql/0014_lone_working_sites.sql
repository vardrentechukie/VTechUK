-- Sites where officers always work alone: check-ins start with the shift, at this interval.
alter table sites add column lone_minutes integer check (lone_minutes between 5 and 720);

-- When the officer and their managers were told that a shift is still open after its planned end.
alter table shifts add column overrun_told_at timestamptz;
