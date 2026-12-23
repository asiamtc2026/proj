"use client";

import { toast } from "@/components/Toast";
import { useClientTab } from "@/components/useClientTab";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  backupExportAction, backupRestoreAction, createUserAction, setUserRoleAction,
  updateSettingsAction, upsertRoleAction,
} from "@/app/actions/settings";
import { saveAccountAction } from "@/app/actions/ledger";
import { deleteMasterAction, deleteRoleAction, deleteUserAction } from "@/app/actions/editdelete";
import { EmptyState, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { FormField } from "@/components/Fields";
import { ConfirmDialog, Modal } from "@/components/Modal";
import PrintButton from "@/components/PrintButton";
import { fmtDateTime } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

const MODULES = ["dashboard", "inventory", "stock", "sales", "purchase", "parties", "ledger", "cashbank", "reports", "employees", "salesmen", "recovery", "cheques", "radar", "chatbot", "settings", "audit"];
const ACTIONS = ["view", "add", "edit", "cancel", "print", "export", "approve"];
const MODULE_LABELS: Record<string, string> = {
  dashboard: "Dashboard", inventory: "Inventory", stock: "Stock", sales: "Sales", purchase: "Purchase",
  parties: "Parties", ledger: "Ledger", cashbank: "Cash & Bank", reports: "Reports", employees: "Employees", salesmen: "Salesmen",
  recovery: "Recovery", cheques: "Cheques", radar: "Radar", chatbot: "Chatbot", settings: "Settings", audit: "Audit",
};

export default function SettingsClient(props: {
  tab: string;
  settings: Rec;
  roles: Rec[];
  users: Rec[];
  salesmen: Rec[];
  expenseHeads: Rec[];
  audit: Rec[];
  from: string;
  to: string;
  auditAction: string;
  auditEntity: string;
  demo: boolean;
  isAdmin: boolean;
  canEdit: boolean;
  canExport: boolean;
}) {
  const tab = useClientTab(props.tab, "/settings");
  if (tab === "roles") return <RolesTab {...props} />;
  if (tab === "users") return <UsersTab {...props} />;
  if (tab === "heads") return <HeadsTab {...props} />;
  if (tab === "backup") return <BackupTab {...props} />;
  if (tab === "audit") return <AuditTab {...props} />;
  return <GeneralTab {...props} />;
}

function useBanner() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setSuccess = (msg: string) => toast(msg);
  const node = <>{error && <div className="error">{error}</div>}</>;
  return { error, setError, setSuccess, busy, setBusy, node };
}

function GeneralTab(props: { settings: Rec; isAdmin: boolean; canEdit: boolean }) {
  const router = useRouter();
  const b = useBanner();
  const st = props.settings;
  const [open, setOpen] = useState(false);
  const initial = {
    company_name: s(st.company_name) || "Younis Melamine",
    gst_enabled: Boolean(st.gst_enabled),
    gst_rate: s(st.gst_rate ?? 18),
    dead_party_days: s(st.dead_party_days ?? 90),
    allow_negative_stock: Boolean(st.allow_negative_stock),
    allow_overdraw: Boolean(st.allow_overdraw),
    credit_limit_mode: s(st.credit_limit_mode) || "warn",
    fy_start_month: s(st.fy_start_month ?? 7),
    cheque_due_alert_days: s(st.cheque_due_alert_days ?? 3),
  };
  const [form, setForm] = useState(initial);
  const editable = props.isAdmin || props.canEdit;

  const submit = async () => {
    b.setBusy(true); b.setError(null);
    const res = (await updateSettingsAction({
      company_name: form.company_name.trim(),
      gst_enabled: form.gst_enabled,
      gst_rate: n(form.gst_rate),
      dead_party_days: n(form.dead_party_days),
      allow_negative_stock: form.allow_negative_stock,
      allow_overdraw: form.allow_overdraw,
      credit_limit_mode: form.credit_limit_mode,
      fy_start_month: n(form.fy_start_month),
      cheque_due_alert_days: n(form.cheque_due_alert_days),
    })) as unknown as ActionResult;
    b.setBusy(false);
    if (res.ok) { setOpen(false); b.setSuccess("Settings saved."); router.refresh(); }
    else b.setError(errText(res, "Could not save settings."));
  };

  const monthName = ["January","February","March","April","May","June","July","August","September","October","November","December"][n(initial.fy_start_month) - 1] ?? "July";
  const summary: [string, string][] = [
    ["Company Name", initial.company_name],
    ["Financial Year Starts", monthName],
    ["GST", initial.gst_enabled ? `Enabled — ${initial.gst_rate}%` : "Disabled"],
    ["Negative Stock", initial.allow_negative_stock ? "Allowed" : "Blocked"],
    ["Cash / Bank Overdraw", initial.allow_overdraw ? "Allowed" : "Blocked"],
    ["Credit Limit", initial.credit_limit_mode === "block" ? "Block the sale" : "Warn and ask to confirm"],
    ["Dead Party After", `${initial.dead_party_days} days`],
    ["Cheque Due Alert", `${initial.cheque_due_alert_days} days before`],
  ];

  return (
    <div className="card">
      {b.node}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Company &amp; General Settings</h2>
        <div className="spacer">
          {editable && <button type="button" className="btn btn-primary" onClick={() => { setForm(initial); b.setError(null); setOpen(true); }}>Edit Settings</button>}
        </div>
      </div>
      {!editable && <p className="note">Read-only for your role.</p>}
      <div className="table-scroll">
        <table className="data-table">
          <tbody>
            {summary.map(([k, v]) => (
              <tr key={k}><td style={{ width: "38%", fontWeight: 600 }}>{k}</td><td>{v}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note" style={{ marginTop: 10 }}>Period locking and year-end closing are in Ledger → Periods &amp; FY. Radar thresholds are in Radar → Alert Settings.</p>
      <Modal open={open} onClose={() => setOpen(false)} title="Edit Company Settings" size="wide">
        {b.error && <div className="error">{b.error}</div>}
        <div className="form-section">Company</div>
        <div className="form-grid">
          <FormField label="Company Name" required><input value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} /></FormField>
          <FormField label="Financial Year Start Month" hint="7 = July (Pakistan FY)">
            <select value={form.fy_start_month} onChange={(e) => setForm({ ...form, fy_start_month: e.target.value })}>
              {["January","February","March","April","May","June","July","August","September","October","November","December"].map((m, i) => (
                <option key={m} value={i + 1}>{m}</option>
              ))}
            </select>
          </FormField>
        </div>
        <div className="form-section">Tax (GST)</div>
        <label className="check-row"><input type="checkbox" checked={form.gst_enabled} onChange={(e) => setForm({ ...form, gst_enabled: e.target.checked })} /> Enable GST on sales invoices</label>
        <div className="form-grid">
          <FormField label="GST Rate (%)"><input type="number" min="0" step="0.01" value={form.gst_rate} disabled={!form.gst_enabled} onChange={(e) => setForm({ ...form, gst_rate: e.target.value })} /></FormField>
        </div>
        <div className="form-section">Business Rules</div>
        <label className="check-row"><input type="checkbox" checked={form.allow_negative_stock} onChange={(e) => setForm({ ...form, allow_negative_stock: e.target.checked })} /> Allow negative stock (off = block sales beyond stock)</label>
        <label className="check-row"><input type="checkbox" checked={form.allow_overdraw} onChange={(e) => setForm({ ...form, allow_overdraw: e.target.checked })} /> Allow cash/bank overdraw (off = block payments beyond balance)</label>
        <div className="form-grid">
          <FormField label="Credit Limit Behaviour">
            <select value={form.credit_limit_mode} onChange={(e) => setForm({ ...form, credit_limit_mode: e.target.value })}>
              <option value="warn">Warn and ask to confirm</option>
              <option value="block">Block the sale</option>
            </select>
          </FormField>
          <FormField label="Dead Party Days" hint="No purchase for this many days = dead party"><input type="number" min="1" step="1" value={form.dead_party_days} onChange={(e) => setForm({ ...form, dead_party_days: e.target.value })} /></FormField>
          <FormField label="Cheque Due Alert (days before)"><input type="number" min="0" step="1" value={form.cheque_due_alert_days} onChange={(e) => setForm({ ...form, cheque_due_alert_days: e.target.value })} /></FormField>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setOpen(false)} disabled={b.busy}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={b.busy} onClick={submit}>{b.busy ? "Saving…" : "Save Settings"}</button>
        </div>
      </Modal>
    </div>
  );
}

function RolesTab(props: { roles: Rec[]; isAdmin: boolean }) {
  const router = useRouter();
  const b = useBanner();
  const [selectedId, setSelectedId] = useState(s(props.roles[0]?.id));
  const selected = props.roles.find((r) => s(r.id) === selectedId) ?? props.roles[0];
  const perms = (selected?.perms ?? {}) as Rec;
  const modules = (perms.modules ?? {}) as Rec;
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const [flags, setFlags] = useState<Rec>({});
  const [dirtyFor, setDirtyFor] = useState("");

  const currentModules = (mod: string): string[] => {
    if (dirtyFor === s(selected?.id) && draft[mod]) return draft[mod];
    return Array.isArray(modules[mod]) ? (modules[mod] as string[]) : [];
  };
  const flag = (k: string, fallback: unknown) => (dirtyFor === s(selected?.id) && flags[k] !== undefined ? flags[k] : fallback);

  const toggle = (mod: string, action: string) => {
    const cur = currentModules(mod);
    const next = cur.includes(action) ? cur.filter((a) => a !== action) : [...cur, action];
    setDirtyFor(s(selected?.id));
    setDraft({ ...draft, [mod]: next });
  };

  const submit = async () => {
    if (!selected) return;
    b.setBusy(true); b.setError(null);
    const newModules: Record<string, string[]> = {};
    for (const m of MODULES) newModules[m] = currentModules(m);
    const res = (await upsertRoleAction({
      id: s(selected.id),
      key: s(selected.key),
      name: s(selected.name),
      perms: {
        modules: newModules,
        see_profit: Boolean(flag("see_profit", perms.see_profit)),
        see_cost: Boolean(flag("see_cost", perms.see_cost)),
        see_salary: Boolean(flag("see_salary", perms.see_salary)),
        see_ledger: Boolean(flag("see_ledger", perms.see_ledger)),
        rate_edit: Boolean(flag("rate_edit", perms.rate_edit)),
        max_discount_pct: n(flag("max_discount_pct", perms.max_discount_pct ?? 0)),
      },
    })) as unknown as ActionResult;
    b.setBusy(false);
    if (res.ok) { setEditOpen(false); b.setSuccess("Role permissions saved."); setDirtyFor(""); setDraft({}); setFlags({}); router.refresh(); }
    else b.setError(errText(res, "Could not save the role."));
  };

  const [editOpen, setEditOpen] = useState(false);
  const [delTarget, setDelTarget] = useState<Rec | null>(null);
  const openEditor = (roleId: string) => {
    setSelectedId(roleId); setDirtyFor(""); setDraft({}); setFlags({}); b.setError(null);
    setEditOpen(true);
  };
  const permCount = (r: Rec) => {
    const mods = ((r.perms as Rec | undefined)?.modules ?? {}) as Rec;
    return Object.values(mods).reduce((a: number, v) => a + (Array.isArray(v) ? v.length : 0), 0);
  };

  if (!selected) return <div className="card">{b.node}<EmptyState text="No roles found. Roles are seeded at setup." /></div>;

  return (
    <div className="card">
      {b.node}
      <h2>Roles &amp; Permissions</h2>
      {!props.isAdmin && <p className="note">Read-only — only Admin can change permissions.</p>}
      <div className="table-scroll">
        <table className="data-table">
          <thead><tr><th>Role</th><th>Key</th><th className="num">Permissions</th><th>Action</th></tr></thead>
          <tbody>
            {props.roles.map((r) => (
              <tr key={s(r.id)}>
                <td><b>{s(r.name)}</b></td>
                <td>{s(r.key)}</td>
                <td className="num">{permCount(r)}</td>
                <td className="row-actions">
                  <button type="button" className="btn btn-small" disabled={b.busy} onClick={() => openEditor(s(r.id))}>
                    {props.isAdmin ? "Edit Permissions" : "View Permissions"}
                  </button>
                  {props.isAdmin && r.is_system !== true && (
                    <button type="button" className="btn btn-small btn-danger" disabled={b.busy} onClick={() => setDelTarget(r)}>Delete</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title={`${props.isAdmin ? "Edit" : "View"} Permissions — ${s(selected.name)}`} size="wide">
        {b.error && <div className="error">{b.error}</div>}
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr><th>Module</th>{ACTIONS.map((a) => <th key={a} style={{ textTransform: "capitalize" }}>{a}</th>)}</tr>
          </thead>
          <tbody>
            {MODULES.map((m) => (
              <tr key={m}>
                <td>{MODULE_LABELS[m]}</td>
                {ACTIONS.map((a) => (
                  <td key={a}>
                    <input
                      type="checkbox"
                      checked={currentModules(m).includes(a)}
                      disabled={!props.isAdmin}
                      onChange={() => toggle(m, a)}
                      aria-label={`${MODULE_LABELS[m]} ${a}`}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 style={{ marginTop: 16 }}>Sensitive Data &amp; Limits</h3>
      <div className="form-grid">
        {[
          ["see_profit", "Can see profit figures"],
          ["see_cost", "Can see cost prices"],
          ["see_salary", "Can see salaries"],
          ["see_ledger", "Can see ledgers"],
          ["rate_edit", "Can edit sale rates"],
        ].map(([k, label]) => (
          <label key={k} className="check-row">
            <input
              type="checkbox"
              checked={Boolean(flag(k, perms[k]))}
              disabled={!props.isAdmin}
              onChange={(e) => { setDirtyFor(s(selected.id)); setFlags({ ...flags, [k]: e.target.checked }); }}
            />
            {label}
          </label>
        ))}
        <FormField label="Max Discount % (Admin = unlimited)">
          <input
            type="number" min="0" max="100" step="0.01"
            value={s(flag("max_discount_pct", perms.max_discount_pct ?? 0))}
            disabled={!props.isAdmin}
            onChange={(e) => { setDirtyFor(s(selected.id)); setFlags({ ...flags, max_discount_pct: e.target.value }); }}
          />
        </FormField>
      </div>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={() => setEditOpen(false)} disabled={b.busy}>Close</button>
        {props.isAdmin && (
          <button type="button" className="btn btn-primary" disabled={b.busy} onClick={submit}>{b.busy ? "Saving…" : "Save Permissions"}</button>
        )}
      </div>
      </Modal>
      <ConfirmDialog
        open={Boolean(delTarget)}
        title={`Delete Role — ${s(delTarget?.name)}`}
        message="Delete this role? It can only be deleted when no user is assigned to it. System roles cannot be deleted."
        confirmLabel="Delete"
        busy={b.busy}
        onCancel={() => setDelTarget(null)}
        onConfirm={async () => {
          if (!delTarget || b.busy) return;
          b.setBusy(true); b.setError(null);
          const res = (await deleteRoleAction(s(delTarget.id))) as unknown as ActionResult;
          b.setBusy(false);
          if (res.ok) { b.setSuccess("Role deleted."); setDelTarget(null); router.refresh(); }
          else { setDelTarget(null); b.setError(errText(res, "Could not delete the role.")); }
        }}
      />
    </div>
  );
}

function UsersTab(props: { users: Rec[]; roles: Rec[]; salesmen: Rec[]; demo: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const b = useBanner();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ email: "", display_name: "", role_id: s(props.roles[0]?.id), password: "", salesman_id: "" });
  const [delTarget, setDelTarget] = useState<Rec | null>(null);

  const roleName = (id: unknown) => s(props.roles.find((r) => s(r.id) === s(id))?.name) || "—";

  const submit = async () => {
    b.setBusy(true); b.setError(null);
    const res = (await createUserAction({
      email: form.email.trim(),
      display_name: form.display_name.trim(),
      role_id: form.role_id,
      password: props.demo ? form.password : undefined,
      salesman_id: form.salesman_id || null,
    })) as unknown as ActionResult;
    b.setBusy(false);
    if (res.ok) { b.setSuccess("User saved."); setOpen(false); router.refresh(); }
    else b.setError(errText(res, "Could not save the user."));
  };

  const cols: Column<Rec>[] = [
    { key: "name", label: "Name", value: (r) => s(r.display_name) },
    { key: "email", label: "Email", value: (r) => s(r.email) },
    {
      key: "role", label: "Role", value: (r) => roleName(r.role_id),
      render: (r) => props.isAdmin ? (
        <select
          className="inp" style={{ width: "auto" }} value={s(r.role_id)} disabled={b.busy}
          onChange={async (e) => {
            const res = (await setUserRoleAction(s(r.id), e.target.value)) as unknown as ActionResult;
            if (res.ok) { b.setSuccess("Role updated."); router.refresh(); }
            else b.setError(errText(res, "Could not change the role."));
          }}
        >
          {props.roles.map((role) => <option key={s(role.id)} value={s(role.id)}>{s(role.name)}</option>)}
        </select>
      ) : roleName(r.role_id),
    },
    { key: "salesman", label: "Salesman Link", value: (r) => s(props.salesmen.find((x) => s(x.id) === s(r.salesman_id))?.name) || "—" },
    { key: "status", label: "Status", value: (r) => (r.active === false ? "inactive" : "active"), render: (r) => <StatusBadge status={r.active === false ? "inactive" : "active"} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => props.isAdmin ? (
        <button type="button" className="btn btn-small btn-danger" disabled={b.busy} onClick={() => setDelTarget(r)}>
          {r.active === false ? "Delete" : "Delete / Deactivate"}
        </button>
      ) : null,
    },
  ];

  return (
    <div className="card">
      {b.node}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Users</h2>
        <div className="spacer">{props.isAdmin && <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>+ Add User</button>}</div>
      </div>
      {!props.isAdmin && <p className="note">User management is Admin-only.</p>}
      <DataTable rows={props.users} columns={cols} exportName="users" canExport={props.isAdmin} emptyText="No users found." />

      <Modal open={open} onClose={() => setOpen(false)} title="Add User">
        {b.error && <div className="error">{b.error}</div>}
        {props.demo ? (
          <p className="note">Demo mode: this creates a local demo user with the password below.</p>
        ) : (
          <p className="note">Supabase mode: first create the login in Supabase Auth (Authentication → Users) with this email, then save here to link the profile and role.</p>
        )}
        <div className="form-grid">
          <FormField label="Email" required><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></FormField>
          <FormField label="Display Name" required><input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} /></FormField>
          <FormField label="Role" required>
            <select value={form.role_id} onChange={(e) => setForm({ ...form, role_id: e.target.value })}>
              {props.roles.map((r) => <option key={s(r.id)} value={s(r.id)}>{s(r.name)}</option>)}
            </select>
          </FormField>
          {props.demo && <FormField label="Password" required><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></FormField>}
          <FormField label="Link to Salesman (sales role)">
            <select value={form.salesman_id} onChange={(e) => setForm({ ...form, salesman_id: e.target.value })}>
              <option value="">None</option>
              {props.salesmen.map((sm) => <option key={s(sm.id)} value={s(sm.id)}>{s(sm.name)}</option>)}
            </select>
          </FormField>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={b.busy || !form.email.trim() || !form.display_name.trim()} onClick={submit}>{b.busy ? "Saving…" : "Save User"}</button>
        </div>
      </Modal>
      <ConfirmDialog
        open={Boolean(delTarget)}
        title={`Delete User — ${s(delTarget?.display_name)}`}
        message="This deactivates the user account and signs them out everywhere, keeping audit history intact. You cannot delete your own account."
        confirmLabel="Delete / Deactivate"
        busy={b.busy}
        onCancel={() => setDelTarget(null)}
        onConfirm={async () => {
          if (!delTarget || b.busy) return;
          b.setBusy(true); b.setError(null);
          const res = (await deleteUserAction(s(delTarget.id))) as unknown as ActionResult;
          b.setBusy(false);
          if (res.ok) { b.setSuccess("User deleted / deactivated."); setDelTarget(null); router.refresh(); }
          else { setDelTarget(null); b.setError(errText(res, "Could not delete the user.")); }
        }}
      />
    </div>
  );
}

function HeadsTab(props: { expenseHeads: Rec[]; isAdmin: boolean; canEdit: boolean; canExport: boolean }) {
  const router = useRouter();
  const b = useBanner();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ id: "", code: "", name: "", group_name: "Expenses", active: true });
  const [delTarget, setDelTarget] = useState<Rec | null>(null);
  const editable = props.isAdmin || props.canEdit;
  const openHead = (r?: Rec) => {
    b.setError(null);
    setForm(r
      ? { id: s(r.id), code: s(r.code), name: s(r.name ?? r.account_name), group_name: s(r.group_name) || "Expenses", active: r.active !== false }
      : { id: "", code: "", name: "", group_name: "Expenses", active: true });
    setOpen(true);
  };

  const cols: Column<Rec>[] = [
    { key: "code", label: "Code", value: (r) => s(r.code) },
    { key: "name", label: "Expense Head", value: (r) => s(r.name ?? r.account_name) },
    { key: "group", label: "Group", value: (r) => s(r.group_name) },
    { key: "balance", label: "Balance (period)", numeric: true, value: (r) => n(r.debit) - n(r.credit), render: (r) => <span>{n(r.debit) - n(r.credit) ? `${(n(r.debit) - n(r.credit)).toLocaleString("en-PK", { minimumFractionDigits: 2 })}` : "—"}</span> },
    { key: "status", label: "Status", value: (r) => (r.active === false ? "inactive" : "active"), render: (r) => <StatusBadge status={r.active === false ? "inactive" : "active"} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => editable ? (
        <span className="row-actions">
          <button type="button" className="btn btn-small" disabled={b.busy} onClick={() => openHead(r)}>Edit</button>
          {r.is_system !== true && <button type="button" className="btn btn-small btn-danger" disabled={b.busy} onClick={() => setDelTarget(r)}>Delete</button>}
        </span>
      ) : null,
    },
  ];

  return (
    <div className="card">
      {b.node}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Expense Heads</h2>
        <div className="spacer">{editable && <button type="button" className="btn btn-primary" disabled={b.busy} onClick={() => openHead()}>+ Add Expense Head</button>}</div>
      </div>
      <p className="note">Each head is an expense account in the chart of accounts (5101 Rent, 5102 Electricity, …). New heads are created as expense accounts.</p>
      <DataTable rows={props.expenseHeads} columns={cols} exportName="expense-heads" canExport={props.canExport} emptyText="No expense heads loaded." />
      <Modal open={open} onClose={() => setOpen(false)} title={form.id ? "Edit Expense Head" : "Add Expense Head"}>
        {b.error && <div className="error">{b.error}</div>}
        <div className="form-grid">
          <FormField label="Account Code" required hint="Next free 51xx code, e.g. 5112"><input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></FormField>
          <FormField label="Head Name" required><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Packaging" /></FormField>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button
            type="button" className="btn btn-primary" disabled={b.busy || !form.name.trim() || !form.code.trim()}
            onClick={async () => {
              b.setBusy(true); b.setError(null);
              const res = (await saveAccountAction({ id: form.id || undefined, code: form.code.trim(), name: form.name.trim(), type: "expense", group_name: form.group_name, active: form.active })) as unknown as ActionResult;
              b.setBusy(false);
              if (res.ok) { b.setSuccess(form.id ? "Expense head updated." : "Expense head added."); setOpen(false); router.refresh(); }
              else b.setError(errText(res, form.id ? "Could not edit the expense head." : "Could not add the expense head."));
            }}
          >
            {b.busy ? "Saving…" : form.id ? "Save Head" : "Add Head"}
          </button>
        </div>
      </Modal>
      <ConfirmDialog
        open={Boolean(delTarget)}
        title={`Delete Expense Head — ${s(delTarget?.name ?? delTarget?.account_name)}`}
        message="Delete this expense head? System heads and heads with ledger entries cannot be deleted."
        confirmLabel="Delete"
        busy={b.busy}
        onCancel={() => setDelTarget(null)}
        onConfirm={async () => {
          if (!delTarget || b.busy) return;
          b.setBusy(true); b.setError(null);
          const res = (await deleteMasterAction("accounts", s(delTarget.id))) as unknown as ActionResult;
          b.setBusy(false);
          if (res.ok) { b.setSuccess("Expense head deleted."); setDelTarget(null); router.refresh(); }
          else { setDelTarget(null); b.setError(errText(res, "Could not delete the expense head.")); }
        }}
      />
    </div>
  );
}

function BackupTab(props: { isAdmin: boolean; demo: boolean }) {
  const router = useRouter();
  const b = useBanner();
  const [restoreText, setRestoreText] = useState("");
  const [confirmRestore, setConfirmRestore] = useState(false);

  const download = async () => {
    b.setBusy(true); b.setError(null);
    const res = (await backupExportAction()) as unknown as ActionResult;
    b.setBusy(false);
    const json = typeof res.json === "string" ? res.json : typeof res.data === "string" ? res.data : res.ok ? JSON.stringify(res.backup ?? res, null, 2) : null;
    if (res.ok && json) {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `younis-melamine-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      b.setSuccess("Backup downloaded. Keep it somewhere safe.");
    } else b.setError(errText(res, "Backup export failed."));
  };

  const restore = async () => {
    b.setBusy(true); b.setError(null);
    const res = (await backupRestoreAction(restoreText)) as unknown as ActionResult;
    b.setBusy(false);
    setConfirmRestore(false);
    if (res.ok) { b.setSuccess("Backup restored."); router.refresh(); }
    else b.setError(errText(res, "Restore failed. Check the backup file."));
  };

  return (
    <div className="card">
      {b.node}
      <h2>Backup &amp; Restore</h2>
      {!props.isAdmin && <p className="note">Backup and restore are Admin-only.</p>}
      <p className="note">
        {props.demo
          ? "Demo mode stores data in a local JSON file. Export downloads the full database as JSON; restore replaces current data with the file's contents."
          : "Supabase mode: export downloads a JSON snapshot of all business data. Supabase also keeps its own database backups — use both."}
      </p>
      <h3>Export Backup</h3>
      <button type="button" className="btn btn-primary" disabled={b.busy || !props.isAdmin} onClick={download}>{b.busy ? "Preparing…" : "Download Backup (JSON)"}</button>
      <h3 style={{ marginTop: 20 }}>Restore Backup</h3>
      <div className="field">
        <label>Backup file (.json)</label>
        <input
          type="file" accept=".json,application/json" disabled={!props.isAdmin}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setRestoreText(await f.text());
          }}
        />
      </div>
      {restoreText && <p className="note">File loaded ({Math.round(restoreText.length / 1024)} KB). Restore replaces ALL current data — this cannot be undone. Export a fresh backup first.</p>}
      <button type="button" className="btn btn-danger" disabled={b.busy || !props.isAdmin || !restoreText} onClick={() => setConfirmRestore(true)}>Restore Backup</button>
      <ConfirmDialog
        open={confirmRestore}
        title="Restore Backup"
        message="This replaces ALL current data with the backup file. Continue?"
        confirmLabel="Restore Now"
        busy={b.busy}
        onCancel={() => setConfirmRestore(false)}
        onConfirm={restore}
      />
    </div>
  );
}

function AuditTab(props: { audit: Rec[]; from: string; to: string; auditAction: string; auditEntity: string; canExport: boolean }) {
  // The store filters by date/entity; the action filter applies here.
  const rows = props.auditAction
    ? props.audit.filter((r) => s(r.action).toLowerCase().includes(props.auditAction.toLowerCase()))
    : props.audit;
  const cols: Column<Rec>[] = [
    { key: "time", label: "Date & Time", value: (r) => s(r.created_at), render: (r) => fmtDateTime(s(r.created_at)) },
    { key: "user", label: "User", value: (r) => s(r.user_email ?? r.user_id) },
    { key: "action", label: "Action", value: (r) => s(r.action) },
    { key: "entity", label: "Entity", value: (r) => s(r.entity), render: (r) => <span>{s(r.entity)}<div className="muted">{s(r.entity_id)}</div></span> },
    { key: "summary", label: "Summary", value: (r) => s(r.summary) },
    {
      key: "values", label: "Old → New", sortable: false,
      render: (r) => (
        <details>
          <summary style={{ cursor: "pointer" }}>View</summary>
          <div style={{ fontSize: 12, maxWidth: 320, overflowWrap: "anywhere" }}>
            {r.old_values ? <div><b>Old:</b> {typeof r.old_values === "string" ? s(r.old_values) : JSON.stringify(r.old_values)}</div> : null}
            {r.new_values ? <div><b>New:</b> {typeof r.new_values === "string" ? s(r.new_values) : JSON.stringify(r.new_values)}</div> : null}
            {!r.old_values && !r.new_values ? "—" : null}
          </div>
        </details>
      ),
    },
  ];
  return (
    <div className="card">
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Audit Log</h2>
        <div className="spacer"><PrintButton label="Print Audit Log" /></div>
      </div>
      <form method="get" className="filter-bar">
        <input type="hidden" name="tab" value="audit" />
        <FormField label="From"><input type="date" name="from" defaultValue={props.from} /></FormField>
        <FormField label="To"><input type="date" name="to" defaultValue={props.to} /></FormField>
        <FormField label="Action"><input name="action" defaultValue={props.auditAction} placeholder="e.g. create, cancel" /></FormField>
        <FormField label="Entity"><input name="entity" defaultValue={props.auditEntity} placeholder="e.g. sale, party" /></FormField>
        <button type="submit" className="btn btn-small btn-primary">Filter</button>
      </form>
      <DataTable rows={rows} columns={cols} exportName="audit-log" canExport={props.canExport} pageSize={30} emptyText="No audit entries match." />
    </div>
  );
}
