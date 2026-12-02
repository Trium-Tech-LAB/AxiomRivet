-- The views of step 20 were created before requirement_version.fragment_id: expose it.
create or replace view public.current_requirement with (security_invoker = true) as
select distinct on (v.requirement_id) v.*
from public.requirement_version v
order by v.requirement_id, v.seq desc;

create or replace view public.requirement_decision with (security_invoker = true) as
select distinct on (v.requirement_id) v.*
from public.requirement_version v
where v.status <> 'proposed'
order by v.requirement_id, v.seq desc;
