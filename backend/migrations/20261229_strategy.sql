-- Strategy tab: daily POS summaries, KPIs, seats, workflows and recommendations. Owner only.
create table public.strategy_settings (
  id int primary key default 1 check (id = 1),
  hero_pattern text not null default '',
  blueprint_url text not null default ''
);
create table public.strategy_seats (
  seat text primary key check (seat in ('brand','marketing','sales')),
  title text not null, objective text not null default '', authority text not null default '', holder text not null default ''
);
create table public.strategy_kpis (
  id text primary key,
  seat text not null references public.strategy_seats(seat),
  name text not null, formula text not null default '', source text not null default '', frequency text not null default '',
  auto_key text, unit text not null default '' check (unit in ('','peso','pct')),
  lower_better boolean not null default false,
  previous_target numeric, target numeric,
  target_status text not null default 'proposed' check (target_status in ('proposed','approved')),
  action text not null default '', sort int not null default 0
);
create table public.strategy_kpi_values (
  id bigint generated always as identity primary key,
  kpi_id text not null references public.strategy_kpis(id) on delete cascade,
  period date not null, value numeric not null,
  tag text not null default 'Actual' check (tag in ('Actual','Estimate','Forecast','Assumption')),
  note text not null default '',
  created_at timestamptz not null default now(), created_by uuid default auth.uid()
);
create index on public.strategy_kpi_values (kpi_id, period desc, id desc);
create table public.strategy_pos_days (
  branch text not null default 'Jasaan', day date not null,
  total_sales numeric not null check (total_sales >= 0), net_sales numeric not null check (net_sales >= 0),
  discount numeric not null default 0, cost numeric, profit numeric,
  txns int not null check (txns >= 0), voids int not null default 0,
  member_txns int, member_sales numeric, signups int,
  categories jsonb not null default '[]', products jsonb not null default '[]', payments jsonb not null default '[]',
  file_name text not null default '',
  imported_at timestamptz not null default now(), imported_by uuid default auth.uid(),
  primary key (branch, day)
);
create table public.strategy_workflows (
  code text primary key, seat text not null references public.strategy_seats(seat),
  name text not null, trigger_input text not null default '', steps text not null default '',
  output_approver text not null default '', due_standard text not null default '', kpi text not null default '',
  last_done date, sort int not null default 0
);
create table public.strategy_recommendations (
  id bigint generated always as identity primary key,
  seat text not null references public.strategy_seats(seat),
  issue text not null, evidence text not null default '', root_cause text not null default '', action text not null default '',
  owner text not null default '', priority text not null default 'Medium' check (priority in ('High','Medium','Low')),
  expected text not null default '', kpi text not null default '', review_date date,
  status text not null default 'proposed' check (status in ('proposed','approved','rejected','done')),
  decided_at timestamptz, created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['strategy_settings','strategy_seats','strategy_kpis','strategy_kpi_values','strategy_pos_days','strategy_workflows','strategy_recommendations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "owner only" on public.%I for all to authenticated using ((select private.is_owner())) with check ((select private.is_owner()))', t);
    -- every change goes to the Activity log (daily POS rows carry their own imported_by / imported_at)
    if t <> 'strategy_pos_days' then
      execute format('create trigger tbb_activity after insert or update or delete on public.%I for each row execute function private.audit_row()', t);
    end if;
  end loop;
end $$;
