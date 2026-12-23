"use client";

import { toast } from "@/components/Toast";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { markAlertReadAction, runRadarChecksAction, snoozeAlertAction } from "@/app/actions/radar";
import { updateSettingsAction } from "@/app/actions/settings";
import { StatCard, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { FormField } from "@/components/Fields";
import { ConfirmDialog, Modal } from "@/components/Modal";
import { deleteMasterAction } from "@/app/actions/editdelete";
import PrintButton from "@/components/PrintButton";
import { addDaysISO, fmtDate, fmtMoney, todayISO } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

function recordLink(a: Rec): string | null {
  const t = s(a.record_type);
  const id = s(a.record_id);
  if (!id) return null;
  if (t === "product") return `/stock?tab=ledger&product=${id}`;
  if (t === "party") return `/parties/${id}?tab=recovery`;
  if (t === "cheque") return `/cheques?view=${id}`;
  if (t === "sale" || t === "invoice" || t === "sale_invoice") return `/sales?view=${id}`;
  if (t === "purchase" || t === "purchase_invoice") return `/purchases?view=${id}`;
  if (t === "expense") return `/cash-bank?tab=expenses`;
  if (t === "voucher") return `/ledger?tab=vouchers&view=${id}`;
  return null;
}

export default function RadarClient(props: {
  tab: string;
  alerts: Rec[];
  settings: Rec;
  canEdit: boolean;
  canExport: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(props.tab, "/radar");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [severity, setSeverity] = useState("all");
  const [statusFilter, setStatusFilter] = useState("active");
  const [snoozeTarget, setSnoozeTarget] = useState<Rec | null>(null);
  const [snoozeDays, setSnoozeDays] = useState("3");
  const [delTarget, setDelTarget] = useState<Rec | null>(null);

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
    </>
  );

  const runChecks = async () => {
    setBusy(true); setError(null);
    const res = (await runRadarChecksAction()) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Radar checks completed."); router.refresh(); }
    else setError(errText(res, "Radar checks failed."));
  };

  const markRead = async (a: Rec) => {
    if (busy) return;
    setBusy(true); setError(null);
    const res = (await markAlertReadAction(s(a.id))) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) router.refresh();
    else setError(errText(res, "Could not mark the alert read."));
  };

  if (tab === "settings") {
    return <RadarSettings settings={props.settings} isAdmin={props.isAdmin} banners={banners} />;
  }

  const filtered = props.alerts.filter((a) => {
    if (severity !== "all" && s(a.severity) !== severity) return false;
    const st = s(a.status);
    if (statusFilter === "active" && (st === "resolved")) return false;
    if (statusFilter === "new" && st !== "new") return false;
    if (statusFilter === "read" && st !== "read") return false;
    if (statusFilter === "snoozed" && st !== "snoozed") return false;
    if (statusFilter === "resolved" && st !== "resolved") return false;
    return true;
  });

  const counts = {
    high: props.alerts.filter((a) => s(a.severity) === "high" && s(a.status) === "new").length,
    medium: props.alerts.filter((a) => s(a.severity) === "medium" && s(a.status) === "new").length,
    low: props.alerts.filter((a) => s(a.severity) === "low" && s(a.status) === "new").length,
    total: props.alerts.filter((a) => s(a.status) === "new").length,
  };

  const cols: Column<Rec>[] = [
    { key: "severity", label: "Severity", value: (r) => s(r.severity), render: (r) => <StatusBadge status={s(r.severity)} /> },
    { key: "type", label: "Type", value: (r) => s(r.type).replace(/_/g, " ") },
    {
      key: "message", label: "Alert", value: (r) => s(r.message),
      render: (r) => {
        const link = recordLink(r);
        return (
          <span>
            {s(r.message)}
            {r.record_label ? <div className="muted">{link ? <Link href={link}>{s(r.record_label)}</Link> : s(r.record_label)}</div> : null}
          </span>
        );
      },
    },
    { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
    { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <span><StatusBadge status={s(r.status)} />{r.snooze_until && s(r.status) === "snoozed" ? <div className="muted">until {fmtDate(s(r.snooze_until))}</div> : null}</span> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => {
        const link = recordLink(r);
        return (
          <span className="row-actions">
            {link && <Link className="btn btn-small" href={link}>Open Record</Link>}
            {props.canEdit && s(r.status) === "new" && <button type="button" className="btn btn-small" disabled={busy} onClick={() => markRead(r)}>Mark Read</button>}
            {props.canEdit && s(r.status) !== "resolved" && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setSnoozeTarget(r)}>Snooze</button>}
            {props.canEdit && <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => setDelTarget(r)}>Delete</button>}
          </span>
        );
      },
    },
  ];

  return (
    <div className="card">
      {banners}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Alert Center</h2>
        <div className="spacer">
          <PrintButton label="Print Alerts" />
          <button type="button" className="btn btn-primary" disabled={busy} onClick={runChecks}>{busy ? "Running…" : "Run Checks Now"}</button>
        </div>
      </div>
      <div className="stat-grid">
        <StatCard label="New Alerts" value={counts.total} tone="red" />
        <StatCard label="High Severity" value={counts.high} tone="red" />
        <StatCard label="Medium Severity" value={counts.medium} tone="amber" />
        <StatCard label="Low Severity" value={counts.low} tone="blue" />
      </div>
      <DataTable
        rows={filtered}
        columns={cols}
        exportName="radar-alerts"
        canExport={props.canExport}
        searchPlaceholder="Search alerts…"
        emptyText="No alerts match. Run checks to scan the business now."
        rowClass={(r) => (s(r.severity) === "high" && s(r.status) === "new" ? "row-danger" : "")}
        filterSlot={
          <>
            <select className="inp" style={{ width: "auto" }} value={severity} onChange={(e) => setSeverity(e.target.value)} aria-label="Severity filter">
              <option value="all">All severities</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <select className="inp" style={{ width: "auto" }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Status filter">
              <option value="active">Active (not resolved)</option>
              <option value="new">New</option>
              <option value="read">Read</option>
              <option value="snoozed">Snoozed</option>
              <option value="resolved">Resolved</option>
              <option value="all">All</option>
            </select>
          </>
        }
      />

      <Modal open={Boolean(snoozeTarget)} onClose={() => setSnoozeTarget(null)} title="Snooze Alert">
        {error && <div className="error">{error}</div>}
        <p>{s(snoozeTarget?.message)}</p>
        <FormField label="Snooze for (days)">
          <select value={snoozeDays} onChange={(e) => setSnoozeDays(e.target.value)}>
            <option value="1">1 day</option>
            <option value="3">3 days</option>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
          </select>
        </FormField>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setSnoozeTarget(null)}>Cancel</button>
          <button
            type="button" className="btn btn-primary" disabled={busy}
            onClick={async () => {
              if (!snoozeTarget) return;
              setBusy(true); setError(null);
              const until = addDaysISO(todayISO(), Number(snoozeDays));
              const res = (await snoozeAlertAction(s(snoozeTarget.id), until)) as unknown as ActionResult;
              setBusy(false);
              if (res.ok) { toast("Alert snoozed."); setSnoozeTarget(null); router.refresh(); }
              else setError(errText(res, "Could not snooze the alert."));
            }}
          >
            {busy ? "Saving…" : "Snooze"}
          </button>
        </div>
      </Modal>
      <ConfirmDialog
        open={Boolean(delTarget)}
        title="Delete Alert"
        message={`Delete this alert? ${s(delTarget?.message)} If the condition still exists, the next radar check may raise it again.`}
        confirmLabel="Delete"
        busy={busy}
        onCancel={() => setDelTarget(null)}
        onConfirm={async () => {
          if (!delTarget || busy) return;
          setBusy(true); setError(null);
          const res = (await deleteMasterAction("alerts", s(delTarget.id))) as unknown as ActionResult;
          setBusy(false);
          if (res.ok) { toast("Alert deleted."); setDelTarget(null); router.refresh(); }
          else { setDelTarget(null); setError(errText(res, "Could not delete the alert.")); }
        }}
      />
    </div>
  );
}

const TOGGLE_LABELS: Record<string, string> = {
  low_stock: "Low stock alerts",
  out_of_stock: "Out of stock alerts",
  overdue_payment: "Overdue payment alerts",
  credit_limit_exceeded: "Credit limit exceeded alerts",
  supplier_payment_due: "Supplier payment due alerts",
  cheque_due: "Cheque due alerts",
  cheque_bounced: "Bounced cheque alerts",
  dead_party: "Dead party alerts",
  unusual_expense: "Unusual expense alerts",
  large_discount: "Large discount alerts",
  stock_adjustment: "Stock adjustment alerts",
  price_change: "Price change alerts",
};

function RadarSettings({ settings, isAdmin, banners }: { settings: Rec; isAdmin: boolean; banners: React.ReactNode }) {
  const router = useRouter();
  const radar = (settings.radar ?? {}) as Rec;
  const toggles = (radar.toggles ?? {}) as Rec;
  const [form, setForm] = useState({
    cheque_due_alert_days: s(settings.cheque_due_alert_days ?? 3),
    dead_party_days: s(settings.dead_party_days ?? 90),
    large_discount_pct: s(radar.large_discount_pct ?? 20),
    unusual_expense_amount: s(radar.unusual_expense_amount ?? 50000),
  });
  const [toggleState, setToggleState] = useState<Record<string, boolean>>(
    Object.fromEntries(Object.keys(TOGGLE_LABELS).map((k) => [k, toggles[k] !== false])),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const submit = async () => {
    setBusy(true); setError(null);
    const res = (await updateSettingsAction({
      cheque_due_alert_days: n(form.cheque_due_alert_days),
      dead_party_days: n(form.dead_party_days),
      radar: {
        large_discount_pct: n(form.large_discount_pct),
        unusual_expense_amount: n(form.unusual_expense_amount),
        toggles: toggleState,
      },
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { setOpen(false); toast("Alert settings saved."); router.refresh(); }
    else setError(errText(res, "Could not save alert settings."));
  };

  const onCount = Object.values(toggleState).filter(Boolean).length;
  const summary: [string, string][] = [
    ["Cheque due alert", `${form.cheque_due_alert_days} days before`],
    ["Dead party after", `${form.dead_party_days} days`],
    ["Large discount alert above", `${form.large_discount_pct}%`],
    ["Unusual expense alert above", `Rs ${fmtMoney(n(form.unusual_expense_amount))}`],
    ["Alert types on", `${onCount} of ${Object.keys(TOGGLE_LABELS).length}`],
  ];

  return (
    <div className="card">
      {banners}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Alert Settings</h2>
        <div className="spacer">
          {isAdmin && <button type="button" className="btn btn-primary" onClick={() => { setError(null); setOpen(true); }}>Edit Alert Settings</button>}
        </div>
      </div>
      {!isAdmin && <p className="note">Only Admin can change alert settings. Current values are shown read-only.</p>}
      <div className="table-scroll">
        <table className="data-table">
          <tbody>
            {summary.map(([k, v]) => (
              <tr key={k}><td style={{ width: "46%", fontWeight: 600 }}>{k}</td><td>{v}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note" style={{ marginTop: 10 }}>Alerts are generated daily and on key events. Resolved conditions close alerts automatically. Alert visibility follows role permissions (set in Settings → Roles).</p>
      <Modal open={open} onClose={() => setOpen(false)} title="Edit Alert Settings" size="wide">
        {error && <div className="error">{error}</div>}
        <div className="form-section">Thresholds</div>
        <div className="form-grid">
          <FormField label="Cheque due alert (days before)"><input type="number" min="0" step="1" value={form.cheque_due_alert_days} onChange={(e) => setForm({ ...form, cheque_due_alert_days: e.target.value })} /></FormField>
          <FormField label="Dead party days (no purchase)"><input type="number" min="1" step="1" value={form.dead_party_days} onChange={(e) => setForm({ ...form, dead_party_days: e.target.value })} /></FormField>
          <FormField label="Large discount alert above (%)"><input type="number" min="0" step="0.01" value={form.large_discount_pct} onChange={(e) => setForm({ ...form, large_discount_pct: e.target.value })} /></FormField>
          <FormField label="Unusual expense alert above (Rs)"><input type="number" min="0" step="0.01" value={form.unusual_expense_amount} onChange={(e) => setForm({ ...form, unusual_expense_amount: e.target.value })} /></FormField>
        </div>
        <div className="form-section">Alert Types On/Off</div>
        <div className="form-grid">
          {Object.entries(TOGGLE_LABELS).map(([key, label]) => (
            <label key={key} className="check-row">
              <input
                type="checkbox"
                checked={toggleState[key]}
                onChange={(e) => setToggleState({ ...toggleState, [key]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : "Save Alert Settings"}</button>
        </div>
      </Modal>
    </div>
  );
}
