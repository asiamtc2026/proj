-- SQL-mode verification: drives the RPCs through the canonical scenario +
-- rule tests and asserts the same figures as scripts/verify-demo.mjs.
-- Run after younis-melamine-setup.sql on a fresh ym_test database:
--   sudo -u postgres psql -d ym_test -v ON_ERROR_STOP=1 -f verify-sql.sql
\set ON_ERROR_STOP on
\pset pager off

create or replace function ym_assert_eq(p_label text, p_expected numeric, p_actual numeric)
returns void language plpgsql as $$
begin
  if round(coalesce(p_expected,0),2) <> round(coalesce(p_actual,0),2) then
    raise exception 'FAIL %: expected %, got %', p_label, p_expected, p_actual;
  end if;
  raise notice 'PASS % — %', p_label, p_actual;
end $$;

create or replace function ym_assert_text(p_label text, p_expected text, p_actual text)
returns void language plpgsql as $$
begin
  if coalesce(p_expected,'') <> coalesce(p_actual,'') then
    raise exception 'FAIL %: expected %, got %', p_label, p_expected, p_actual;
  end if;
  raise notice 'PASS % — %', p_label, p_actual;
end $$;

-- ---------- actors + masters ----------
insert into profiles (id, email, display_name, role_id)
values ('00000000-0000-4000-8000-000000000901','admin@demo.local','Admin',
  (select id from roles where key='admin'))
on conflict (id) do update set role_id = excluded.role_id, active = true;
insert into profiles (id, email, display_name, role_id)
values ('00000000-0000-4000-8000-000000000903','sales@demo.local','Sales User',
  (select id from roles where key='sales'))
on conflict (id) do update set role_id = excluded.role_id, active = true;

select save_salesman('{"actor_id":"00000000-0000-4000-8000-000000000901","code":"S1","name":"Ahmed Raza","commission_pct":2,"commission_on":"sales","sales_target":500000,"recovery_target":300000}'::jsonb);
update profiles set salesman_id = (select id from salesmen where code='S1')
where id = '00000000-0000-4000-8000-000000000903';

select save_party(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'code','DLR-001','name','Dealer B','type','dealer','price_level','dealer',
  'credit_limit',200000,'credit_days',30,'salesman_id',(select id from salesmen where code='S1')));
select save_party('{"actor_id":"00000000-0000-4000-8000-000000000901","code":"SUP-001","name":"Karachi Melamine Wholesale","type":"supplier","credit_days":15}'::jsonb);
select save_party('{"actor_id":"00000000-0000-4000-8000-000000000901","code":"WHL-001","name":"City Crockery","type":"wholesale","price_level":"wholesale","credit_limit":100000,"credit_days":15}'::jsonb);

select save_product(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'code','DS-001','name','Dinner Set 24pc',
  'category_id','00000000-0000-4000-8000-000000000301',
  'base_unit_id','00000000-0000-4000-8000-000000000201',
  'cost_price',100,'price_retail',150,'price_wholesale',135,'price_dealer',120,
  'min_price',110,'reorder_level',100,'max_level',5000,
  'units', jsonb_build_array(
    jsonb_build_object('unit_id','00000000-0000-4000-8000-000000000202','factor',12),
    jsonb_build_object('unit_id','00000000-0000-4000-8000-000000000203','factor',144))));

select save_employee('{"actor_id":"00000000-0000-4000-8000-000000000901","code":"EMP-001","name":"Ahmed Raza","designation":"Salesman","salary_type":"monthly","basic":30000,"allowances":0}'::jsonb);

select opening_balances('{"actor_id":"00000000-0000-4000-8000-000000000901","date":"2026-12-01","cash":500000,"bank":1000000,"bank_account_id":"00000000-0000-4000-8000-000000000401"}'::jsonb);
select ym_assert_eq('Opening cash', 500000, ym_cash_balance(null));
select ym_assert_eq('Opening bank', 1000000, ym_bank_balance('00000000-0000-4000-8000-000000000401', null));

-- ---------- PI-0001 ----------
select process_purchase(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'date','2026-12-02','party_id',(select id from parties where code='SUP-001'),
  'supplier_bill_no','KB-1001','supplier_bill_date','2026-12-02','paid_cash',200000,
  'lines', jsonb_build_array(jsonb_build_object(
    'product_id',(select id from products where code='DS-001'),
    'qty',20,'unit_id','00000000-0000-4000-8000-000000000203','rate',14400))));
select ym_assert_text('PI number','PI-0001',(select number from purchase_invoices limit 1));
select ym_assert_eq('PI grand total',288000,(select grand_total from purchase_invoices where number='PI-0001'));
select ym_assert_eq('Stock after PI',2880, ym_stock_qty((select id from products where code='DS-001')));
select ym_assert_eq('Avg cost after PI',100,
  round(ym_stock_value((select id from products where code='DS-001')) / 2880, 2));
select ym_assert_eq('Payable after PI payment',88000, ym_party_ap((select id from parties where code='SUP-001')));
select ym_assert_eq('Cash after PI payment',300000, ym_cash_balance(null));

-- ---------- SI-0001 ----------
select process_sale(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'date','2026-12-03','party_id',(select id from parties where code='DLR-001'),
  'paid_cash',40000,
  'lines', jsonb_build_array(jsonb_build_object(
    'product_id',(select id from products where code='DS-001'),
    'qty',2000,'unit_id','00000000-0000-4000-8000-000000000201'))));
select ym_assert_eq('SI-0001 grand total',240000,(select grand_total from sale_invoices where number='SI-0001'));
select ym_assert_eq('Receivable after SI-0001',200000, ym_party_ar((select id from parties where code='DLR-001')));
select ym_assert_eq('Stock after SI-0001',880, ym_stock_qty((select id from products where code='DS-001')));
select ym_assert_eq('SI-0001 COGS',200000,(select coalesce(sum(cogs),0) from stock_movements where doc_type='sale' and doc_number='SI-0001'));
select ym_assert_eq('SI-0001 pending',200000, ym_sale_pending((select id from sale_invoices where number='SI-0001')));

-- ---------- SI-0002 ----------
select process_sale(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'date','2026-12-04','party_id','00000000-0000-4000-8000-000000000701','paid_cash',45000,
  'lines', jsonb_build_array(jsonb_build_object(
    'product_id',(select id from products where code='DS-001'),
    'qty',300,'unit_id','00000000-0000-4000-8000-000000000201'))));
select ym_assert_eq('SI-0002 grand total',45000,(select grand_total from sale_invoices where number='SI-0002'));
select ym_assert_eq('Stock after SI-0002',580, ym_stock_qty((select id from products where code='DS-001')));
select ym_assert_eq('SI-0002 COGS',30000,(select coalesce(sum(cogs),0) from stock_movements where doc_type='sale' and doc_number='SI-0002'));

-- ---------- sale return ----------
select process_sale_return(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'date','2026-12-05','invoice_id',(select id from sale_invoices where number='SI-0001'),
  'reason','Damaged cartons returned by dealer',
  'lines', jsonb_build_array(jsonb_build_object(
    'sale_line_id',(select id from sale_lines where invoice_id=(select id from sale_invoices where number='SI-0001')),
    'qty_base',200,'action','restock'))));
select ym_assert_eq('Return total',24000,(select total from sale_returns limit 1));
select ym_assert_eq('Receivable after return',176000, ym_party_ar((select id from parties where code='DLR-001')));
select ym_assert_eq('Stock after return',780, ym_stock_qty((select id from products where code='DS-001')));

-- ---------- CHQ-1 ----------
select cheque_transition(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'action','create','direction','received','party_id',(select id from parties where code='DLR-001'),
  'cheque_no','CHQ-1','bank','Dealer Bank','amount',50000,'cheque_date','2026-12-06',
  'entry_date','2026-12-06','due_date','2026-12-06',
  'deposit_bank_account_id','00000000-0000-4000-8000-000000000401'));
select ym_assert_eq('Receivable unchanged while CHQ-1 pending',176000, ym_party_ar((select id from parties where code='DLR-001')));
select ym_assert_eq('Bank unchanged while CHQ-1 pending',1000000, ym_bank_balance('00000000-0000-4000-8000-000000000401', null));
select cheque_transition(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'action','deposit','id',(select id from cheques where cheque_no='CHQ-1'),'date','2026-12-06',
  'bank_account_id','00000000-0000-4000-8000-000000000401'));
select cheque_transition(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'action','clear','id',(select id from cheques where cheque_no='CHQ-1'),'date','2026-12-07'));
select ym_assert_eq('Receivable after CHQ-1 cleared',126000, ym_party_ar((select id from parties where code='DLR-001')));
select ym_assert_eq('Bank after CHQ-1 cleared',1050000, ym_bank_balance('00000000-0000-4000-8000-000000000401', null));

-- ---------- CHQ-2 bounce ----------
select cheque_transition(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'action','create','direction','received','party_id',(select id from parties where code='DLR-001'),
  'cheque_no','CHQ-2','bank','Dealer Bank','amount',20000,'cheque_date','2026-12-07',
  'entry_date','2026-12-07','due_date','2026-12-07',
  'deposit_bank_account_id','00000000-0000-4000-8000-000000000401'));
select cheque_transition(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'action','bounce','id',(select id from cheques where cheque_no='CHQ-2'),'date','2026-12-07','charges',500));
select ym_assert_eq('Receivable after CHQ-2 bounce + charges',126500, ym_party_ar((select id from parties where code='DLR-001')));
select ym_assert_eq('Bank unchanged after bounce',1050000, ym_bank_balance('00000000-0000-4000-8000-000000000401', null));

-- ---------- rent + salary ----------
select post_expense(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'date','2026-12-08','head_account_id',ym_account_id('5101'),'amount',15000,'mode','cash','remarks','December rent'));
select ym_assert_eq('Cash after rent',370000, ym_cash_balance(null));
select mark_attendance(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'employee_id',(select id from employees where code='EMP-001'),'date','2026-12-02','status','absent'));
select mark_attendance(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'employee_id',(select id from employees where code='EMP-001'),'date','2026-12-03','status','absent'));
select generate_salary(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'employee_id',(select id from employees where code='EMP-001'),'month','2026-12','overtime',0,'date','2026-12-09'));
select ym_assert_eq('Salary deductions',2000,(select deductions from salaries where month='2026-12'));
select ym_assert_eq('Salary net',28000,(select net from salaries where month='2026-12'));
select pay_salary(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'salary_id',(select id from salaries where month='2026-12'),'date','2026-12-09','mode','bank',
  'bank_account_id','00000000-0000-4000-8000-000000000401'));
select ym_assert_eq('Bank after salary',1022000, ym_bank_balance('00000000-0000-4000-8000-000000000401', null));

-- ---------- canonical totals ----------
select ym_assert_eq('P&L net sales',261000,
  -ym_account_signed(ym_account_id('4001')) - ym_account_signed(ym_account_id('4002')) - ym_account_signed(ym_account_id('4003')));
select ym_assert_eq('P&L COGS',210000, ym_account_signed(ym_account_id('5001')));
select ym_assert_eq('P&L gross profit',51000,
  (-ym_account_signed(ym_account_id('4001')) - ym_account_signed(ym_account_id('4002')) - ym_account_signed(ym_account_id('4003')))
  - ym_account_signed(ym_account_id('5001')));
select ym_assert_eq('P&L total expenses',43000,
  ym_account_signed(ym_account_id('5101')) + ym_account_signed(ym_account_id('5107')));
select ym_assert_eq('P&L other income (bounce)',500, -ym_account_signed(ym_account_id('4004')));
select ym_assert_eq('P&L net profit',8500,
  (-ym_account_signed(ym_account_id('4001')) - ym_account_signed(ym_account_id('4002')) - ym_account_signed(ym_account_id('4003')))
  - ym_account_signed(ym_account_id('5001'))
  - (ym_account_signed(ym_account_id('5101')) + ym_account_signed(ym_account_id('5107')))
  - ym_account_signed(ym_account_id('4004')));
select ym_assert_eq('Final cash',370000, ym_cash_balance(null));
select ym_assert_eq('Final bank',1022000, ym_bank_balance('00000000-0000-4000-8000-000000000401', null));
select ym_assert_eq('Final receivable',126500, ym_party_ar((select id from parties where code='DLR-001')));
select ym_assert_eq('Final payable',88000, ym_party_ap((select id from parties where code='SUP-001')));
select ym_assert_eq('Final stock qty',780, ym_stock_qty((select id from products where code='DS-001')));
select ym_assert_eq('Final stock value',78000, ym_stock_value((select id from products where code='DS-001')));
select ym_assert_eq('BS assets total',1596500,
  (select coalesce(sum(ym_account_balance(a.id)),0) from accounts a where a.type='asset'));
select ym_assert_eq('BS liabilities total',88000,
  (select coalesce(sum(ym_account_balance(a.id)),0) from accounts a where a.type='liability'));
select ym_assert_eq('BS equity total',1508500,
  (select coalesce(sum(ym_account_balance(a.id)),0) from accounts a where a.type='equity') + 8500);
select ym_assert_eq('TB Dr = Cr',
  (select coalesce(sum(g.debit),0) from gl_lines g join vouchers v on v.id=g.voucher_id where v.status='posted'),
  (select coalesce(sum(g.credit),0) from gl_lines g join vouchers v on v.id=g.voucher_id where v.status='posted'));
select ym_assert_eq('TB Sales credit',285000,
  (select coalesce(sum(g.credit),0) from gl_lines g join vouchers v on v.id=g.voucher_id
   where v.status='posted' and g.account_id=ym_account_id('4001')));
select ym_assert_eq('TB COGS debit (net)',210000,
  (select coalesce(sum(g.debit - g.credit),0) from gl_lines g join vouchers v on v.id=g.voucher_id
   where v.status='posted' and g.account_id=ym_account_id('5001')));

-- ---------- rule tests ----------
-- credit limit blocks (126500 + 700*120 = 210500 > 200000)
do $$ declare v_detail text; begin
  begin
    perform process_sale(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
      'date','2026-12-09','party_id',(select id from parties where code='DLR-001'),
      'lines', jsonb_build_array(jsonb_build_object(
        'product_id',(select id from products where code='DS-001'),
        'qty',700,'unit_id','00000000-0000-4000-8000-000000000201'))));
    raise exception 'FAIL credit limit: sale was not blocked';
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if v_detail <> 'credit_limit_blocked' then raise exception 'FAIL credit limit: wrong code %', v_detail; end if;
    raise notice 'PASS Rule: credit limit blocks';
  end;
end $$;
select ym_assert_eq('Credit-blocked sale changed no stock',780, ym_stock_qty((select id from products where code='DS-001')));

-- negative stock blocks
do $$ declare v_detail text; begin
  begin
    perform process_sale(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
      'date','2026-12-09','party_id',(select id from parties where code='DLR-001'),'confirm_credit',true,
      'lines', jsonb_build_array(jsonb_build_object(
        'product_id',(select id from products where code='DS-001'),
        'qty',99999,'unit_id','00000000-0000-4000-8000-000000000201'))));
    raise exception 'FAIL negative stock: sale was not blocked';
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if v_detail <> 'negative_stock' then raise exception 'FAIL negative stock: wrong code %', v_detail; end if;
    raise notice 'PASS Rule: negative stock blocks';
  end;
end $$;

-- 10% discount blocked for Sales User (auth.uid() switched to the sales profile)
create or replace function auth.uid() returns uuid language sql stable as
$$ select '00000000-0000-4000-8000-000000000903'::uuid $$;
do $$ declare v_detail text; begin
  begin
    perform process_sale(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000903',
      'date','2026-12-09','party_id',(select id from parties where code='DLR-001'),'paid_cash',1080,
      'lines', jsonb_build_array(jsonb_build_object(
        'product_id',(select id from products where code='DS-001'),
        'qty',10,'unit_id','00000000-0000-4000-8000-000000000201','discount_pct',10))));
    raise exception 'FAIL discount limit: sale was not blocked';
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if v_detail <> 'discount_limit' then raise exception 'FAIL discount limit: wrong code %', v_detail; end if;
    raise notice 'PASS Rule: 10%% discount blocked for Sales User';
  end;
end $$;
create or replace function auth.uid() returns uuid language sql stable as
$$ select '00000000-0000-4000-8000-000000000901'::uuid $$;

-- unit conversion exactness (2 dozen wholesale = 24 pcs, 3240)
select process_sale(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'date','2026-12-09','party_id',(select id from parties where code='WHL-001'),'paid_cash',3240,
  'lines', jsonb_build_array(jsonb_build_object(
    'product_id',(select id from products where code='DS-001'),
    'qty',2,'unit_id','00000000-0000-4000-8000-000000000202'))));
select ym_assert_eq('Rule: 2 dozen = 24 base pcs',24,
  (select qty_base from sale_lines where invoice_id=(select id from sale_invoices where number='SI-0003')));
select ym_assert_eq('Rule: dozen sale total (wholesale)',3240,
  (select grand_total from sale_invoices where number='SI-0003'));
select ym_assert_eq('Stock after dozen sale',756, ym_stock_qty((select id from products where code='DS-001')));

-- duplicate supplier bill warns, then confirmed, then cancelled
do $$ declare v_detail text; begin
  begin
    perform process_purchase(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
      'date','2026-12-09','party_id',(select id from parties where code='SUP-001'),
      'supplier_bill_no','KB-1001',
      'lines', jsonb_build_array(jsonb_build_object(
        'product_id',(select id from products where code='DS-001'),
        'qty',1,'unit_id','00000000-0000-4000-8000-000000000203','rate',14400))));
    raise exception 'FAIL duplicate bill: purchase was not blocked';
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if v_detail <> 'duplicate_bill' then raise exception 'FAIL duplicate bill: wrong code %', v_detail; end if;
    raise notice 'PASS Rule: duplicate supplier bill warns';
  end;
end $$;
select process_purchase(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'date','2026-12-09','party_id',(select id from parties where code='SUP-001'),
  'supplier_bill_no','KB-1001','confirm_duplicate',true,
  'lines', jsonb_build_array(jsonb_build_object(
    'product_id',(select id from products where code='DS-001'),
    'qty',1,'unit_id','00000000-0000-4000-8000-000000000203','rate',14400))));
select ym_assert_eq('Duplicate confirmed: payable rises',102400, ym_party_ap((select id from parties where code='SUP-001')));
select cancel_document(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'kind','purchase','id',(select id from purchase_invoices where number='PI-0002'),'reason','Duplicate entry test'));
select ym_assert_eq('Duplicate cancelled: payable restored',88000, ym_party_ap((select id from parties where code='SUP-001')));

-- unbalanced JV rejected
do $$ declare v_detail text; begin
  begin
    perform post_journal(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
      'date','2026-12-09','type','journal','narration','Bad JV',
      'lines', jsonb_build_array(
        jsonb_build_object('account_id',ym_account_id('1001'),'debit',100,'credit',0),
        jsonb_build_object('account_id',ym_account_id('4005'),'debit',0,'credit',90))));
    raise exception 'FAIL unbalanced JV: was not rejected';
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if v_detail <> 'unbalanced' then raise exception 'FAIL unbalanced JV: wrong code %', v_detail; end if;
    raise notice 'PASS Rule: unbalanced JV rejected';
  end;
end $$;

-- cash overdraw blocked
do $$ declare v_detail text; begin
  begin
    perform pay_supplier(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
      'date','2026-12-09','party_id',(select id from parties where code='SUP-001'),
      'amount',999999999,'mode','cash'));
    raise exception 'FAIL overdraw: payment was not blocked';
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if v_detail <> 'overdraw' then raise exception 'FAIL overdraw: wrong code %', v_detail; end if;
    raise notice 'PASS Rule: cash overdraw blocked';
  end;
end $$;

-- period lock rejects posting
select toggle_period_lock('{"actor_id":"00000000-0000-4000-8000-000000000901","year":2026,"month":12,"locked":true}'::jsonb);
do $$ declare v_detail text; begin
  begin
    perform post_expense(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
      'date','2026-12-10','head_account_id',ym_account_id('5101'),'amount',100,'mode','cash'));
    raise exception 'FAIL period lock: posting was not rejected';
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    if v_detail <> 'period_locked' then raise exception 'FAIL period lock: wrong code %', v_detail; end if;
    raise notice 'PASS Rule: period lock rejects posting';
  end;
end $$;
select toggle_period_lock('{"actor_id":"00000000-0000-4000-8000-000000000901","year":2026,"month":12,"locked":false}'::jsonb);

-- cancel SI-0002 reversal
select cancel_document(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'kind','sale','id',(select id from sale_invoices where number='SI-0002'),'reason','Customer cancelled the order'));
select ym_assert_eq('Cancel SI-0002 restores stock',1056, ym_stock_qty((select id from products where code='DS-001')));
select ym_assert_eq('Cancel SI-0002 reverses cash',328240, ym_cash_balance(null));
select ym_assert_text('SI-0002 status cancelled','cancelled',(select status from sale_invoices where number='SI-0002'));
select ym_assert_eq('Receivable untouched by SI-0002 cancel',126500, ym_party_ar((select id from parties where code='DLR-001')));

-- pending cheque does not move balances
select cheque_transition(jsonb_build_object('actor_id','00000000-0000-4000-8000-000000000901',
  'action','create','direction','received','party_id',(select id from parties where code='DLR-001'),
  'cheque_no','CHQ-3','bank','Dealer Bank','amount',10000,'cheque_date','2026-12-09',
  'entry_date','2026-12-09','due_date','2026-12-09',
  'deposit_bank_account_id','00000000-0000-4000-8000-000000000401'));
select ym_assert_eq('Rule: pending cheque does not move receivable',126500, ym_party_ar((select id from parties where code='DLR-001')));

-- radar run (forced future date so SI-0001 is overdue)
select run_radar_checks('{"actor_id":"00000000-0000-4000-8000-000000000901","today":"2027-02-01"}'::jsonb);
select ym_assert_eq('Radar: overdue alert raised',1,
  (select count(*) from alerts where type='overdue_payment' and status <> 'resolved'));

select 'SQL VERIFICATION PASSED — canonical scenario + rule tests green.' as result;
