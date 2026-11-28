-- Run this whole file once in Supabase: SQL Editor > New query
create extension if not exists pgcrypto;

create table profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  full_name text not null,
  role text not null check (role in ('admin','candidate')),
  created_at timestamptz default now()
);

create table questions (
  id uuid primary key default gen_random_uuid(),
  section text not null check (section in ('civil_service_rules','financial_regulations','common_law','local_acts')),
  question text not null,
  options jsonb not null,
  correct_index int not null check (correct_index between 0 and 3),
  explanation text,
  active boolean not null default true,
  created_at timestamptz default now()
);

create table settings (
  id int primary key default 1 check (id = 1),
  questions_per_section int not null default 20,
  duration_minutes int not null default 120
);
insert into settings default values;

create table attempts (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references profiles(user_id) on delete cascade,
  question_ids jsonb not null,
  answers jsonb not null default '{}',
  section_done jsonb not null default '{}',
  started_at timestamptz not null default now(),
  deadline timestamptz not null,
  submitted_at timestamptz,
  scores jsonb
);

create function is_admin() returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where user_id = auth.uid() and role = 'admin')
$$;

alter table profiles  enable row level security;
alter table questions enable row level security;
alter table settings  enable row level security;
alter table attempts  enable row level security;

create policy "profiles read"   on profiles  for select using (user_id = auth.uid() or is_admin());
create policy "questions admin" on questions for all using (is_admin()) with check (is_admin());
create policy "settings read"   on settings  for select using (auth.uid() is not null);
create policy "settings admin"  on settings  for update using (is_admin());
create policy "attempts read"   on attempts  for select using (candidate_id = auth.uid() or is_admin());

-- Candidates never read the questions table directly, so correct answers
-- stay hidden until an attempt is submitted. Everything goes through these:

create function finalize_attempt(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a attempts; sec text; res jsonb := '{}'; c int; t int; tc int := 0; tt int := 0;
begin
  select * into a from attempts where id = p_id for update;
  if a.submitted_at is not null then return; end if;
  for sec in select jsonb_object_keys(a.question_ids) loop
    select count(*),
           count(*) filter (where (a.answers ->> q.id::text) is not null
                            and (a.answers ->> q.id::text)::int = q.correct_index)
      into t, c
    from jsonb_array_elements_text(a.question_ids -> sec) e(qid)
    join questions q on q.id = e.qid::uuid;
    res := res || jsonb_build_object(sec, jsonb_build_object('correct', c, 'total', t));
    tc := tc + c; tt := tt + t;
  end loop;
  res := res || jsonb_build_object('total', jsonb_build_object('correct', tc, 'total', tt));
  update attempts set scores = res, submitted_at = now() where id = p_id;
end $$;
revoke execute on function finalize_attempt(uuid) from public, anon, authenticated;

create function start_attempt() returns uuid language plpgsql security definer set search_path = public as $$
declare s settings; a attempts; ids jsonb := '{}'; sec text; v uuid; n int := 0; picked jsonb;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  for a in select * from attempts where candidate_id = auth.uid() and submitted_at is null and deadline <= now() loop
    perform finalize_attempt(a.id);
  end loop;
  select * into a from attempts where candidate_id = auth.uid() and submitted_at is null and deadline > now() limit 1;
  if found then return a.id; end if;
  select * into s from settings;
  foreach sec in array array['civil_service_rules','financial_regulations','common_law','local_acts'] loop
    select coalesce(jsonb_agg(id), '[]'::jsonb) into picked from (
      select id from questions where section = sec and active order by random() limit s.questions_per_section) q;
    n := n + jsonb_array_length(picked);
    ids := ids || jsonb_build_object(sec, picked);
  end loop;
  if n = 0 then raise exception 'No questions have been added yet'; end if;
  insert into attempts (candidate_id, question_ids, deadline)
  values (auth.uid(), ids, now() + make_interval(mins => s.duration_minutes))
  returning id into v;
  return v;
end $$;

create function get_attempt(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare a attempts; sec text; qs jsonb := '{}'; fin boolean;
begin
  select * into a from attempts where id = p_id and (candidate_id = auth.uid() or is_admin());
  if not found then raise exception 'Attempt not found'; end if;
  if a.submitted_at is null and a.deadline < now() then
    perform finalize_attempt(a.id);
    select * into a from attempts where id = p_id;
  end if;
  fin := a.submitted_at is not null;
  for sec in select jsonb_object_keys(a.question_ids) loop
    qs := qs || jsonb_build_object(sec, (
      select coalesce(jsonb_agg(
        case when fin then jsonb_build_object('id', q.id, 'question', q.question, 'options', q.options,
                                              'correct_index', q.correct_index, 'explanation', q.explanation)
             else jsonb_build_object('id', q.id, 'question', q.question, 'options', q.options) end
        order by t.ord), '[]'::jsonb)
      from jsonb_array_elements_text(a.question_ids -> sec) with ordinality t(qid, ord)
      join questions q on q.id = t.qid::uuid));
  end loop;
  return jsonb_build_object('id', a.id, 'deadline', a.deadline, 'submitted', fin, 'answers', a.answers,
                            'section_done', a.section_done, 'scores', a.scores, 'questions', qs);
end $$;

create function save_progress(p_id uuid, p_answers jsonb, p_done jsonb) returns void language sql security definer set search_path = public as $$
  update attempts set answers = p_answers, section_done = p_done
  where id = p_id and candidate_id = auth.uid() and submitted_at is null and deadline + interval '1 minute' > now();
$$;

create function submit_attempt(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from attempts where id = p_id and candidate_id = auth.uid()) then
    raise exception 'Not allowed';
  end if;
  perform finalize_attempt(p_id);
end $$;

revoke execute on function start_attempt(), get_attempt(uuid), save_progress(uuid, jsonb, jsonb), submit_attempt(uuid) from public, anon;
grant  execute on function start_attempt(), get_attempt(uuid), save_progress(uuid, jsonb, jsonb), submit_attempt(uuid) to authenticated;
