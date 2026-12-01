# Younis Melamine — Trading Management Software

Complete trading system for Younis Melamine (Tricky Tech Master Modules
Guide v1.0): inventory, stock, sales, purchases, parties, general ledger,
cash/bank/expenses, employees & salary, salesmen, sales recovery,
cheques, business radar alerts, and a rule-based chatbot (English +
Roman Urdu).

- Next.js 16 (App Router) + Tailwind 4 + Supabase (Auth + Postgres + RLS).
- Dual mode: with Supabase env set it runs on Supabase; without env it
  runs on a local JSON demo store with demo logins (same business rules).
- Money: PKR, numeric(14,2). Stock costing: weighted average.
  Dates: DD-MM-YYYY. Every posting writes balanced double-entry GL
  lines + an audit row; posted documents are cancelled (with reason),
  never hard-deleted.

## Quick start (demo mode, no Supabase needed)

```bash
npm install
npm run dev
```

Open http://localhost:3000 and log in with a demo user (password
`demo1234` for all):

| Email | Role |
|---|---|
| admin@demo.local | Admin / Owner |
| accountant@demo.local | Accountant |
| sales@demo.local | Sales User (linked to salesman S1) |
| store@demo.local | Store Keeper |
| recovery@demo.local | Recovery Officer |
| viewer@demo.local | Viewer |

Demo data (products, parties, opening cash/bank) is seeded on first run
into `data/db.json`. Delete that file to reset the demo.

## Production setup (Supabase)

1. Create a Supabase project.
2. Open the SQL Editor and run the single-file setup:
   `younis-melamine-setup.sql` (delivered alongside this repo; also
   regenerable from the schema in this codebase). It creates all tables,
   RLS policies, atomic posting RPCs, the chart of accounts, roles and
   permissions, units, settings and the walk-in party. Safe to re-run.
3. Create the admin login: Authentication → Users → Add user
   (email + password). Copy the new user's UUID.
4. Link the profile: run the final-step insert at the bottom of the SQL
   file (uncomment it, paste the UUID + email, role `admin`). Additional
   users: create the Auth user the same way, then add them under
   Settings → Users in the app (or insert a profiles row).
5. Set environment variables (Vercel → Settings → Environment
   Variables, or `.env.local` locally):

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>
   SUPABASE_SERVICE_ROLE_KEY=<service role key — secret, server only>
   ```

6. `npm run build && npm start` (or deploy to Vercel).

Backups: the app has Admin JSON backup export/restore (Settings →
Backup). Supabase's own automatic daily backups are a paid-plan
platform feature — enable them on the Supabase project for production.

## Module map

| Route | Module |
|---|---|
| `/dashboard` | 1 · Dashboard & Business Overview |
| `/inventory` | 2 · Inventory (products, categories, units, price history, labels, import) |
| `/stock` | 3 · Stock (summary, ledger, opening, adjustments, physical count) |
| `/sales` | 4 · Sales (invoices, returns, A4 + thermal print) |
| `/purchases` | 5 · Purchase (invoices, landed cost, returns) |
| `/parties` | 6 · Customers & Suppliers (profile, statement, aging, dead-party radar) |
| `/ledger` | 7 · General Ledger (chart, vouchers, trial balance, P&L, balance sheet, yearly ledger, periods) |
| `/cash-bank` | 8 · Cash, Bank & Expenses (books, vouchers, reconciliation, day closing) |
| `/employees` | 9 · Employees (attendance, salary, advances, slips) |
| `/salesmen` | 10 · Salesmen (targets, commission, recovery report) |
| `/recovery` | 11 · Sales Recovery (pending, follow-ups, reminders) |
| `/cheques` | 12 · Cheques (register, deposit/clear/bounce/endorse) |
| `/radar` | 13 · Business Radar & Alerts (Alert Center + settings) |
| `/chat` | 14 · AI Chatbot (rule-based, English + Roman Urdu, read-only) |
| `/settings` | Company settings, roles & permissions, users, expense heads, backup, audit log |

## "To confirm" defaults taken (from the guide; changeable on request)

- Stock valuation: **weighted average**.
- **Single godown/location** (multi-godown + transfers skipped).
- **GST: setting, OFF by default** (turn on in Settings with a rate).
- Print: **A4 + thermal 80mm** both built.
- **Purchase Order / GRN: skipped** (purchase invoice + print only).
- Salesman commission: % field + computed statement; **paid via payment
  voucher** as commission expense.
- **Cheque endorsement** to supplier: included.
- Extra radar alerts (large discount, price change, unusual expense,
  stock adjustment): included, settings-toggleable.
- Chatbot **Roman Urdu: yes**.

Other fixed choices: credit-limit mode defaults to **block** (switchable
to warn in Settings); Sales User discount limit **5%** (editable per
role); salary absent deduction = basic ÷ 30 per absent day; financial
year starts **July** (configurable); cheque pending/deposited has **no**
cash/bank/party effect until cleared; expense bill attachment stores the
file name (real file upload is a later step).

## Verification

```bash
npx tsc --noEmit        # type check
npm run lint            # 0 errors
npm run build           # production build
node scripts/verify-demo.mjs   # canonical scenario + rule tests (demo store)
# SQL mode: run younis-melamine-setup.sql on a fresh Postgres, then
# scripts/verify-sql.sql — same scenario through the RPCs.
```

The canonical acceptance scenario (purchase 20 cartons → sales → return →
cheques → rent + salary) reproduces exactly: Sales net 261,000 · COGS
210,000 · Gross 51,000 · Net profit 8,500 · Cash 370,000 · Bank
1,022,000 · Receivable 126,500 · Payable 88,000 · Stock 780 pcs =
78,000 · Assets 1,596,500 = Liabilities 88,000 + Equity 1,508,500.
