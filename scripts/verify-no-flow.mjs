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
  // 1. Purchase blank flow/batch saves
  const p1 = await store.createPurchase(admin, { date: "2026-12-29", party_id: supplier.id, lines: [{ product_id: prod.id, qty: 10, unit_id: piece.id, rate: 100 }], paid_cash: 0 });
  check("purchase no-flow saves", Boolean(p1.invoice?.id), true);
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
  // 4. Sale no flow/batch saves (stock 20, sell 3)
  const s1 = await store.createSale(admin, { date: "2026-12-29", party_id: customer.id, lines: [{ product_id: prod.id, qty: 3, unit_id: piece.id, rate: 150 }] });
  check("sale no-flow saves", Boolean(s1.invoice?.id), true);
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
} finally {
  try { await fs.unlink(DB); } catch {}
  if (had) await fs.rename(BAK, DB);
}
