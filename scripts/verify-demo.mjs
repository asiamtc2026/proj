// Demo-mode verification: canonical acceptance scenario + rule tests
// against the REAL LocalStore + domain code (compiled to CJS in a temp dir,
// same trick as Smart View's verify-acceptance.mjs).
//
//   node scripts/verify-demo.mjs
//
// Runs against a fresh temp database: data/db.json is backed up first and
// restored afterwards. The seed's non-scenario opening stock (plates etc.)
// is removed for the scenario phase so the canonical figures reproduce
// exactly; a smoke phase first checks the untouched seed balances.

import { promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { execFileSync } from "child_process";
import { createRequire } from "module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB_PATH = path.join(ROOT, "data", "db.json");
const BACKUP_PATH = path.join(ROOT, "data", "db.json.verify-backup");
const TMP_DIR = path.join(ROOT, ".verify-tmp");
const OUT_DIR = path.join(TMP_DIR, "out");
const TSC = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");

let passes = 0;
let failures = 0;
const results = [];

function check(name, actual, expected) {
  const ok = Object.is(actual, expected);
  if (ok) passes += 1;
  else failures += 1;
  results.push({ name, actual, expected, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name} — expected ${expected}, got ${actual}`);
}

async function expectThrow(name, fn, code) {
  try {
    await fn();
    failures += 1;
    results.push({ name, actual: "no error", expected: `throw ${code}`, ok: false });
    console.log(`FAIL ${name} — expected error ${code}, but it succeeded`);
  } catch (err) {
    const ok = err.code === code || String(err.message).length > 0;
    if (err.code === code) {
      passes += 1;
      results.push({ name, actual: err.code, expected: code, ok: true });
      console.log(`PASS ${name} — threw [${err.code}] ${err.message}`);
    } else {
      failures += 1;
      results.push({ name, actual: err.code ?? err.message, expected: code, ok: false });
      console.log(`FAIL ${name} — expected code ${code}, got [${err.code}] ${err.message} (ok=${ok})`);
    }
  }
}

async function main() {
  process.chdir(ROOT);
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  let hadBackup = false;
  try {
    await fs.access(BACKUP_PATH);
    console.error("Leftover backup found; restore or delete it first.");
    process.exit(1);
  } catch { /* good */ }
  try {
    await fs.access(DB_PATH);
    await fs.rename(DB_PATH, BACKUP_PATH);
    hadBackup = true;
  } catch { hadBackup = false; }

  try {
    execFileSync(
      process.execPath,
      [
        TSC,
        "lib/store.ts",
        "lib/domain/reports.ts",
        "lib/domain/ledger.ts",
        "lib/format.ts",
        "--module", "commonjs",
        "--target", "es2022",
        "--esModuleInterop",
        "--skipLibCheck",
        "--outDir", OUT_DIR,
      ],
      { cwd: ROOT, stdio: "pipe" },
    );
    const require = createRequire(import.meta.url);
    const storeLib = require(path.join(OUT_DIR, "store.js"));
    const ledger = require(path.join(OUT_DIR, "domain", "ledger.js"));
    const reports = require(path.join(OUT_DIR, "domain", "reports.js"));
    const { getStore, readLocalDb, writeLocalDb } = storeLib;
    const store = getStore();

    function sessionFor(db, email) {
      const du = db.demo_users.find((u) => u.email === email);
      const role = db.roles.find((r) => r.id === du.role_id);
      return { id: du.id, email: du.email, display_name: du.display_name, role, salesman_id: du.salesman_id };
    }

    // ---- Phase 0: untouched seed smoke ----
    let db = await readLocalDb();
    const admin = sessionFor(db, "admin@demo.local");
    const salesUser = sessionFor(db, "sales@demo.local");
    let tb = reports.trialBalance(db, {});
    check("Seed trial balance balanced", tb.balanced, true);
    let bs = reports.balanceSheet(db, "2026-12-01");
    check("Seed balance sheet balanced", bs.balanced, true);
    check("Seed cash", ledger.cashBalance(db), 500000);
    const dash0 = await store.getDashboard(admin, { from: "2026-12-01", to: "2026-12-01" });
    check("Seed dashboard cash card", dash0.cards.cash, 500000);

    // Remove non-scenario opening stock so canonical figures are exact.
    const openingVoucher = db.vouchers.find((v) => v.source_type === "opening_stock");
    db.gl_lines = db.gl_lines.filter((l) => l.voucher_id !== openingVoucher.id);
    db.vouchers = db.vouchers.filter((v) => v.id !== openingVoucher.id);
    db.stock_movements = db.stock_movements.filter((m) => m.doc_type !== "opening");
    await writeLocalDb(db);
    db = await readLocalDb();

    const dinner = db.products.find((p) => p.code === "DS-001");
    const dealerB = db.parties.find((p) => p.name === "Dealer B");
    const walkin = db.parties.find((p) => p.is_walkin);
    const city = db.parties.find((p) => p.name === "City Crockery");
    const supplier = db.parties.find((p) => p.name === "Karachi Melamine Wholesale");
    const piece = db.units.find((u) => u.name === "Piece");
    const dozen = db.units.find((u) => u.name === "Dozen");
    const carton = db.units.find((u) => u.name === "Carton");
    const mainBank = db.bank_accounts[0];
    const emp1 = db.employees.find((e) => e.code === "EMP-001");
    const s1 = db.salesmen.find((s) => s.code === "S1");
    const rentAccount = db.accounts.find((a) => a.code === "5101");

    const stockOf = async (productId) => {
      const fresh = await readLocalDb();
      const { stockState } = require(path.join(OUT_DIR, "domain", "stock.js"));
      return stockState(fresh, productId);
    };
    const receivable = async (partyId) => ledger.partyReceivable(await readLocalDb(), partyId);
    const payable = async (partyId) => ledger.partyPayable(await readLocalDb(), partyId);
    const cash = async () => ledger.cashBalance(await readLocalDb());
    const bank = async () => ledger.bankBalance(await readLocalDb(), mainBank.id);

    // ---- PI-0001 ----
    const pi = await store.createPurchase(admin, {
      date: "2026-12-02",
      party_id: supplier.id,
      supplier_bill_no: "KB-1001",
      lines: [{ product_id: dinner.id, qty: 20, unit_id: carton.id, rate: 14400 , batch_no: "DEMO-B1" }],
      paid_cash: 200000,
    });
    check("PI number", pi.invoice.number, "PI-0001");
    check("PI grand total", pi.invoice.grand_total, 288000);
    let st = await stockOf(dinner.id);
    check("Stock after PI (pcs)", st.qty, 2880);
    check("Avg cost after PI", st.avg_cost, 100);
    check("Payable after PI payment", await payable(supplier.id), 88000);
    check("Cash after PI payment", await cash(), 300000);

    // ---- SI-0001 ----
    const si1 = await store.createSale(admin, {
      date: "2026-12-03",
      party_id: dealerB.id,
      salesman_id: s1.id,
      lines: [{ product_id: dinner.id, qty: 2000, unit_id: piece.id , batch_no: "DEMO-B1" }],
      paid_cash: 40000,
    });
    check("SI-0001 number", si1.invoice.number, "SI-0001");
    check("SI-0001 grand total (dealer price)", si1.invoice.grand_total, 240000);
    check("Receivable after SI-0001", await receivable(dealerB.id), 200000);
    st = await stockOf(dinner.id);
    check("Stock after SI-0001", st.qty, 880);
    const si1Detail = await store.getSale(admin, si1.invoice.id);
    check("SI-0001 COGS", si1Detail.lines[0].cogs, 200000);
    check("SI-0001 pending", si1Detail.pending, 200000);

    // ---- SI-0002 walk-in ----
    const si2 = await store.createSale(admin, {
      date: "2026-12-04",
      party_id: walkin.id,
      lines: [{ product_id: dinner.id, qty: 300, unit_id: piece.id , batch_no: "DEMO-B1" }],
      paid_cash: 45000,
    });
    check("SI-0002 grand total (retail)", si2.invoice.grand_total, 45000);
    st = await stockOf(dinner.id);
    check("Stock after SI-0002", st.qty, 580);
    const si2Detail = await store.getSale(admin, si2.invoice.id);
    check("SI-0002 COGS", si2Detail.lines[0].cogs, 30000);

    // ---- Sale return 200 restock ----
    const sr = await store.createSaleReturn(admin, {
      date: "2026-12-05",
      invoice_id: si1.invoice.id,
      reason: "Customer returned 200 pcs",
      lines: [{ sale_line_id: si1Detail.lines[0].id, qty_base: 200, action: "restock" }],
    });
    check("Return total", sr.total, 24000);
    check("Receivable after return", await receivable(dealerB.id), 176000);
    st = await stockOf(dinner.id);
    check("Stock after return", st.qty, 780);

    // ---- CHQ-1 pending -> cleared ----
    const chq1 = await store.createCheque(admin, {
      direction: "received",
      cheque_no: "CHQ-1",
      bank: "Main Bank",
      amount: 50000,
      cheque_date: "2026-12-06",
      entry_date: "2026-12-06",
      due_date: "2026-12-07",
      party_id: dealerB.id,
      deposit_bank_account_id: mainBank.id,
      allocations: [{ invoice_id: si1.invoice.id, amount: 50000 }],
    });
    check("Receivable unchanged while CHQ-1 pending", await receivable(dealerB.id), 176000);
    check("Bank unchanged while CHQ-1 pending", await bank(), 1000000);
    await store.clearCheque(admin, chq1.id, "2026-12-07");
    check("Receivable after CHQ-1 cleared", await receivable(dealerB.id), 126000);
    check("Bank after CHQ-1 cleared", await bank(), 1050000);

    // ---- CHQ-2 bounced + 500 charges ----
    const chq2 = await store.createCheque(admin, {
      direction: "received",
      cheque_no: "CHQ-2",
      bank: "Main Bank",
      amount: 20000,
      cheque_date: "2026-12-08",
      entry_date: "2026-12-08",
      due_date: "2026-12-09",
      party_id: dealerB.id,
      deposit_bank_account_id: mainBank.id,
      allocations: [{ invoice_id: si1.invoice.id, amount: 20000 }],
    });
    await store.bounceCheque(admin, chq2.id, "2026-12-09", 500);
    check("Receivable after CHQ-2 bounce + charges", await receivable(dealerB.id), 126500);
    check("Bank unchanged after bounce", await bank(), 1050000);

    // ---- Rent + salary ----
    await store.addExpense(admin, {
      date: "2026-12-10",
      head_account_id: rentAccount.id,
      amount: 15000,
      mode: "cash",
      remarks: "December rent",
    });
    check("Cash after rent", await cash(), 370000);
    await store.markAttendance(admin, [
      { employee_id: emp1.id, date: "2026-12-11", status: "absent" },
      { employee_id: emp1.id, date: "2026-12-12", status: "absent" },
    ]);
    const salary = await store.generateSalary(admin, emp1.id, "2026-12", { date: "2026-12-31" });
    check("Salary deductions (2 absent days)", salary.deductions, 2000);
    check("Salary net", salary.net, 28000);
    await store.paySalary(admin, salary.id, "bank", mainBank.id, "2026-12-31");
    check("Bank after salary", await bank(), 1022000);

    // ---- Canonical expected figures ----
    db = await readLocalDb();
    const pl = reports.profitLoss(db, { from: "2026-12-01", to: "2026-12-31" });
    check("P&L net sales", pl.net_sales, 261000);
    check("P&L COGS", pl.cogs, 210000);
    check("P&L gross profit", pl.gross_profit, 51000);
    check("P&L total expenses", pl.total_expenses, 43000);
    check("P&L other income (bounce)", pl.total_other_income, 500);
    check("P&L net profit", pl.net_profit, 8500);
    check("Final cash", await cash(), 370000);
    check("Final bank", await bank(), 1022000);
    check("Final receivable", await receivable(dealerB.id), 126500);
    check("Final payable", await payable(supplier.id), 88000);
    st = await stockOf(dinner.id);
    check("Final stock qty", st.qty, 780);
    check("Final stock value", st.value, 78000);
    bs = reports.balanceSheet(db, "2026-12-31");
    check("BS assets total", bs.assets.total, 1596500);
    check("BS liabilities total", bs.liabilities.total, 88000);
    check("BS equity total", bs.equity.total, 1508500);
    check("BS balanced", bs.balanced, true);
    tb = reports.trialBalance(db, { to: "2026-12-31" });
    check("TB Dr = Cr", tb.total_debit, tb.total_credit);
    const salesRow = tb.rows.find((r) => r.code === "4001");
    check("TB Sales credit", salesRow?.credit, 285000);
    const cogsRow = tb.rows.find((r) => r.code === "5001");
    check("TB COGS debit", cogsRow?.debit, 210000);

    // ---- Rule tests ----
    // Cheque pending no-move (again, isolated).
    const chq3 = await store.createCheque(admin, {
      direction: "received",
      cheque_no: "CHQ-3",
      bank: "Main Bank",
      amount: 10000,
      cheque_date: "2026-12-12",
      entry_date: "2026-12-12",
      due_date: "2026-12-20",
      party_id: dealerB.id,
      deposit_bank_account_id: mainBank.id,
      allocations: [{ invoice_id: si1.invoice.id, amount: 10000 }],
    });
    check("Rule: pending cheque does not move receivable", await receivable(dealerB.id), 126500);
    await store.cancelCheque(admin, chq3.id, "2026-12-12", "Test cleanup");

    // Unit conversion exactness: 2 dozen = 24 pcs.
    const dozenSale = await store.createSale(admin, {
      date: "2026-12-13",
      party_id: city.id,
      lines: [{ product_id: dinner.id, qty: 2, unit_id: dozen.id , batch_no: "DEMO-B1" }],
      paid_cash: 3240,
    });
    const dozenDetail = await store.getSale(admin, dozenSale.invoice.id);
    check("Rule: 2 dozen = 24 base pcs", dozenDetail.lines[0].qty_base, 24);
    check("Rule: dozen sale total (wholesale)", dozenSale.invoice.grand_total, 3240);
    st = await stockOf(dinner.id);
    check("Stock after dozen sale", st.qty, 756);

    await expectThrow("Rule: credit limit blocks", () =>
      store.createSale(admin, {
        date: "2026-12-14",
        party_id: dealerB.id,
        salesman_id: s1.id,
        lines: [{ product_id: dinner.id, qty: 700, unit_id: piece.id , batch_no: "DEMO-B1" }],
      }), "credit_limit_blocked");
    st = await stockOf(dinner.id);
    check("Credit-blocked sale changed no stock", st.qty, 756);

    await expectThrow("Rule: negative stock blocks", () =>
      store.createSale(admin, {
        date: "2026-12-14",
        party_id: walkin.id,
        lines: [{ product_id: dinner.id, qty: 10000, unit_id: piece.id , batch_no: "DEMO-B1" }],
        paid_cash: 1500000,
      }), "negative_stock");

    await expectThrow("Rule: 10% discount blocked for Sales User", () =>
      store.createSale(salesUser, {
        date: "2026-12-14",
        party_id: city.id,
        salesman_id: s1.id,
        lines: [{ product_id: dinner.id, qty: 10, unit_id: piece.id, discount_pct: 10 , batch_no: "DEMO-B1" }],
        paid_cash: 1215,
      }), "discount_limit");

    await expectThrow("Rule: duplicate supplier bill warns", () =>
      store.createPurchase(admin, {
        date: "2026-12-15",
        party_id: supplier.id,
        supplier_bill_no: "KB-1001",
        lines: [{ product_id: dinner.id, qty: 1, unit_id: carton.id, rate: 14400 , batch_no: "DEMO-B1" }],
      }), "duplicate_bill");
    const dupPurchase = await store.createPurchase(admin, {
      date: "2026-12-15",
      party_id: supplier.id,
      supplier_bill_no: "KB-1001",
      lines: [{ product_id: dinner.id, qty: 1, unit_id: carton.id, rate: 14400 , batch_no: "DEMO-B1" }],
      confirm_duplicate: true,
    });
    check("Duplicate confirmed: payable rises", await payable(supplier.id), 102400);
    await store.cancelPurchase(admin, dupPurchase.invoice.id, "Test cleanup");
    check("Duplicate cancelled: payable restored", await payable(supplier.id), 88000);

    const cashAccount = db.accounts.find((a) => a.code === "1001");
    const capitalAccount = db.accounts.find((a) => a.code === "3001");
    await expectThrow("Rule: unbalanced JV rejected", () =>
      store.createJournal(admin, {
        date: "2026-12-16",
        type: "journal",
        lines: [
          { account_id: cashAccount.id, debit: 100, credit: 0 },
          { account_id: capitalAccount.id, debit: 0, credit: 90 },
        ],
      }), "unbalanced");

    await expectThrow("Rule: cash overdraw blocked", () =>
      store.paySupplier(admin, {
        date: "2026-12-16",
        party_id: supplier.id,
        amount: 999999999,
        mode: "cash",
      }), "overdraw");

    await store.togglePeriodLock(admin, 2026, 12, true);
    await expectThrow("Rule: period lock rejects posting", () =>
      store.addExpense(admin, {
        date: "2026-12-20",
        head_account_id: rentAccount.id,
        amount: 100,
        mode: "cash",
      }), "period_locked");
    await store.togglePeriodLock(admin, 2026, 12, false);

    // Cancel SI-0002 reversal.
    const cashBefore = await cash();
    await store.cancelSale(admin, si2.invoice.id, "Test cancellation");
    st = await stockOf(dinner.id);
    check("Cancel SI-0002 restores stock", st.qty, 1056);
    check("Cancel SI-0002 reverses cash", await cash(), cashBefore - 45000);
    const si2After = await store.getSale(admin, si2.invoice.id);
    check("SI-0002 status cancelled", si2After.invoice.status, "cancelled");
    check("Receivable untouched by SI-0002 cancel", await receivable(dealerB.id), 126500);

    // Chatbot role gating.
    const profitAnswer = await store.askChat(salesUser, "What is the profit?");
    check("Chatbot hides profit from Sales User", profitAnswer.text.includes("not available"), true);
    const stockAnswer = await store.askChat(admin, "Dinner Set ka stock kitna hai?");
    check("Chatbot answers stock (Roman Urdu)", stockAnswer.text.includes("1056"), true);

    // Radar runs without error.
    const radar = await store.runRadarChecks(admin);
    check("Radar run returns counts", typeof radar.created, "number");
    const alerts = await store.getAlerts(admin);
    check("Radar alerts visible to admin", Array.isArray(alerts), true);
  } finally {
    await fs.rm(TMP_DIR, { recursive: true, force: true });
    await fs.rm(DB_PATH, { force: true });
    if (hadBackup) await fs.rename(BACKUP_PATH, DB_PATH);
  }

  console.log(`\n${passes} passed, ${failures} failed.`);
  if (failures > 0) {
    console.log("DEMO VERIFICATION FAILED.");
    process.exit(1);
  }
  console.log("DEMO VERIFICATION PASSED — canonical scenario + rule tests green.");
}

main().catch((err) => {
  console.error("Verify crashed:", err);
  process.exit(1);
});
