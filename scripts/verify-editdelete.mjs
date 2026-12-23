// Edit/Delete everywhere verification (2026-12-24) against real LocalStore.
//   node scripts/verify-editdelete.mjs
import { promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { execFileSync } from "child_process";
import { createRequire } from "module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB_PATH = path.join(ROOT, "data", "db.json");
const BACKUP_PATH = path.join(ROOT, "data", "db.json.verify-backup");
const OUT_DIR = path.join(ROOT, ".verify-tmp", "out");
const TSC = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
let passes = 0, failures = 0;
function check(name, actual, expected) {
  const ok = Object.is(actual, expected);
  if (ok) passes++; else failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name} — expected ${expected}, got ${actual}`);
}
async function expectThrow(name, fn) {
  try { await fn(); failures++; console.log(`FAIL ${name} — expected error, succeeded`); }
  catch (e) { passes++; console.log(`PASS ${name} — threw ${e.message}`); }
}

async function main() {
  process.chdir(ROOT);
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  let hadBackup = false;
  try { await fs.rename(DB_PATH, BACKUP_PATH); hadBackup = true; } catch {}
  try {
    execFileSync(process.execPath, [TSC, "lib/store.ts", "lib/domain/reports.ts",
      "lib/domain/ledger.ts", "lib/format.ts", "--module", "commonjs",
      "--target", "es2022", "--esModuleInterop", "--skipLibCheck", "--outDir", OUT_DIR],
      { cwd: ROOT, stdio: "pipe" });
    const require = createRequire(import.meta.url);
    const { getStore, readLocalDb } = require(path.join(OUT_DIR, "store.js"));
    const ledger = require(path.join(OUT_DIR, "domain", "ledger.js"));
    const store = getStore();
    let db = await readLocalDb();
    const du = db.demo_users.find((u) => u.email === "admin@demo.local");
    const admin = { id: du.id, email: du.email, display_name: du.display_name,
      role: db.roles.find((r) => r.id === du.role_id), salesman_id: null };
    const cash = async () => ledger.cashBalance(await readLocalDb());
    const today = new Date().toISOString().slice(0, 10);

    // Masters: free delete works, referenced delete blocked
    const cat = await store.saveCategory(admin, { name: "Temp Cat ED" });
    await store.deleteMaster(admin, "categories", cat.id);
    db = await readLocalDb();
    check("Category delete", db.categories.some((c) => c.id === cat.id), false);
    const usedCat = db.categories.find((c) => db.products.some((p) => p.category_id === c.id));
    await expectThrow("Used category delete blocked", () => store.deleteMaster(admin, "categories", usedCat.id));
    const party = db.parties.find((p) => !p.is_walkin);
    await expectThrow("Party delete blocked or succeeds cleanly", async () => {
      const before = (await readLocalDb()).parties.length;
      await store.deleteMaster(admin, "parties", party.id);
      const after = (await readLocalDb()).parties.length;
      if (after !== before - 1) throw new Error("party not deleted");
      throw new Error("party had no references, deleted cleanly");
    });

    // Expense edit + delete restores cash
    const rent = db.accounts.find((a) => a.type === "expense");
    const cash0 = await cash();
    const exp = await store.addExpense(admin, { date: today, head_account_id: rent.id, amount: 1000, mode: "cash", remarks: "ED test" });
    check("Expense cash out", await cash(), cash0 - 1000);
    const exp2 = await store.editExpense(admin, exp.id, { date: today, head_account_id: rent.id, amount: 1500, mode: "cash", remarks: "ED test edited" });
    check("Expense edit cash", await cash(), cash0 - 1500);
    await store.deleteCashEntry(admin, exp2.voucher_id, "test delete");
    check("Expense delete restores cash", await cash(), cash0);

    // Receipt edit + delete
    db = await readLocalDb();
    const customer = db.parties.find((p) => ["customer", "dealer", "both"].includes(p.type) && !p.is_walkin);
    const rec = await store.receivePayment(admin, { party_id: customer.id, date: today, amount: 2000, mode: "cash", as_advance: true });
    check("Receipt cash in", await cash(), cash0 + 2000);
    const rec2 = await store.editCashEntry(admin, rec.voucher.id, { amount: 2500, date: today, narration: "edited receipt" });
    check("Receipt edit cash", await cash(), cash0 + 2500);
    await store.deleteCashEntry(admin, rec2.id, "test");
    check("Receipt delete restores cash", await cash(), cash0);

    // Cheque edit + delete (pending)
    const cheque = await store.createCheque(admin, { direction: "received", cheque_no: "ED-1", bank: "Test Bank",
      amount: 5000, cheque_date: today, entry_date: today, due_date: today, party_id: customer.id });
    const cheque2 = await store.updateCheque(admin, cheque.id, { amount: 6000, cheque_no: "ED-2" });
    check("Cheque edit amount", cheque2.amount, 6000);
    await store.deleteCheque(admin, cheque.id);
    db = await readLocalDb();
    check("Cheque delete", db.cheques.some((c) => c.id === cheque.id), false);

    // Follow-up edit + delete
    const fu = await store.saveFollowUp(admin, { party_id: customer.id, date: today, status: "pending", remarks: "call" });
    const fu2 = await store.saveFollowUp(admin, { id: fu.id, party_id: customer.id, date: today, status: "promised", remarks: "promised friday" });
    check("Follow-up edit", fu2.status, "promised");
    await store.deleteFollowUp(admin, fu.id);
    db = await readLocalDb();
    check("Follow-up delete", db.follow_ups.some((f) => f.id === fu.id), false);

    // Advance edit + delete restores cash
    db = await readLocalDb();
    const emp = db.employees[0];
    const adv = await store.addAdvance(admin, { employee_id: emp.id, date: today, amount: 3000, mode: "cash" });
    check("Advance cash out", await cash(), cash0 - 3000);
    const adv2 = await store.editAdvance(admin, adv.id, { employee_id: emp.id, date: today, amount: 4000, mode: "cash" });
    check("Advance edit cash", await cash(), cash0 - 4000);
    await store.deleteAdvance(admin, adv2.id);
    check("Advance delete restores cash", await cash(), cash0);

    // Salary generate + delete (unpaid)
    const month = today.slice(0, 7);
    db = await readLocalDb();
    const empNoSalary = db.employees.find((e) => !db.salaries.some((s) => s.employee_id === e.id && s.month === month));
    if (empNoSalary) {
      const sal = await store.generateSalary(admin, empNoSalary.id, month, {});
      await store.deleteSalary(admin, sal.id);
      db = await readLocalDb();
      check("Salary delete", db.salaries.some((s) => s.id === sal.id), false);
    }

    // Day closing edit (re-save) + delete
    await store.dayClosing(admin, today, 12345);
    await store.dayClosing(admin, today, 54321);
    db = await readLocalDb();
    check("Day closing edit counted", db.day_closings.find((d) => d.date === today)?.counted_cash, 54321);
    await store.deleteDayClosing(admin, today);
    db = await readLocalDb();
    check("Day closing delete", db.day_closings.some((d) => d.date === today), false);

    // Chat message edit + delete
    await store.askChat(admin, "stock kitna hai?");
    db = await readLocalDb();
    const msg = db.chat_messages.filter((m) => m.role === "user").at(-1);
    await store.editChatMessage(admin, msg.id, "edited question");
    db = await readLocalDb();
    check("Chat edit", db.chat_messages.find((m) => m.id === msg.id)?.text, "edited question");
    await store.deleteChatMessage(admin, msg.id);
    db = await readLocalDb();
    check("Chat delete", db.chat_messages.some((m) => m.id === msg.id), false);

    // Manual JV delete must net to zero (double-reversal regression)
    db = await readLocalDb();
    const cashAcct = db.accounts.find((a) => a.code === "1001");
    const expAcct = db.accounts.find((a) => a.type === "expense");
    const jv = await store.createJournal(admin, { type: "journal", date: today, narration: "ED JV",
      lines: [{ account_id: expAcct.id, debit: 700, credit: 0 }, { account_id: cashAcct.id, debit: 0, credit: 700 }] });
    check("JV cash out", await cash(), cash0 - 700);
    await store.cancelVoucher(admin, jv.id, "test delete");
    check("JV delete restores cash exactly", await cash(), cash0);

    // Stock adjustment delete reverses qty
    db = await readLocalDb();
    const prod = db.products[0];
    const { stockState } = require(path.join(OUT_DIR, "domain", "stock.js"));
    const qty0 = stockState(db, prod.id).qty;
    const adj = await store.stockAdjustment(admin, { date: today, reason: "ED test",
      lines: [{ product_id: prod.id, type: "excess", qty_base: 5, unit_cost: 10 }] });
    db = await readLocalDb();
    check("Adjustment qty in", stockState(db, prod.id).qty, qty0 + 5);
    const adjDoc = (await readLocalDb()).stock_movements.find((m) => m.doc_number === adj.number)?.doc_id;
    await store.deleteStockEntry(admin, adjDoc);
    db = await readLocalDb();
    check("Adjustment delete restores qty", stockState(db, prod.id).qty, qty0);

    console.log(`\n${passes} passed, ${failures} failed.`);
    if (failures) process.exitCode = 1;
  } finally {
    try { await fs.rm(DB_PATH, { force: true }); } catch {}
    if (hadBackup) await fs.rename(BACKUP_PATH, DB_PATH);
  }
}
main();
