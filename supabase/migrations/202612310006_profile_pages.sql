-- Project v2 datasets inside PostgreSQL. V1 requires the server-side legacy key.
begin;
create or replace function public.simula_profiles(
  p_workspace text, p_dataset text, p_mode text, p_query text default '',
  p_segment text default null, p_offset integer default 0, p_ids text[] default null
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  envelope jsonb;
  profile jsonb;
  result jsonb;
begin
  select data into envelope from public.simula_records
    where workspace=p_workspace and kind='dataset' and id=p_dataset;
  if not found then return null; end if;
  if envelope->>'v' is distinct from '2' then return '{"legacy":true}'::jsonb; end if;
  if p_mode='detail' then
    select value into profile from jsonb_array_elements(envelope#>'{content,profiles}')
      where value->>'id'=p_query limit 1;
    if not found then return null; end if;
    select jsonb_build_object('profile',profile,'history',coalesce(jsonb_agg(value order by ordinality),'[]'::jsonb))
      into result from jsonb_array_elements(envelope#>'{content,purchases}') with ordinality
      where value->>'customerId'=p_query;
  elsif p_mode='replay' then
    if cardinality(p_ids)>250 then raise exception 'Batch too large'; end if;
    select jsonb_build_object('profiles',coalesce(jsonb_agg(value order by ordinality),'[]'::jsonb),'total',count(*))
      into result from jsonb_array_elements(envelope#>'{content,profiles}') with ordinality
      where value->>'id' in (select unnest(p_ids));
  elsif p_mode='page' then
    select jsonb_build_object('total',count(*),'profiles',coalesce(
      jsonb_agg(value order by pos) filter (where pos>p_offset and pos<=p_offset::bigint+50),'[]'::jsonb))
      into result from (
        select value,row_number() over (order by ordinality) as pos
        from jsonb_array_elements(envelope#>'{content,profiles}') with ordinality
        where (p_segment is null or value->>'segmentId'=p_segment)
          and (p_query='' or strpos(lower(value->>'id'),p_query)>0)
      ) matched;
  else
    raise exception 'Invalid profile query';
  end if;
  return result;
end;
$$;
revoke all on function public.simula_profiles(text,text,text,text,text,integer,text[])
  from public, anon, authenticated;
grant execute on function public.simula_profiles(text,text,text,text,text,integer,text[]) to service_role;
notify pgrst,'reload schema';
commit;
