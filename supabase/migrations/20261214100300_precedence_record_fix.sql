-- R18: record_precedence (20261214100200) refused the rule's own choice recorded without a reason.
-- Only a choice other than the rule's needs a reason.

do $$
declare
  v_def text := pg_get_functiondef('public.record_precedence(uuid, uuid, text)'::regprocedure);
  v_old constant text :=
    'if v_rule is null or p_requirement_id is distinct from coalesce(p_requirement_id, v_rule) then';
begin
  if position(v_old in v_def) = 0 then
    raise exception 'record_precedence: expected condition not found';
  end if;
  execute replace(v_def, v_old,
    'if v_rule is null or coalesce(p_requirement_id, v_rule) <> v_rule then');
end;
$$;
