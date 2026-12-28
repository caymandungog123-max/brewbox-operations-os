-- Catering: one price per cup (any flavor, any size). The bill is made by the database the moment the customer sends the form.
-- Also: pay with the store's own QR (same QR as checkout), confirmed by staff like a bank transfer.
alter table public.catering_settings add column if not exists cup_price integer check (cup_price is null or cup_price between 1 and 100000),
  add column if not exists auto_bill boolean not null default false, add column if not exists pay_qr boolean not null default false;
grant select (cup_price, auto_bill, down_pct, balance_days) on public.catering_settings to anon;
alter table public.catering_inquiries add column if not exists cup_price integer;
alter table public.catering_payments drop constraint catering_payments_method_check;
alter table public.catering_payments add constraint catering_payments_method_check check (method in ('hitpay', 'bank', 'cash', 'qr'));

create or replace function private.catering_settings_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.bank is distinct from old.bank or new.pay_online is distinct from old.pay_online or new.down_pct is distinct from old.down_pct
      or new.balance_days is distinct from old.balance_days or new.cup_price is distinct from old.cup_price or new.auto_bill is distinct from old.auto_bill or new.pay_qr is distinct from old.pay_qr)
     and current_user not in ('postgres', 'service_role', 'supabase_admin') and not private.is_owner() then
    raise exception 'Only the Owner can change catering payment settings' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function private.catering_auto_bill() returns trigger language plpgsql security definer set search_path = '' as $$
declare st public.catering_settings; amt bigint; d date := (now() at time zone 'Asia/Manila')::date;
begin
  select * into st from public.catering_settings where id = 1;
  if st.cup_price is null or new.package_id is not null then return new; end if;
  amt := st.cup_price::bigint * new.pax;
  new.cup_price := st.cup_price; new.estimate_total := amt;
  new.estimate := jsonb_build_object('ok', true, 'package', 'Price per cup', 'pax', new.pax, 'hours', new.hours, 'total', amt, 'per_guest', st.cup_price, 'warnings', '[]'::jsonb,
    'lines', jsonb_build_array(jsonb_build_object('label', new.pax || ' cups × ₱' || to_char(st.cup_price, 'FM999,999'), 'qty', new.pax, 'unit', 'cup', 'each', st.cup_price, 'amount', amt)));
  if st.auto_bill then
    new.bill_total := amt; new.bill_down := round(amt * st.down_pct / 100.0); new.bill_due := greatest(new.event_date - st.balance_days, d);
    new.bill_bank := case when coalesce(st.bank->>'account_no', '') <> '' then st.bank end; new.bill_sent_at := now(); new.quote_amount := amt;
  end if;
  return new;
end $$;
create or replace trigger catering_auto_bill before insert on public.catering_inquiries for each row execute function private.catering_auto_bill();

create or replace function private.catering_auto_bill_msg() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.bill_sent_at is not null and new.cup_price is not null then
    insert into public.catering_messages (inquiry_id, sender, body) values (new.id, 'system', 'Your bill is ready: ' || new.pax || ' cups × ₱' || to_char(new.cup_price, 'FM999,999') || ' = ₱' || to_char(new.bill_total, 'FM999,999,999') ||
      case when new.bill_down > 0 then '. Down payment ₱' || to_char(new.bill_down, 'FM999,999,999') else '' end || case when new.bill_down < new.bill_total then ', balance due ' || to_char(new.bill_due, 'Mon FMDD, YYYY') else '' end || '. Pay on this page to reserve your date.');
  end if;
  return null;
end $$;
create or replace trigger catering_auto_bill_msg after insert on public.catering_inquiries for each row execute function private.catering_auto_bill_msg();
revoke all on function private.catering_auto_bill(), private.catering_auto_bill_msg() from public, anon, authenticated;

-- small edits to the two existing functions; stops if the text it expects isn't there
do $mig$
declare f text; r text[][]; i int;
begin
  f := pg_get_functiondef('public.catering_api(jsonb)'::regprocedure);
  r := array[
    ['''note'', ci.bill_note, ''bank'', ci.bill_bank,', '''note'', ci.bill_note, ''bank'', coalesce(ci.bill_bank, case when coalesce(st.bank->>''account_no'', '''') <> '''' then st.bank end),'],
    ['''estimate_total'', ci.estimate_total, ''created_at'', ci.created_at),', '''estimate_total'', ci.estimate_total, ''cup_price'', ci.cup_price, ''drinks'', to_jsonb(ci.drinks), ''sizes'', to_jsonb(ci.sizes), ''created_at'', ci.created_at), ''pay_qr'', st.pay_qr and ci.status not in (''declined'', ''cancelled'', ''completed''),'],
    ['if ci.bill_sent_at is null or ci.bill_bank is null then return jsonb_build_object(''error'', ''no_bank''); end if;', 'if ci.status in (''declined'', ''cancelled'', ''completed'') then return jsonb_build_object(''error'', ''closed''); end if;
    if ci.bill_sent_at is null then return jsonb_build_object(''error'', ''no_bill''); end if;
    if coalesce(p->>''bank_ref'', '''') like ''QR %'' then if not st.pay_qr then return jsonb_build_object(''error'', ''no_bank''); end if; -- the event page marks a QR payment by starting the reference with "QR "
    elsif ci.bill_bank is null and coalesce(st.bank->>''account_no'', '''') = '''' then return jsonb_build_object(''error'', ''no_bank''); end if;'],
    ['method = ''bank'' and status = ''to_confirm''', 'method in (''bank'', ''qr'') and status = ''to_confirm'''],
    ['''bank'', amt, ''to_confirm'', nullif(left(trim(coalesce(p->>''bank_ref'', '''')), 60), '''')', 'case when p->>''bank_ref'' like ''QR %'' then ''qr'' else ''bank'' end, amt, ''to_confirm'', nullif(left(trim(regexp_replace(coalesce(p->>''bank_ref'', ''''), ''^QR '', '''')), 60), '''')']];
  for i in 1..array_length(r, 1) loop
    if (length(f) - length(replace(f, r[i][1], ''))) / length(r[i][1]) <> 1 then raise exception 'catering_api edit % not found once', i; end if;
    f := replace(f, r[i][1], r[i][2]);
  end loop;
  execute f;
  f := pg_get_functiondef('private.catering_pay_after()'::regprocedure);
  r := array[
    ['when ''bank'' then '' by bank transfer'' else', 'when ''bank'' then '' by bank transfer'' when ''qr'' then '' by QR'' else'],
    ['''Bank transfer reported: ₱''', 'case new.method when ''qr'' then ''QR payment'' else ''Bank transfer'' end || '' reported: ₱'''],
    ['''We couldn’t find the bank transfer of ₱''', '''We couldn’t find the '' || case new.method when ''qr'' then ''QR payment'' else ''bank transfer'' end || '' of ₱''']];
  for i in 1..array_length(r, 1) loop
    if (length(f) - length(replace(f, r[i][1], ''))) / length(r[i][1]) <> 1 then raise exception 'pay_after edit % not found once', i; end if;
    f := replace(f, r[i][1], r[i][2]);
  end loop;
  execute f;
end $mig$;

-- Cayman's price, 28 Dec 2026: ₱175 a cup, bill made automatically, store QR accepted
update public.catering_settings set cup_price = 175, auto_bill = true, pay_qr = true where id = 1;
