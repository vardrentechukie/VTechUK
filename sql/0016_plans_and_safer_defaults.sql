-- New companies start without the intelligence module. It holds allegations about people, which needs a data protection impact
-- assessment before use, so it is switched on deliberately from the platform console. Companies that already have it keep it.
alter table organisations alter column modules set default '{people,compliance,evidence,documents,clients,payroll,theo}';

-- Plans priced by active officers: Starter 50, Professional 100, Business 250, Enterprise 500. The old Standard plan becomes Professional;
-- each organisation keeps its own limits.
update organisations set plan = 'professional' where plan = 'standard';
alter table organisations alter column plan set default 'trial';
alter table organisations add constraint organisations_plan_check check (plan in ('trial', 'starter', 'professional', 'business', 'enterprise'));
