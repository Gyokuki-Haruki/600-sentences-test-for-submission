-- Supabase Auth が発行する UUID を各使用者のIDとして使います。
-- 1問につき1行を保存し、自己分析用に入力した英文も利用者本人の行へ保存します。
create table if not exists public.sentence_test_answers (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  sentence_id text not null,
  section smallint not null check (section between 1 and 40),
  item_number smallint not null check (item_number between 1 and 15),
  sentence_number smallint generated always as (((section - 1) * 15) + item_number) stored,
  order_mode text not null check (order_mode in ('random', 'weak')),
  answer_mode text not null check (answer_mode in ('write', 'sort', 'blank')),
  answer_text text not null default '',
  is_correct boolean not null,
  created_at timestamptz not null default now()
);

alter table public.sentence_test_answers
  add column if not exists answer_text text not null default '';

create index if not exists sentence_test_answers_user_date_idx
  on public.sentence_test_answers (user_id, created_at desc);
create index if not exists sentence_test_answers_user_sentence_idx
  on public.sentence_test_answers (user_id, sentence_id, created_at desc);
create index if not exists sentence_test_answers_test_idx
  on public.sentence_test_answers (test_id);

alter table public.sentence_test_answers enable row level security;

drop policy if exists "Users read own sentence answers" on public.sentence_test_answers;
create policy "Users read own sentence answers"
  on public.sentence_test_answers for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users insert own sentence answers" on public.sentence_test_answers;
create policy "Users insert own sentence answers"
  on public.sentence_test_answers for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- 編集・削除はクライアントから許可しません。
revoke all on public.sentence_test_answers from anon;
grant select, insert on public.sentence_test_answers to authenticated;

DROP FUNCTION IF EXISTS public.get_recent_sentence_test_answers(integer, integer);

CREATE FUNCTION public.get_recent_sentence_test_answers(
  p_test_limit integer DEFAULT 100,
  p_answer_limit integer DEFAULT 5000
)
RETURNS TABLE (
  id uuid,
  test_id uuid,
  sentence_id text,
  section smallint,
  item_number smallint,
  answer_mode text,
  answer_text text,
  is_correct boolean,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH recent_tests AS (
    SELECT
      a.test_id,
      max(a.created_at) AS latest_at
    FROM public.sentence_test_answers AS a
    WHERE a.user_id = (SELECT auth.uid())
      AND nullif(btrim(a.answer_text), '') IS NOT NULL
    GROUP BY a.test_id
    ORDER BY max(a.created_at) DESC
    LIMIT least(greatest(coalesce(p_test_limit, 100), 1), 100)
  )
  SELECT
    a.id,
    a.test_id,
    a.sentence_id,
    a.section,
    a.item_number,
    a.answer_mode,
    a.answer_text,
    a.is_correct,
    a.created_at
  FROM public.sentence_test_answers AS a
  JOIN recent_tests AS r ON r.test_id = a.test_id
  WHERE a.user_id = (SELECT auth.uid())
    AND nullif(btrim(a.answer_text), '') IS NOT NULL
  ORDER BY a.created_at DESC
  LIMIT least(greatest(coalesce(p_answer_limit, 5000), 1), 5000);
$$;

REVOKE ALL ON FUNCTION
  public.get_recent_sentence_test_answers(integer, integer)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.get_recent_sentence_test_answers(integer, integer)
TO authenticated;
-- AI分析のAPI利用をアカウントごとに30秒に1回へ制限します。
create table if not exists public.analysis_request_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_requested_at timestamptz not null,
  daily_date date not null default current_date,
  request_count integer not null default 0
);
alter table public.analysis_request_limits add column if not exists daily_date date not null default current_date;
alter table public.analysis_request_limits add column if not exists request_count integer not null default 0;
alter table public.analysis_request_limits enable row level security;
revoke all on public.analysis_request_limits from public, anon, authenticated;
grant all on public.analysis_request_limits to service_role;

create or replace function public.claim_analysis_slot(
  p_user_id uuid,
  p_cooldown_seconds integer default 30
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed boolean;
begin
  insert into public.analysis_request_limits (user_id, last_requested_at, daily_date, request_count)
  values (p_user_id, now(), current_date, 1)
  on conflict (user_id) do update
    set last_requested_at = excluded.last_requested_at,
        request_count = case
          when public.analysis_request_limits.daily_date = current_date then public.analysis_request_limits.request_count + 1
          else 1
        end,
        daily_date = current_date
    where public.analysis_request_limits.last_requested_at <= now() - make_interval(secs => least(greatest(coalesce(p_cooldown_seconds, 30), 30), 300))
      and (public.analysis_request_limits.daily_date <> current_date or public.analysis_request_limits.request_count < 10)
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;
revoke all on function public.claim_analysis_slot(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_analysis_slot(uuid, integer) to service_role;

-- 利用者ごとの表示名をログインIDと分けて管理します。
create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  login_id text not null unique,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

insert into public.user_profiles (user_id, login_id, display_name, created_at)
select id, lower(split_part(email, '@', 1)), '', created_at from auth.users where email is not null
on conflict (user_id) do nothing;

alter table public.user_profiles enable row level security;
drop policy if exists "Users read own profile" on public.user_profiles;
create policy "Users read own profile" on public.user_profiles
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Users create own profile" on public.user_profiles;
create policy "Users create own profile" on public.user_profiles
  for insert to authenticated with check ((select auth.uid()) = user_id and login_id = split_part((select auth.jwt()->>'email'), '@', 1));
drop policy if exists "Users update own profile" on public.user_profiles;
create policy "Users update own profile" on public.user_profiles
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
revoke all on public.user_profiles from anon;
grant select, insert on public.user_profiles to authenticated;
grant update (display_name) on public.user_profiles to authenticated;
