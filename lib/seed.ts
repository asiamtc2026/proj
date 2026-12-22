// Demo seed (ARCHITECTURE.md §12). Built once on first demo run.
// The acceptance scenario is NOT pre-posted; the tester drives it.

import { randomUUID, scryptSync } from "crypto";
import type {
  ActionKey,
  Db,
  ModuleKey,
  Role,
  RoleKey,
  RolePerms,
  SessionUser,
} from "./types";
import { MODULE_KEYS } from "./types";
import { openingBalances, openingStock } from "./domain/documents";
import { runRadarChecks } from "./domain/radar";

export const DEMO_PASSWORD = "demo1234";

function perms(
  modules: Partial<Record<ModuleKey, ActionKey[]>>,
  flags: Partial<Omit<RolePerms, "modules">> = {},
): RolePerms {
  const full = {} as Record<ModuleKey, ActionKey[]>;
  for (const m of MODULE_KEYS) full[m] = modules[m] ?? [];
  return {
    modules: full,
    see_profit: flags.see_profit ?? false,
    see_cost: flags.see_cost ?? false,
    see_salary: flags.see_salary ?? false,
    see_ledger: flags.see_ledger ?? false,
    rate_edit: flags.rate_edit ?? false,
    max_discount_pct: flags.max_discount_pct ?? 0,
  };
}

const ALL: ActionKey[] = ["view", "add", "edit", "cancel", "print", "export", "approve"];
const VIEW: ActionKey[] = ["view"];
const VIEW_PRINT: ActionKey[] = ["view", "print", "export"];

export function buildRoles(): Role[] {
  const adminModules = {} as Record<ModuleKey, ActionKey[]>;
  for (const m of MODULE_KEYS) adminModules[m] = [...ALL];
  return [
    {
      id: "00000000-0000-4000-8000-000000000101",
      key: "admin",
      name: "Admin / Owner",
      perms: perms(adminModules, {
        see_profit: true,
        see_cost: true,
        see_salary: true,
        see_ledger: true,
        rate_edit: true,
        max_discount_pct: 100,
      }),
      is_system: true,
    },
    {
      id: "00000000-0000-4000-8000-000000000102",
      key: "accountant",
      name: "Accountant",
      perms: perms(
        {
          dashboard: VIEW,
          inventory: VIEW_PRINT,
          stock: VIEW_PRINT,
          sales: VIEW_PRINT,
          purchase: ["view", "add", "edit", "cancel", "print", "export"],
          parties: ["view", "add", "edit", "print", "export"],
          ledger: ALL,
          cashbank: ALL,
          reports: VIEW_PRINT,
          employees: ["view", "add", "edit", "print", "export", "approve"],
          salesmen: VIEW_PRINT,
          recovery: ["view", "add", "print", "export"],
          cheques: ["view", "add", "edit", "cancel", "print", "export"],
          radar: VIEW,
          chatbot: VIEW,
          settings: VIEW,
          audit: VIEW,
        },
        { see_profit: true, see_cost: true, see_salary: true, see_ledger: true, max_discount_pct: 5 },
      ),
      is_system: true,
    },
    {
      id: "00000000-0000-4000-8000-000000000103",
      key: "sales",
      name: "Sales User",
      perms: perms(
        {
          dashboard: VIEW,
          inventory: VIEW,
          stock: VIEW,
          sales: ["view", "add", "print"],
          parties: ["view", "add"],
          cashbank: ["view", "add"],
          salesmen: VIEW,
          recovery: ["view", "add"],
          cheques: ["view", "add"],
          radar: VIEW,
          chatbot: VIEW,
        },
        { max_discount_pct: 5 },
      ),
      is_system: true,
    },
    {
      id: "00000000-0000-4000-8000-000000000104",
      key: "store",
      name: "Store Keeper",
      perms: perms(
        {
          dashboard: VIEW,
          inventory: ["view", "add", "edit", "print", "export"],
          stock: ["view", "add", "edit", "print", "export"],
          sales: VIEW,
          purchase: ["view", "add", "print"],
          parties: VIEW,
          cheques: VIEW,
          radar: VIEW,
          chatbot: VIEW,
        },
        { see_cost: true },
      ),
      is_system: true,
    },
    {
      id: "00000000-0000-4000-8000-000000000105",
      key: "recovery",
      name: "Recovery Officer",
      perms: perms(
        {
          dashboard: VIEW,
          parties: VIEW,
          sales: ["view", "print"],
          cashbank: ["view", "add"],
          salesmen: VIEW,
          recovery: ["view", "add", "edit", "print", "export"],
          cheques: ["view", "add", "edit", "print"],
          radar: VIEW,
          chatbot: VIEW,
        },
        {},
      ),
      is_system: true,
    },
    {
      id: "00000000-0000-4000-8000-000000000106",
      key: "viewer",
      name: "Viewer",
      perms: perms(
        {
          dashboard: VIEW,
          inventory: VIEW_PRINT,
          stock: VIEW_PRINT,
          sales: VIEW_PRINT,
          purchase: VIEW_PRINT,
          parties: VIEW_PRINT,
          reports: VIEW_PRINT,
          salesmen: VIEW,
          recovery: VIEW,
          cheques: VIEW_PRINT,
          radar: VIEW,
          chatbot: VIEW,
        },
        {},
      ),
      is_system: true,
    },
  ];
}

function hashDemoPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString("hex");
}

const ACCOUNTS: [string, string, "asset" | "liability" | "equity" | "income" | "expense", string][] = [
  ["1001", "Cash in Hand", "asset", "Cash & Bank"],
  ["1002", "Bank", "asset", "Cash & Bank"],
  ["1010", "Accounts Receivable", "asset", "Receivables"],
  ["1020", "Inventory", "asset", "Inventory"],
  ["1026", "GST Input", "asset", "Tax"],
  ["1030", "Cheques Receivable", "asset", "Receivables"],
  ["1031", "Employee Advances", "asset", "Employees"],
  ["2001", "Accounts Payable", "liability", "Payables"],
  ["2010", "Cheques Payable", "liability", "Payables"],
  ["2020", "Salary Payable", "liability", "Employees"],
  ["2021", "GST Payable", "liability", "Tax"],
  ["3001", "Capital", "equity", "Equity"],
  ["3002", "Retained Earnings", "equity", "Equity"],
  ["4001", "Sales", "income", "Sales"],
  ["4002", "Sales Returns", "income", "Sales"],
  ["4003", "Discounts Allowed", "income", "Sales"],
  ["4004", "Bounce Charges Income", "income", "Other Income"],
  ["4005", "Other Income", "income", "Other Income"],
  ["4006", "Discounts Received", "income", "Other Income"],
  ["4007", "Freight Income", "income", "Other Income"],
  ["4008", "Stock Adjustment Gain", "income", "Other Income"],
  ["5001", "Cost of Goods Sold", "expense", "Cost of Sales"],
  ["5101", "Rent", "expense", "Operating Expenses"],
  ["5102", "Electricity", "expense", "Operating Expenses"],
  ["5103", "Transport", "expense", "Operating Expenses"],
  ["5104", "Labour", "expense", "Operating Expenses"],
  ["5105", "Tea & Refreshment", "expense", "Operating Expenses"],
  ["5106", "Repairs & Maintenance", "expense", "Operating Expenses"],
  ["5107", "Salary Expense", "expense", "Employees"],
  ["5108", "Bounce Charges Expense", "expense", "Operating Expenses"],
  ["5109", "Freight Inward", "expense", "Cost of Sales"],
  ["5110", "Commission Expense", "expense", "Sales"],
  ["5111", "Stock Adjustment Loss", "expense", "Cost of Sales"],
  ["5199", "Other Expenses", "expense", "Operating Expenses"],
];

export function accountIdForCode(code: string): string {
  const index = ACCOUNTS.findIndex((a) => a[0] === code);
  return `00000000-0000-4000-8000-000000001${String(index + 1).padStart(3, "0")}`;
}

export function buildSeedDb(): Db {
  const roles = buildRoles();
  const roleByKey = (key: RoleKey) => roles.find((r) => r.key === key)!;

  const db: Db = {
    settings: {
      company_name: "Younis Melamine",
      gst_enabled: false,
      gst_rate: 18,
      dead_party_days: 90,
      allow_negative_stock: false,
      allow_overdraw: false,
      credit_limit_mode: "block",
      fy_start_month: 7,
      cheque_due_alert_days: 3,
      radar: {
        large_discount_pct: 10,
        unusual_expense_amount: 50000,
        toggles: {
          low_stock: true,
          out_of_stock: true,
          overdue_payment: true,
          credit_limit_exceeded: true,
          supplier_payment_due: true,
          cheque_due: true,
          cheque_bounced: true,
          dead_party: true,
          unusual_expense: true,
          large_discount: true,
          stock_adjustment: true,
          price_change: true,
        },
      },
    },
    roles,
    users: [],
    demo_users: [],
    sessions: [],
    categories: [],
    units: [],
    products: [],
    product_units: [],
    product_flows: [],
    product_batches: [],
    price_history: [],
    stock_movements: [],
    parties: [],
    sale_invoices: [],
    sale_lines: [],
    sale_returns: [],
    sale_return_lines: [],
    purchase_invoices: [],
    purchase_lines: [],
    purchase_returns: [],
    purchase_return_lines: [],
    accounts: [],
    vouchers: [],
    gl_lines: [],
    payment_allocations: [],
    bank_accounts: [],
    expenses: [],
    day_closings: [],
    cheques: [],
    cheque_events: [],
    employees: [],
    attendance: [],
    salaries: [],
    employee_advances: [],
    salesmen: [],
    follow_ups: [],
    alerts: [],
    audit_log: [],
    chat_messages: [],
    period_locks: [],
    doc_counters: [],
  };

  ACCOUNTS.forEach(([code, name, type, group], i) => {
    db.accounts.push({
      id: `00000000-0000-4000-8000-000000001${String(i + 1).padStart(3, "0")}`,
      code,
      name,
      type,
      group_name: group,
      is_system: true,
      active: true,
    });
  });

  const unitPiece = "00000000-0000-4000-8000-000000000201";
  const unitDozen = "00000000-0000-4000-8000-000000000202";
  const unitCarton = "00000000-0000-4000-8000-000000000203";
  const unitSet = "00000000-0000-4000-8000-000000000204";
  db.units.push(
    { id: unitPiece, name: "Piece", active: true },
    { id: unitDozen, name: "Dozen", active: true },
    { id: unitCarton, name: "Carton", active: true },
    { id: unitSet, name: "Set", active: true },
  );

  const cat = (n: number, name: string) => ({
    id: `00000000-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`,
    name,
    parent_id: null,
    active: true,
  });
  const catDinner = cat(1, "Dinner Sets");
  const catPlates = cat(2, "Plates");
  const catBowls = cat(3, "Bowls");
  const catServing = cat(4, "Serving Items");
  const catCups = cat(5, "Cups");
  const catKitchen = cat(6, "Kitchen Items");
  db.categories.push(catDinner, catPlates, catBowls, catServing, catCups, catKitchen);

  const mainBankGl = {
    id: "00000000-0000-4000-8000-000000001099",
    code: "1002-01",
    name: "Bank — Main Bank (YM-001)",
    type: "asset" as const,
    group_name: "Bank",
    is_system: false,
    active: true,
  };
  db.accounts.push(mainBankGl);
  const mainBank = {
    id: "00000000-0000-4000-8000-000000000401",
    bank_name: "Main Bank",
    branch: "Main Branch",
    account_title: "Younis Melamine",
    account_no: "YM-001",
    gl_account_id: mainBankGl.id,
    active: true,
  };
  db.bank_accounts.push(mainBank);

  const salesmanS1 = {
    id: "00000000-0000-4000-8000-000000000501",
    code: "S1",
    name: "Ahmed Raza",
    employee_id: "00000000-0000-4000-8000-000000000601",
    phone: "0300-1111111",
    areas: "North",
    sales_target: 500000,
    recovery_target: 300000,
    commission_pct: 2,
    commission_on: "sales" as const,
    status: "active" as const,
  };
  const salesmanS2 = {
    id: "00000000-0000-4000-8000-000000000502",
    code: "S2",
    name: "Bilal Khan",
    employee_id: "00000000-0000-4000-8000-000000000602",
    phone: "0300-2222222",
    areas: "South",
    sales_target: 400000,
    recovery_target: 250000,
    commission_pct: 1.5,
    commission_on: "recovery" as const,
    status: "active" as const,
  };
  db.salesmen.push(salesmanS1, salesmanS2);

  db.employees.push(
    {
      id: "00000000-0000-4000-8000-000000000601",
      code: "EMP-001",
      name: "Ahmed Raza",
      cnic: null,
      phone: "0300-1111111",
      address: null,
      designation: "Salesman",
      department: "Sales",
      joining_date: "2026-11-30",
      salary_type: "monthly",
      basic: 30000,
      allowances: 0,
      emergency_contact: null,
      documents: null,
      status: "active",
      salesman_id: salesmanS1.id,
    },
    {
      id: "00000000-0000-4000-8000-000000000602",
      code: "EMP-002",
      name: "Bilal Khan",
      cnic: null,
      phone: "0300-2222222",
      address: null,
      designation: "Salesman",
      department: "Sales",
      joining_date: "2026-11-30",
      salary_type: "monthly",
      basic: 28000,
      allowances: 0,
      emergency_contact: null,
      documents: null,
      status: "active",
      salesman_id: salesmanS2.id,
    },
    {
      id: "00000000-0000-4000-8000-000000000603",
      code: "EMP-003",
      name: "Usman Tariq",
      cnic: null,
      phone: "0300-3333333",
      address: null,
      designation: "Store Keeper",
      department: "Store",
      joining_date: "2026-11-30",
      salary_type: "monthly",
      basic: 25000,
      allowances: 0,
      emergency_contact: null,
      documents: null,
      status: "active",
      salesman_id: null,
    },
  );

  const mkParty = (
    n: number,
    fields: Partial<Db["parties"][number]> & { name: string; type: Db["parties"][number]["type"] },
  ) => ({
    id: `00000000-0000-4000-8000-0000000007${String(n).padStart(2, "0")}`,
    code: `PTY-${String(n).padStart(4, "0")}`,
    business_name: null,
    city: null,
    area: null,
    address: null,
    phone: null,
    whatsapp: null,
    contact_person: null,
    cnic_ntn: null,
    credit_limit: 0,
    credit_days: 0,
    price_level: "retail" as const,
    salesman_id: null,
    active: true,
    notes: null,
    is_walkin: false,
    ...fields,
  });
  db.parties.push(
    mkParty(1, { name: "Walk-in Customer", type: "customer", is_walkin: true, code: "WALKIN" }),
    mkParty(2, {
      name: "Dealer B",
      business_name: "Dealer B Trading",
      type: "dealer",
      credit_limit: 200000,
      credit_days: 30,
      price_level: "dealer",
      salesman_id: salesmanS1.id,
      phone: "0300-4444444",
    }),
    mkParty(3, {
      name: "City Crockery",
      type: "customer",
      credit_limit: 100000,
      credit_days: 15,
      price_level: "wholesale",
      salesman_id: salesmanS2.id,
      phone: "0300-5555555",
    }),
    mkParty(4, { name: "Karachi Melamine Wholesale", type: "supplier", credit_days: 30, phone: "0300-6666666" }),
    mkParty(5, { name: "Lahore Plastics", type: "supplier", credit_days: 15, phone: "0300-7777777" }),
  );

  const mkProduct = (
    n: number,
    fields: Partial<Db["products"][number]> & { name: string; category_id: string },
  ) => ({
    id: `00000000-0000-4000-8000-0000000008${String(n).padStart(2, "0")}`,
    code: `P-${String(n).padStart(4, "0")}`,
    barcode: null,
    subcategory_id: null,
    brand: null,
    size: null,
    colour: null,
    description: null,
    image_url: null,
    base_unit_id: unitPiece,
    cost_price: 0,
    price_retail: 0,
    price_wholesale: 0,
    price_dealer: 0,
    min_price: 0,
    reorder_level: 0,
    max_level: 0,
    active: true,
    created_at: "2026-12-01T00:00:00.000Z",
    ...fields,
  });
  const dinnerSet = mkProduct(1, {
    code: "DS-001",
    name: "Dinner Set 24pc",
    category_id: catDinner.id,
    cost_price: 100,
    price_retail: 150,
    price_wholesale: 135,
    price_dealer: 120,
    min_price: 110,
    reorder_level: 200,
    max_level: 5000,
  });
  const plate = mkProduct(2, {
    code: "PL-001",
    name: 'Melamine Plate 10"',
    category_id: catPlates.id,
    cost_price: 45,
    price_retail: 80,
    price_wholesale: 70,
    price_dealer: 65,
    min_price: 60,
    reorder_level: 100,
    max_level: 3000,
  });
  const bowl = mkProduct(3, {
    code: "BW-001",
    name: "Bowl Set",
    category_id: catBowls.id,
    cost_price: 60,
    price_retail: 110,
    price_wholesale: 95,
    price_dealer: 90,
    min_price: 85,
    reorder_level: 60,
    max_level: 2000,
  });
  const cup = mkProduct(4, {
    code: "TC-001",
    name: "Tea Cup Set",
    category_id: catCups.id,
    cost_price: 35,
    price_retail: 65,
    price_wholesale: 55,
    price_dealer: 50,
    min_price: 48,
    reorder_level: 80,
    max_level: 2500,
  });
  const tray = mkProduct(5, {
    code: "ST-001",
    name: "Serving Tray",
    category_id: catServing.id,
    cost_price: 90,
    price_retail: 160,
    price_wholesale: 140,
    price_dealer: 130,
    min_price: 120,
    reorder_level: 40,
    max_level: 1500,
  });
  db.products.push(dinnerSet, plate, bowl, cup, tray);
  const pu = (productId: string, unitId: string, factor: number) => ({
    id: randomUUID(),
    product_id: productId,
    unit_id: unitId,
    factor,
  });
  db.product_units.push(
    pu(dinnerSet.id, unitDozen, 12),
    pu(dinnerSet.id, unitCarton, 144),
    pu(plate.id, unitDozen, 12),
    pu(bowl.id, unitSet, 6),
    pu(cup.id, unitSet, 6),
    pu(tray.id, unitDozen, 12),
  );

  const demoUsers: [string, string, RoleKey, string | null][] = [
    ["admin@demo.local", "Admin", "admin", null],
    ["accountant@demo.local", "Accountant", "accountant", null],
    ["sales@demo.local", "Ahmed Raza (Sales)", "sales", salesmanS1.id],
    ["store@demo.local", "Store Keeper", "store", null],
    ["recovery@demo.local", "Recovery Officer", "recovery", null],
    ["viewer@demo.local", "Viewer", "viewer", null],
  ];
  demoUsers.forEach(([email, name, roleKey, salesmanId], i) => {
    const salt = `ym-demo-salt-${i + 1}`;
    const id = `00000000-0000-4000-8000-0000000009${String(i + 1).padStart(2, "0")}`;
    db.demo_users.push({
      id,
      email,
      display_name: name,
      role_id: roleByKey(roleKey).id,
      salesman_id: salesmanId,
      active: true,
      password_hash: hashDemoPassword(DEMO_PASSWORD, salt),
      salt,
    });
    db.users.push({
      id,
      email,
      display_name: name,
      role_id: roleByKey(roleKey).id,
      salesman_id: salesmanId,
      active: true,
    });
  });

  // Opening balances + opening stock through the real posting paths.
  const admin: SessionUser = {
    id: db.demo_users[0].id,
    email: db.demo_users[0].email,
    display_name: db.demo_users[0].display_name,
    role: roleByKey("admin"),
    salesman_id: null,
  };
  openingBalances(db, admin, {
    date: "2026-12-01",
    cash: 500000,
    banks: [{ bank_account_id: mainBank.id, amount: 1000000 }],
    receivables: [],
    payables: [],
  });
  openingStock(db, admin, {
    date: "2026-12-01",
    lines: [
      { product_id: plate.id, qty_base: 240, unit_cost: 45 },
      { product_id: bowl.id, qty_base: 120, unit_cost: 60 },
      { product_id: cup.id, qty_base: 180, unit_cost: 35 },
      { product_id: tray.id, qty_base: 60, unit_cost: 90 },
    ],
  });
  runRadarChecks(db, "2026-12-01");
  return db;
}
