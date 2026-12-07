-- R56: the sampled audit cut by trade (measurement M-CFO, evals/CFO.md; M-CVCD moves to it,
-- evals/CVCD.md). Until 1.3 the CVCD sample was cut by subject: every rule was an HVAC or smoke
-- control rule. R49 to R54 add electrical rules and reuse `threshold`, so a trade's sample is now
-- the results of its work packages, read in the database.

/**
 * The trade of an audited result's work package, or null: a check's checked deliverable, else its
 * requirement; a datasheet row's compared datasheet. Other result kinds are not cut by trade.
 */
create function public.audit_result_trade(p_kind public.result_kind, p_id uuid)
returns public.trade
language sql stable security definer set search_path = '' as $$
  select case p_kind
    when 'check_result' then (
      select w.trade
      from public.check_result r
      join public.rule_check c on c.id = r.check_id
      left join public.deliverable d on d.id = c.deliverable_id
      left join public.requirement q on q.id = c.requirement_id
      join public.work_package w on w.id = coalesce(d.work_package_id, q.work_package_id)
      where r.id = p_id)
    when 'datasheet_row' then (
      select w.trade
      from public.datasheet_row x
      join public.datasheet_comparison c on c.id = x.comparison_id
      join public.work_package w on w.id = c.work_package_id
      where x.id = p_id)
  end;
$$;

/**
 * The report of a campaign restricted to the results of the given trades: per subject version and
 * stratum, the population of those trades in the campaign's period (counted again from
 * audit_population, the results being insert-only), the items drawn among them and their latest
 * verdicts. A uniform draw within a stratum stays uniform within any part of it, so a rate read
 * here is the rate of that trade's results. Same role and second factor as sampled_audit_report.
 */
create function public.sampled_audit_report_by_trade(p_audit_id uuid, p_trades public.trade[])
returns table (subject_kind public.subject_kind, subject_key text, subject_version integer,
  stratum public.audit_stratum, population bigint, drawn bigint, reviewed bigint, agreed bigint,
  wrong bigint, missed bigint, revised bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_audit public.sampled_audit;
begin
  perform public.require_aal2();
  select * into v_audit from public.sampled_audit a where a.id = p_audit_id;
  if not public.may_audit(v_audit.project_id) then
    raise exception 'this action needs the administrator or compliance officer role'
      using errcode = 'insufficient_privilege';
  end if;
  if coalesce(cardinality(p_trades), 0) = 0 then
    raise exception 'name at least one trade' using errcode = 'invalid_parameter_value';
  end if;
  return query
  with pop as (
    select p.subject_kind, p.subject_key, p.subject_version, p.stratum, count(*) as population
    from public.audit_population(v_audit.project_id, v_audit.period_start, v_audit.period_end) p
    where public.audit_result_trade(p.result_kind, p.result_id) = any (p_trades)
    group by 1, 2, 3, 4
  ), items as (
    select i.subject_kind, i.subject_key, i.subject_version, i.stratum, i.id
    from public.sampled_audit_item i
    where i.audit_id = v_audit.id
      and public.audit_result_trade(i.result_kind, i.result_id) = any (p_trades)
  ), strata as (
    -- An item whose subject was disabled since the draw keeps its line (population 0).
    select x.subject_kind, x.subject_key, x.subject_version, x.stratum from pop x
    union
    select y.subject_kind, y.subject_key, y.subject_version, y.stratum from items y
  )
  select s.subject_kind, s.subject_key, s.subject_version, s.stratum,
    coalesce(p.population, 0)::bigint, count(i.id), count(v.verdict),
    count(*) filter (where v.verdict = 'agreed'), count(*) filter (where v.verdict = 'wrong'),
    count(*) filter (where v.verdict = 'missed'), count(*) filter (where v.n > 1)
  from strata s
  left join pop p using (subject_kind, subject_key, subject_version, stratum)
  left join items i using (subject_kind, subject_key, subject_version, stratum)
  left join lateral (
    select (array_agg(x.verdict order by x.seq desc))[1] as verdict, count(*) as n
    from public.sampled_audit_verdict x where x.item_id = i.id
  ) v on true
  group by s.subject_kind, s.subject_key, s.subject_version, s.stratum, p.population
  order by 1, 2, 3, 4;
end;
$$;

revoke execute on function public.audit_result_trade, public.sampled_audit_report_by_trade
  from public, anon, authenticated;
grant execute on function public.sampled_audit_report_by_trade to authenticated;
