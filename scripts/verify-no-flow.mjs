// No-flow product fix: purchase/sale must not get stuck on "Select flow first".
import { promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { execFileSync } from "child_process";
import { createRequire } from "module";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB = path.join(ROOT, "data", "db.json");
const BAK = path.join(ROOT, "data", "db.json.noflow-backup");
const OUT = path.join(ROOT, ".verify-tmp", "out");
let pass = 0, fail = 0;
const check = (n, a, e) => { const ok = Object.is(a, e); ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} — expected ${e}, got ${a}`); };
delete process.env.NEXT_PUBLIC_SUPABASE_URL; delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
let had = false;
try { await fs.rename(DB, BAK); had = true; } catch {}
try {
  execFileSync(process.execPath, [path.join(ROOT, "node_modules/typescript/bin/tsc"), "lib/store.ts", "--module", "commonjs", "--target", "es2022", "--esModuleInterop", "--skipLibCheck", "--outDir", OUT], { cwd: ROOT, stdio: "pipe" });
  const require = createRequire(import.meta.url);
  const { getStore, readLocalDb } = require(path.join(OUT, "store.js"));
  const store = getStore();
  let db = await readLocalDb();
  const du = db.demo_users.find((u) => u.email === "admin@demo.local");
  const admin = { id: du.id, email: du.email, display_name: du.display_name, role: db.roles.find((r) => r.id === du.role_id), salesman_id: du.salesman_id };
  const supplier = db.parties.find((p) => p.type === "supplier" || p.type === "both");
  const customer = db.parties.find((p) => (p.type === "customer" || p.type === "dealer") && !p.is_walkin);
  const piece = db.units.find((u) => u.name === "Piece") || db.units[0];
  const prod = await store.saveProduct(admin, { code: "UFMC-WN111", name: "UFMC WN-111", base_unit_id: piece.id, cost_price: 100, retail_price: 150 });
  db = await readLocalDb();
  check("product saved without category", Boolean(prod.category_id), true);
  check("product has no flow", (db.product_flows || []).filter((f) => f.product_id === prod.id).length, 0);
  // 1. Batch COMPULSORY: purchase without batch must NOT save.
  let p1Err = "";
  try { await store.createPurchase(admin, { date: "2026-12-29", party_id: supplier.id, lines: [{ product_id: prod.id, qty: 10, unit_id: piece.id, rate: 100 }], paid_cash: 0 }); }
  catch (e) { p1Err = e.message; }
  check("purchase without batch blocked", /Batch number is required/.test(p1Err), true);
  // 2. Purchase typed batch only -> General flow + batch created inline
  const p2 = await store.createPurchase(admin, { date: "2026-12-29", party_id: supplier.id, lines: [{ product_id: prod.id, qty: 5, unit_id: piece.id, rate: 100, batch_no: "B-1" }], paid_cash: 0 });
  db = await readLocalDb();
  check("inline General flow created", db.product_flows.some((f) => f.product_id === prod.id && f.name === "General"), true);
  check("inline batch created", db.product_batches.some((b) => b.product_id === prod.id && b.batch_no === "B-1"), true);
  check("purchase2 line batch_no", db.purchase_lines.find((l) => l.invoice_id === p2.invoice.id)?.batch_no, "B-1");
  // 3. Purchase typed flow name + batch
  await store.createPurchase(admin, { date: "2026-12-29", party_id: supplier.id, lines: [{ product_id: prod.id, qty: 5, unit_id: piece.id, rate: 100, flow_name: "Flow A", batch_no: "B-2" }], paid_cash: 0 });
  db = await readLocalDb();
  check("typed flow created", db.product_flows.some((f) => f.product_id === prod.id && f.name === "Flow A"), true);
  // 4. Sale without batch must NOT save either.
  let s1Err = "";
  try { await store.createSale(admin, { date: "2026-12-29", party_id: customer.id, lines: [{ product_id: prod.id, qty: 3, unit_id: piece.id, rate: 150 }] }); }
  catch (e) { s1Err = e.message; }
  check("sale without batch blocked", /Batch number is required/.test(s1Err), true);
  // 5. Typed batch (client types it himself, no dropdown/flow picked):
  // purchase typed EXISTING batch reuses it, no duplicate batch row.
  const batchesBefore = (await readLocalDb()).product_batches.filter((b) => b.product_id === prod.id).length;
  const p4 = await store.createPurchase(admin, { date: "2026-12-30", party_id: supplier.id, lines: [{ product_id: prod.id, qty: 5, unit_id: piece.id, rate: 100, batch_no: "b-1" }], paid_cash: 0 });
  db = await readLocalDb();
  check("purchase typed existing batch saves", Boolean(p4.invoice?.id), true);
  check("typed existing batch not duplicated", db.product_batches.filter((b) => b.product_id === prod.id).length, batchesBefore);
  check("purchase typed line batch_no", db.purchase_lines.find((l) => l.invoice_id === p4.invoice.id)?.batch_no, "B-1");
  // 6. Purchase typed NEW batch, flow selected -> created under that flow.
  const flowA = db.product_flows.find((f) => f.product_id === prod.id && f.name === "Flow A");
  await store.createPurchase(admin, { date: "2026-12-30", party_id: supplier.id, lines: [{ product_id: prod.id, qty: 4, unit_id: piece.id, rate: 100, flow_id: flowA.id, batch_no: "B-9" }], paid_cash: 0 });
  db = await readLocalDb();
  check("typed new batch under selected flow", db.product_batches.some((b) => b.batch_no === "B-9" && b.flow_id === flowA.id), true);
  // 7. Sale typed EXISTING batch (no flow picked) saves against that batch.
  const s2 = await store.createSale(admin, { date: "2026-12-30", party_id: customer.id, lines: [{ product_id: prod.id, qty: 2, unit_id: piece.id, rate: 150, batch_no: "B-1" }] });
  db = await readLocalDb();
  check("sale typed existing batch saves", Boolean(s2.invoice?.id), true);
  check("sale typed line batch linked", Boolean(db.sale_lines.find((l) => l.invoice_id === s2.invoice.id)?.batch_id), true);
  // 8. Sale typed UNKNOWN batch blocked: batch pehle purchase se inventory
  // mein ana chahiye, warna bags qty effect show nahi ho sakta.
  let s3Err = "";
  try { await store.createSale(admin, { date: "2026-12-30", party_id: customer.id, lines: [{ product_id: prod.id, qty: 1, unit_id: piece.id, rate: 150, batch_no: "XYZ-77" }] }); }
  catch (e) { s3Err = e.message; }
  check("sale unknown batch blocked", /not in inventory/.test(s3Err), true);
  // 9. Batch qty effect: B-1 purchased 5 + 5, sold 2 => 8 bags left, and
  // the batch is visible in inventory data (product_batches + movements).
  db = await readLocalDb();
  const b1 = db.product_batches.find((b) => b.product_id === prod.id && b.batch_no === "B-1");
  const b1Qty = db.stock_movements.filter((m) => m.batch_id === b1.id).reduce((a, m) => a + m.qty_in - m.qty_out, 0);
  check("batch B-1 qty after purchase+sale", b1Qty, 8);
  check("batch B-9 visible in inventory", db.product_batches.some((b) => b.batch_no === "B-9"), true);
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
} finally {
  try { await fs.unlink(DB); } catch {}
  if (had) await fs.rename(BAK, DB);
}
