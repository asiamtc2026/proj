// Business Radar checks (ARCHITECTURE.md §13): dedupe same record +
// condition + day, auto-resolve when the condition clears.

import type { Alert, Db, RoleKey, SessionUser } from "../types";
import { addDays, daysBetween, todayPKT } from "../format";
import { newId, round2 } from "./money";
import { stockState } from "./stock";
import { partyPayable, partyReceivable, purchasePending, salePending } from "./ledger";
import { deadParties, recoveryPending } from "./reports";

interface Condition {
  type: string;
  severity: Alert["severity"];
  message: string;
  record_type: string;
  record_id: string;
  record_label: string;
  roles: RoleKey[];
}

const STOCK_ROLES: RoleKey[] = ["admin", "store", "accountant"];
const RECOVERY_ROLES: RoleKey[] = ["admin", "accountant", "recovery", "sales"];
const FINANCE_ROLES: RoleKey[] = ["admin", "accountant"];

function collectConditions(db: Db, today: string): Condition[] {
  const out: Condition[] = [];
  const toggles = db.settings.radar.toggles;
  const on = (type: string) => toggles[type] !== false;

  for (const product of db.products.filter((p) => p.active)) {
    const state = stockState(db, product.id);
    if (state.qty <= 0 && on("out_of_stock")) {
      out.push({
        type: "out_of_stock",
        severity: "high",
        message: `${product.name} is out of stock.`,
        record_type: "product",
        record_id: product.id,
        record_label: product.name,
        roles: STOCK_ROLES,
      });
    } else if (state.qty <= product.reorder_level && on("low_stock")) {
      out.push({
        type: "low_stock",
        severity: "medium",
        message: `${product.name} is low: ${state.qty} left (reorder level ${product.reorder_level}).`,
        record_type: "product",
        record_id: product.id,
        record_label: product.name,
        roles: STOCK_ROLES,
      });
    }
  }

  if (on("overdue_payment")) {
    for (const row of recoveryPending(db, { asOf: today }).filter((r) => r.overdue_days > 0)) {
      out.push({
        type: "overdue_payment",
        severity: row.overdue_days > 30 ? "high" : "medium",
        message: `${row.party_name} owes ${row.pending.toFixed(2)} on ${row.invoice_number}, ${row.overdue_days} day(s) overdue.`,
        record_type: "sale_invoice",
        record_id: row.invoice_id,
        record_label: row.invoice_number,
        roles: RECOVERY_ROLES,
      });
    }
  }

  if (on("credit_limit_exceeded")) {
    for (const party of db.parties.filter((p) => p.active && p.credit_limit > 0 && p.type !== "supplier")) {
      const balance = partyReceivable(db, party.id);
      if (balance > party.credit_limit) {
        out.push({
          type: "credit_limit_exceeded",
          severity: "high",
          message: `${party.name} balance ${balance.toFixed(2)} exceeds credit limit ${party.credit_limit.toFixed(2)}.`,
          record_type: "party",
          record_id: party.id,
          record_label: party.name,
          roles: RECOVERY_ROLES,
        });
      }
    }
  }

  if (on("supplier_payment_due")) {
    for (const inv of db.purchase_invoices.filter((i) => i.status === "posted")) {
      const pending = purchasePending(db, inv.id);
      if (pending <= 0) continue;
      const party = db.parties.find((p) => p.id === inv.party_id);
      if (!party) continue;
      const due = addDays(inv.date, party.credit_days);
      if (due < today) {
        out.push({
          type: "supplier_payment_due",
          severity: "medium",
          message: `Pay ${party.name} ${pending.toFixed(2)} for ${inv.number} (due ${due}).`,
          record_type: "purchase_invoice",
          record_id: inv.id,
          record_label: inv.number,
          roles: FINANCE_ROLES,
        });
      }
    }
  }

  for (const cheque of db.cheques) {
    if ((cheque.status === "pending" || cheque.status === "deposited") && on("cheque_due")) {
      const days = daysBetween(today, cheque.due_date);
      if (days <= db.settings.cheque_due_alert_days) {
        const party = db.parties.find((p) => p.id === cheque.party_id);
        out.push({
          type: "cheque_due",
          severity: days < 0 ? "high" : "medium",
          message:
            days < 0
              ? `Cheque ${cheque.cheque_no} (${party?.name ?? ""}) was due ${cheque.due_date} and is still ${cheque.status}.`
              : `Cheque ${cheque.cheque_no} (${party?.name ?? ""}) of ${cheque.amount.toFixed(2)} is due ${cheque.due_date}.`,
          record_type: "cheque",
          record_id: cheque.id,
          record_label: cheque.serial,
          roles: RECOVERY_ROLES,
        });
      }
    }
    if (cheque.status === "bounced" && on("cheque_bounced")) {
      const party = db.parties.find((p) => p.id === cheque.party_id);
      out.push({
        type: "cheque_bounced",
        severity: "high",
        message: `Cheque ${cheque.cheque_no} (${party?.name ?? ""}) bounced${cheque.bounce_charges > 0 ? ` with charges ${cheque.bounce_charges.toFixed(2)}` : ""}.`,
        record_type: "cheque",
        record_id: cheque.id,
        record_label: cheque.serial,
        roles: RECOVERY_ROLES,
      });
    }
  }

  if (on("dead_party")) {
    for (const row of deadParties(db, undefined, today)) {
      out.push({
        type: "dead_party",
        severity: "low",
        message: row.last_sale_date
          ? `${row.party.name} has not purchased for ${row.days_since} days.`
          : `${row.party.name} has never purchased.`,
        record_type: "party",
        record_id: row.party.id,
        record_label: row.party.name,
        roles: ["admin", "sales", "recovery"],
      });
    }
  }

  if (on("unusual_expense")) {
    for (const expense of db.expenses.filter((e) => e.status === "posted" && e.date === today)) {
      if (expense.amount > db.settings.radar.unusual_expense_amount) {
        const head = db.accounts.find((a) => a.id === expense.head_account_id);
        out.push({
          type: "unusual_expense",
          severity: "medium",
          message: `Unusual expense: ${head?.name ?? "Expense"} ${expense.amount.toFixed(2)} today.`,
          record_type: "expense",
          record_id: expense.id,
          record_label: head?.name ?? "Expense",
          roles: FINANCE_ROLES,
        });
      }
    }
  }

  if (on("large_discount")) {
    for (const inv of db.sale_invoices.filter((i) => i.status === "posted" && i.date === today)) {
      const pct = inv.gross_total > 0 ? (inv.discount_total / inv.gross_total) * 100 : 0;
      if (pct > db.settings.radar.large_discount_pct) {
        const party = db.parties.find((p) => p.id === inv.party_id);
        out.push({
          type: "large_discount",
          severity: "medium",
          message: `Large discount ${pct.toFixed(1)}% on ${inv.number} (${party?.name ?? ""}).`,
          record_type: "sale_invoice",
          record_id: inv.id,
          record_label: inv.number,
          roles: FINANCE_ROLES,
        });
      }
    }
  }

  if (on("stock_adjustment")) {
    for (const voucher of db.vouchers.filter((v) => v.source_type === "adjustment" && v.date === today && v.status === "posted")) {
      out.push({
        type: "stock_adjustment",
        severity: "low",
        message: `Stock adjustment ${voucher.number} posted today.`,
        record_type: "voucher",
        record_id: voucher.id,
        record_label: voucher.number,
        roles: FINANCE_ROLES,
      });
    }
  }

  if (on("price_change")) {
    for (const change of db.price_history.filter((h) => h.changed_at.slice(0, 10) === today)) {
      const product = db.products.find((p) => p.id === change.product_id);
      out.push({
        type: "price_change",
        severity: "low",
        message: `${product?.name ?? "Product"} ${change.field} price changed ${change.old_value.toFixed(2)} -> ${change.new_value.toFixed(2)}.`,
        record_type: "product",
        record_id: change.product_id,
        record_label: product?.name ?? change.product_id,
        roles: FINANCE_ROLES,
      });
    }
  }

  void partyPayable;
  void salePending;
  void round2;
  return out;
}

export function runRadarChecks(db: Db, today = todayPKT()): { created: number; resolved: number } {
  const conditions = collectConditions(db, today);
  const activeKeys = new Set(conditions.map((c) => `${c.type}:${c.record_id}`));
  let created = 0;
  let resolved = 0;
  // Auto-resolve alerts whose condition cleared.
  for (const alert of db.alerts) {
    if (alert.status === "resolved") continue;
    if (!activeKeys.has(`${alert.type}:${alert.record_id}`)) {
      alert.status = "resolved";
      resolved += 1;
    }
  }
  for (const condition of conditions) {
    const dedupeKey = `${condition.type}:${condition.record_id}:${today}`;
    const existingActive = db.alerts.find(
      (a) => a.type === condition.type && a.record_id === condition.record_id && a.status !== "resolved",
    );
    if (existingActive) {
      existingActive.message = condition.message;
      existingActive.severity = condition.severity;
      continue;
    }
    if (db.alerts.some((a) => a.dedupe_key === dedupeKey)) continue;
    db.alerts.push({
      id: newId(),
      type: condition.type,
      severity: condition.severity,
      message: condition.message,
      record_type: condition.record_type,
      record_id: condition.record_id,
      record_label: condition.record_label,
      dedupe_key: dedupeKey,
      date: today,
      status: "new",
      snooze_until: null,
      roles: condition.roles,
    });
    created += 1;
  }
  return { created, resolved };
}

export function visibleAlerts(db: Db, user: SessionUser, today = todayPKT()): Alert[] {
  return db.alerts
    .filter((a) => a.status !== "resolved")
    .filter((a) => user.role.key === "admin" || a.roles.includes(user.role.key))
    .filter((a) => a.status !== "snoozed" || (a.snooze_until !== null && a.snooze_until < today))
    .slice()
    .sort((a, b) => {
      const sev = { high: 0, medium: 1, low: 2 } as const;
      return sev[a.severity] - sev[b.severity] || (a.date < b.date ? 1 : -1);
    });
}

export function markAlertRead(db: Db, user: SessionUser, alertId: string): Alert {
  const alert = db.alerts.find((a) => a.id === alertId);
  if (!alert) throw new Error("Alert not found.");
  if (alert.status === "new") alert.status = "read";
  void user;
  return alert;
}

export function snoozeAlert(db: Db, user: SessionUser, alertId: string, until: string): Alert {
  const alert = db.alerts.find((a) => a.id === alertId);
  if (!alert) throw new Error("Alert not found.");
  alert.status = "snoozed";
  alert.snooze_until = until;
  void user;
  return alert;
}
