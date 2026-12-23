"use client";

import { toast } from "@/components/Toast";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  addAdvanceAction, generateSalaryAction, markAttendanceAction, paySalaryAction,
  regenerateSalaryAction, saveEmployeeAction,
} from "@/app/actions/employees";
import { EmptyState, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { FormField } from "@/components/Fields";
import { ConfirmDialog, Modal } from "@/components/Modal";
import {
  deleteAdvanceAction, deleteMasterAction, deleteSalaryAction, editAdvanceAction,
} from "@/app/actions/editdelete";
import { stripQueryParams } from "@/components/NavSelect";
import { NavSelect } from "@/components/NavSelect";
import { BankAccountPicker, type BankOption } from "@/components/Pickers";
import PrintButton from "@/components/PrintButton";
import { fmtDate, fmtMoney, monthLabel, todayISO } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

const ATT_STATUSES = ["present", "absent", "leave", "half_day", "late"];

function emptyEmployee(): Rec {
  return {
    id: "", code: "", name: "", cnic: "", phone: "", address: "", designation: "",
    department: "", joining_date: todayISO(), salary_type: "monthly", basic: "", allowances: "",
    emergency_contact: "", documents: "", status: "active", salesman_id: "",
  };
}

export default function EmployeesClient(props: {
  tab: string;
  employees: Rec[];
  salesmen: Rec[];
  banks: Rec[];
  sheet: Rec[];
  salaries: Rec[];
  employeeDetail: { employee: Rec; advances: Rec[]; salaries: Rec[]; attendanceSummary: Rec } | null;
  employeeId: string;
  month: string;
  canAdd: boolean;
  canEdit: boolean;
  canExport: boolean;
  seeSalary: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(props.tab, "/employees");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [empOpen, setEmpOpen] = useState(false);
  const [form, setForm] = useState<Rec>(emptyEmployee());
  const [profileId, setProfileId] = useState<string | null>(null);
  const [delTarget, setDelTarget] = useState<{ kind: "employee" | "advance" | "salary"; id: string; label: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const confirmDelete = async () => {
    if (!delTarget || deleting) return;
    setDeleting(true); setError(null);
    const res = (delTarget.kind === "employee"
      ? await deleteMasterAction("employees", delTarget.id)
      : delTarget.kind === "advance"
        ? await deleteAdvanceAction(delTarget.id)
        : await deleteSalaryAction(delTarget.id)) as unknown as ActionResult;
    setDeleting(false);
    if (res.ok) { toast(`${delTarget.label} deleted.`); setDelTarget(null); router.refresh(); }
    else { setDelTarget(null); setError(errText(res, `Could not delete the ${delTarget.label.toLowerCase()}.`)); }
  };

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
    </>
  );
  const bankOptions: BankOption[] = props.banks.map((b) => ({ id: s(b.id), bank_name: s(b.bank_name), account_title: s(b.account_title), account_no: s(b.account_no) }));
  const empName = (id: unknown) => s(props.employees.find((e) => s(e.id) === s(id))?.name) || s(id);
  const activeEmployees = props.employees.filter((e) => s(e.status) !== "inactive");

  const openEmployee = (e?: Rec) => {
    setError(null);
    setForm(e ? { ...emptyEmployee(), ...e } : emptyEmployee());
    setEmpOpen(true);
  };

  const submitEmployee = async () => {
    setBusy(true); setError(null);
    const res = (await saveEmployeeAction({
      id: s(form.id) || undefined,
      code: s(form.code).trim() || undefined,
      name: s(form.name).trim(),
      cnic: s(form.cnic).trim() || null,
      phone: s(form.phone).trim() || null,
      address: s(form.address).trim() || null,
      designation: s(form.designation).trim() || null,
      department: s(form.department).trim() || null,
      joining_date: s(form.joining_date) || null,
      salary_type: s(form.salary_type),
      basic: n(form.basic),
      allowances: n(form.allowances),
      emergency_contact: s(form.emergency_contact).trim() || null,
      documents: s(form.documents).trim() || null,
      status: s(form.status),
      salesman_id: s(form.salesman_id) || null,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Employee saved."); setEmpOpen(false); router.refresh(); }
    else setError(errText(res, "Could not save the employee."));
  };

  const employeeModal = (
    <Modal open={empOpen} onClose={() => setEmpOpen(false)} title={s(form.id) ? "Edit Employee" : "Add Employee"} size="wide">
      {error && <div className="error">{error}</div>}
      <div className="form-grid">
        <FormField label="Employee Code" hint="Leave blank to auto-generate"><input value={s(form.code)} onChange={(e) => setForm({ ...form, code: e.target.value })} /></FormField>
        <FormField label="Name" required><input value={s(form.name)} onChange={(e) => setForm({ ...form, name: e.target.value })} /></FormField>
        <FormField label="CNIC"><input value={s(form.cnic)} onChange={(e) => setForm({ ...form, cnic: e.target.value })} /></FormField>
        <FormField label="Phone"><input value={s(form.phone)} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></FormField>
        <FormField label="Designation"><input value={s(form.designation)} onChange={(e) => setForm({ ...form, designation: e.target.value })} /></FormField>
        <FormField label="Department"><input value={s(form.department)} onChange={(e) => setForm({ ...form, department: e.target.value })} /></FormField>
        <FormField label="Joining Date"><input type="date" value={s(form.joining_date)} onChange={(e) => setForm({ ...form, joining_date: e.target.value })} /></FormField>
        <FormField label="Salary Type" required>
          <select value={s(form.salary_type)} onChange={(e) => setForm({ ...form, salary_type: e.target.value })}>
            <option value="monthly">Monthly</option>
            <option value="daily">Daily</option>
          </select>
        </FormField>
        {props.seeSalary && <FormField label="Basic Salary (Rs)" required><input type="number" min="0" step="0.01" value={s(form.basic)} onChange={(e) => setForm({ ...form, basic: e.target.value })} /></FormField>}
        {props.seeSalary && <FormField label="Allowances (Rs)"><input type="number" min="0" step="0.01" value={s(form.allowances)} onChange={(e) => setForm({ ...form, allowances: e.target.value })} /></FormField>}
        <FormField label="Emergency Contact"><input value={s(form.emergency_contact)} onChange={(e) => setForm({ ...form, emergency_contact: e.target.value })} /></FormField>
        <FormField label="Documents (file names)"><input value={s(form.documents)} onChange={(e) => setForm({ ...form, documents: e.target.value })} placeholder="CNIC copy, photo…" /></FormField>
        <FormField label="Link as Salesman">
          <select value={s(form.salesman_id)} onChange={(e) => setForm({ ...form, salesman_id: e.target.value })}>
            <option value="">Not a salesman</option>
            {props.salesmen.map((sm) => <option key={s(sm.id)} value={s(sm.id)}>{s(sm.name)}</option>)}
          </select>
        </FormField>
        <FormField label="Status">
          <select value={s(form.status)} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </FormField>
      </div>
      <FormField label="Address"><textarea rows={2} value={s(form.address)} onChange={(e) => setForm({ ...form, address: e.target.value })} /></FormField>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={() => setEmpOpen(false)}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !s(form.name).trim()} onClick={submitEmployee}>{busy ? "Saving…" : "Save Employee"}</button>
      </div>
    </Modal>
  );

  if (tab === "attendance") {
    return <AttendanceTab {...props} banners={banners} activeEmployees={activeEmployees} employeeModal={employeeModal} />;
  }
  if (tab === "salary") {
    return <SalaryTab {...props} banners={banners} bankOptions={bankOptions} empName={empName} employeeModal={employeeModal} />;
  }
  if (tab === "advances") {
    return <AdvancesTab {...props} banners={banners} empName={empName} bankOptions={bankOptions} employeeModal={employeeModal} />;
  }

  const cols: Column<Rec>[] = [
    { key: "code", label: "Code", value: (r) => s(r.code) },
    { key: "name", label: "Employee", value: (r) => s(r.name), render: (r) => <span><button type="button" className="btn btn-small btn-ghost" onClick={() => { setProfileId(s(r.id)); window.history.replaceState(null, "", `/employees?employee=${s(r.id)}`); }}>{s(r.name)}</button>{r.designation ? <div className="muted">{s(r.designation)}{r.department ? ` · ${s(r.department)}` : ""}</div> : null}</span> },
    { key: "phone", label: "Phone", value: (r) => s(r.phone) },
    { key: "joining", label: "Joining", value: (r) => s(r.joining_date), render: (r) => fmtDate(s(r.joining_date)) },
    { key: "type", label: "Salary Type", value: (r) => s(r.salary_type) },
    ...(props.seeSalary ? [
      { key: "basic", label: "Basic", numeric: true, value: (r: Rec) => n(r.basic), render: (r: Rec) => fmtMoney(r.basic as number) } as Column<Rec>,
      { key: "allow", label: "Allowances", numeric: true, value: (r: Rec) => n(r.allowances), render: (r: Rec) => fmtMoney(r.allowances as number) } as Column<Rec>,
    ] : []),
    { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => (
        <span className="row-actions">
          {props.canEdit && <button type="button" className="btn btn-small" disabled={deleting} onClick={() => openEmployee(r)}>Edit</button>}
          {props.canEdit && <button type="button" className="btn btn-small btn-danger" disabled={deleting} onClick={() => setDelTarget({ kind: "employee", id: s(r.id), label: `Employee ${s(r.name)}` })}>Delete</button>}
          <Link className="btn btn-small" href={`/employees?tab=advances&employee=${s(r.id)}`}>Advances</Link>
        </span>
      ),
    },
  ];

  const profile = props.employeeDetail && (profileId || props.employeeId) ? props.employeeDetail : null;

  return (
    <div className="card">
      {banners}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Employees</h2>
        <div className="spacer">{props.canAdd && <button type="button" className="btn btn-primary" onClick={() => openEmployee()}>+ Add Employee</button>}</div>
      </div>
      {!props.seeSalary && <p className="note">Salary figures are hidden for your role.</p>}
      <DataTable rows={props.employees} columns={cols} exportName="employees" canExport={props.canExport} emptyText="No employees yet." />
      {profile && (
        <Modal open onClose={() => { setProfileId(null); stripQueryParams("employee"); }} title={`Employee — ${s(profile.employee.name)}`} size="wide">
          <div className="form-grid" style={{ fontSize: 14 }}>
            <div><b>Code:</b> {s(profile.employee.code)}</div>
            <div><b>CNIC:</b> {s(profile.employee.cnic) || "—"}</div>
            <div><b>Phone:</b> {s(profile.employee.phone) || "—"}</div>
            <div><b>Designation:</b> {s(profile.employee.designation) || "—"}</div>
            <div><b>Department:</b> {s(profile.employee.department) || "—"}</div>
            <div><b>Joining:</b> {fmtDate(s(profile.employee.joining_date))}</div>
            <div><b>Emergency:</b> {s(profile.employee.emergency_contact) || "—"}</div>
            <div><b>Documents:</b> {s(profile.employee.documents) || "—"}</div>
            <div><b>Address:</b> {s(profile.employee.address) || "—"}</div>
          </div>
          <h3 style={{ marginTop: 14 }}>Attendance Summary (all time)</h3>
          <div className="stat-grid">
            <div className="stat-card"><div className="stat-label">Present</div><div className="stat-value">{n(profile.attendanceSummary.present)}</div></div>
            <div className="stat-card"><div className="stat-label">Absent</div><div className="stat-value">{n(profile.attendanceSummary.absent)}</div></div>
            <div className="stat-card"><div className="stat-label">Leave</div><div className="stat-value">{n(profile.attendanceSummary.leave)}</div></div>
            <div className="stat-card"><div className="stat-label">Half Day</div><div className="stat-value">{n(profile.attendanceSummary.half_day)}</div></div>
            <div className="stat-card"><div className="stat-label">Late</div><div className="stat-value">{n(profile.attendanceSummary.late)}</div></div>
          </div>
          <h3 style={{ marginTop: 14 }}>Advances</h3>
          {profile.advances.length ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>Date</th><th className="num">Amount</th><th className="num">Installment</th><th className="num">Recovered</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {profile.advances.map((a, i) => (
                    <tr key={s(a.id) || i}>
                      <td>{fmtDate(s(a.date))}</td>
                      <td className="num">{fmtMoney(a.amount as number)}</td>
                      <td className="num">{fmtMoney(a.installment as number)}</td>
                      <td className="num">{fmtMoney(a.recovered as number)}</td>
                      <td><StatusBadge status={s(a.status)} /></td>
                      <td>{props.canEdit && <span className="row-actions"><Link className="btn btn-small" href={`/employees?tab=advances&employee=${s(profile.employee.id)}`}>Edit</Link><button type="button" className="btn btn-small btn-danger" disabled={deleting} onClick={() => setDelTarget({ kind: "advance", id: s(a.id), label: "Advance" })}>Delete</button></span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState text="No advances for this employee." />}
          <h3 style={{ marginTop: 14 }}>Recent Salaries</h3>
          {profile.salaries.length ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>Month</th><th className="num">Net</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {profile.salaries.slice(0, 6).map((sal, i) => (
                    <tr key={s(sal.id) || i}>
                      <td>{monthLabel(s(sal.month))}</td>
                      <td className="num">{props.seeSalary ? fmtMoney(sal.net as number) : "—"}</td>
                      <td><StatusBadge status={s(sal.status)} /></td>
                      <td><span className="row-actions"><Link className="btn btn-small" href={`/employees/salary/${s(sal.id)}/print`}>Slip</Link>{props.canEdit && s(sal.status) !== "paid" && <button type="button" className="btn btn-small btn-danger" disabled={deleting} onClick={() => setDelTarget({ kind: "salary", id: s(sal.id), label: "Salary" })}>Delete</button>}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState text="No salaries generated yet." />}
          <div className="modal-foot">
            <button type="button" className="btn btn-primary" onClick={() => { setProfileId(null); stripQueryParams("employee"); }}>Close</button>
          </div>
        </Modal>
      )}
      <ConfirmDialog
        open={Boolean(delTarget)}
        title={`Delete ${delTarget?.label ?? ""}`}
        message={delTarget?.kind === "employee"
          ? "Delete this employee? If the employee has attendance, salary or advance history, deletion will be blocked — set the employee Inactive instead."
          : delTarget?.kind === "advance"
            ? "Delete this advance? Its cash/bank payment and any salary recoveries will be reversed."
            : "Delete this unpaid salary? It can be generated again for the month."}
        confirmLabel="Delete"
        busy={deleting}
        onCancel={() => setDelTarget(null)}
        onConfirm={confirmDelete}
      />
      {employeeModal}
    </div>
  );
}

function AttendanceTab(props: {
  employees: Rec[];
  sheet: Rec[];
  month: string;
  canAdd: boolean;
  canExport: boolean;
  banners: React.ReactNode;
  activeEmployees: Rec[];
  employeeModal: React.ReactNode;
}) {
  const router = useRouter();
  const [date, setDate] = useState(todayISO());
  const [entries, setEntries] = useState<Record<string, { status: string; remarks: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const getEntry = (id: string) => entries[id] ?? { status: "present", remarks: "" };

  const submit = async () => {
    setBusy(true); setError(null);
    const list = props.activeEmployees.map((e) => ({
      employee_id: s(e.id),
      date,
      status: getEntry(s(e.id)).status,
      remarks: getEntry(s(e.id)).remarks || undefined,
    }));
    const res = (await markAttendanceAction(list)) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { setOpen(false); toast(`Attendance saved for ${fmtDate(date)}.`); router.refresh(); }
    else setError(errText(res, "Could not save attendance."));
  };

  const daysInMonth = (() => {
    const [y, m] = props.month.split("-").map(Number);
    return new Date(y, m, 0).getDate();
  })();

  return (
    <div>
      <div className="card">
        {props.banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Mark Attendance</h2>
          <div className="spacer">
            <button type="button" className="btn btn-primary" disabled={!props.canAdd || props.activeEmployees.length === 0} onClick={() => { setError(null); setOpen(true); }}>
              + Mark Attendance
            </button>
          </div>
        </div>
        <p className="note">Mark the whole team for a date in one go. The monthly sheet below updates after saving.</p>
        {props.activeEmployees.length === 0 && <EmptyState text="No active employees. Add employees first." />}
        <Modal open={open} onClose={() => setOpen(false)} title="Mark Attendance" size="wide">
          {error && <div className="error">{error}</div>}
          <div className="filter-bar">
            <FormField label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
            <button type="button" className="btn btn-small" onClick={() => setEntries(Object.fromEntries(props.activeEmployees.map((e) => [s(e.id), { status: "present", remarks: "" }])))}>Mark all Present</button>
            <button type="button" className="btn btn-small" onClick={() => setEntries(Object.fromEntries(props.activeEmployees.map((e) => [s(e.id), { status: "absent", remarks: "" }])))}>Mark all Absent</button>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Employee</th><th>Status</th><th>Remarks</th></tr></thead>
              <tbody>
                {props.activeEmployees.map((e) => (
                  <tr key={s(e.id)}>
                    <td>{s(e.name)} <span className="muted">({s(e.code)})</span></td>
                    <td>
                      <select
                        className="inp" style={{ width: "auto" }}
                        value={getEntry(s(e.id)).status}
                        onChange={(ev) => setEntries({ ...entries, [s(e.id)]: { ...getEntry(s(e.id)), status: ev.target.value } })}
                      >
                        {ATT_STATUSES.map((st) => <option key={st} value={st}>{st.replace("_", " ")}</option>)}
                      </select>
                    </td>
                    <td>
                      <input
                        className="inp" value={getEntry(s(e.id)).remarks}
                        onChange={(ev) => setEntries({ ...entries, [s(e.id)]: { ...getEntry(s(e.id)), remarks: ev.target.value } })}
                        aria-label="Remarks"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || !props.canAdd} onClick={submit}>{busy ? "Saving…" : "Save Attendance"}</button>
          </div>
        </Modal>
      </div>

      <div className="card">
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Monthly Sheet — {monthLabel(props.month)}</h2>
          <div className="spacer">
            <form method="get" style={{ display: "flex", gap: 8, alignItems: "end" }}>
              <input type="hidden" name="tab" value="attendance" />
              <FormField label="Month"><input type="month" name="month" defaultValue={props.month} /></FormField>
              <button type="submit" className="btn btn-small btn-primary">Show</button>
            </form>
            <PrintButton label="Print Sheet" />
          </div>
        </div>
        {props.sheet.length === 0 ? (
          <EmptyState text="No attendance recorded for this month." />
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  {Array.from({ length: daysInMonth }, (_, i) => <th key={i} className="num">{i + 1}</th>)}
                  <th className="num">P</th><th className="num">A</th><th className="num">L</th><th className="num">H</th><th className="num">Late</th>
                </tr>
              </thead>
              <tbody>
                {props.sheet.map((r, ri) => {
                  const days = (r.days ?? r.entries ?? {}) as Rec;
                  const cell = (d: number) => {
                    const key = `${props.month}-${String(d).padStart(2, "0")}`;
                    const v = s(days[key] ?? days[String(d)] ?? "");
                    const map: Record<string, string> = { present: "P", absent: "A", leave: "L", half_day: "H", late: "Lt" };
                    return map[v] ?? (v ? v.slice(0, 1).toUpperCase() : "·");
                  };
                  return (
                    <tr key={s(r.employee_id ?? r.id) || ri}>
                      <td>{s(r.name ?? r.employee_name)}</td>
                      {Array.from({ length: daysInMonth }, (_, i) => <td key={i} className="num">{cell(i + 1)}</td>)}
                      <td className="num">{n(r.present ?? r.present_days)}</td>
                      <td className="num">{n(r.absent ?? r.absent_days)}</td>
                      <td className="num">{n(r.leave ?? r.leave_days)}</td>
                      <td className="num">{n(r.half_day ?? r.half_days)}</td>
                      <td className="num">{n(r.late ?? r.late_days)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="note">P = Present, A = Absent, L = Leave, H = Half day, Lt = Late.</p>
      </div>
      {props.employeeModal}
    </div>
  );
}

function SalaryTab(props: {
  employees: Rec[];
  salaries: Rec[];
  month: string;
  banks: Rec[];
  canAdd: boolean;
  canExport: boolean;
  seeSalary: boolean;
  banners: React.ReactNode;
  bankOptions: BankOption[];
  empName: (id: unknown) => string;
  employeeModal: React.ReactNode;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [genTarget, setGenTarget] = useState<Rec | null>(null);
  const [overtime, setOvertime] = useState("0");
  const [payTarget, setPayTarget] = useState<Rec | null>(null);
  const [payMode, setPayMode] = useState<"cash" | "bank">("cash");
  const [payBank, setPayBank] = useState("");
  const [regenTarget, setRegenTarget] = useState<Rec | null>(null);
  const [delTarget, setDelTarget] = useState<Rec | null>(null);

  const salaryOf = (empId: string) => props.salaries.find((x) => s(x.employee_id) === empId);

  const generate = async (emp: Rec) => {
    setBusy(true); setError(null);
    const res = (await generateSalaryAction(s(emp.id), props.month, { overtime: Number(overtime) || 0 })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast(`Salary generated for ${s(emp.name)}.`); setGenTarget(null); router.refresh(); }
    else setError(errText(res, "Could not generate salary."));
  };

  const regenerate = async () => {
    if (!regenTarget) return;
    setBusy(true); setError(null);
    const res = (await regenerateSalaryAction(s(regenTarget.id), { overtime: Number(overtime) || 0 })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast(`Salary updated for ${props.empName(regenTarget.employee_id)}.`); setRegenTarget(null); router.refresh(); }
    else setError(errText(res, "Could not edit the salary."));
  };

  const cols: Column<Rec>[] = [
    { key: "employee", label: "Employee", value: (r) => props.empName(r.employee_id) },
    { key: "basic", label: "Basic", numeric: true, value: (r) => n(r.basic), render: (r) => fmtMoney(r.basic as number) },
    { key: "allow", label: "Allowances", numeric: true, value: (r) => n(r.allowances), render: (r) => fmtMoney(r.allowances as number) },
    { key: "ot", label: "Overtime", numeric: true, value: (r) => n(r.overtime), render: (r) => fmtMoney(r.overtime as number) },
    { key: "absent", label: "Absent Days", numeric: true, value: (r) => n(r.absent_days) },
    { key: "ded", label: "Deductions", numeric: true, value: (r) => n(r.deductions), render: (r) => fmtMoney(r.deductions as number) },
    { key: "adv", label: "Advance Recovery", numeric: true, value: (r) => n(r.advance_recovery), render: (r) => fmtMoney(r.advance_recovery as number) },
    { key: "net", label: "Net Payable", numeric: true, value: (r) => n(r.net), render: (r) => <b>{fmtMoney(r.net as number)}</b> },
    { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => (
        <span className="row-actions">
          <Link className="btn btn-small" href={`/employees/salary/${s(r.id)}/print`}>Slip</Link>
          {s(r.status) !== "paid" && props.canAdd && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setPayTarget(r)}>Pay</button>}
          {s(r.status) !== "paid" && props.canAdd && <button type="button" className="btn btn-small" disabled={busy} onClick={() => { setRegenTarget(r); setOvertime(String(n(r.overtime))); }}>Edit</button>}
          {s(r.status) !== "paid" && props.canAdd && <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => setDelTarget(r)}>Delete</button>}
        </span>
      ),
    },
  ];

  if (!props.seeSalary) {
    return <div className="card">{props.banners}<EmptyState text="Salary figures are hidden for your role." /></div>;
  }

  const missing = props.employees.filter((e) => s(e.status) !== "inactive" && !salaryOf(s(e.id)));

  return (
    <div className="card">
      {props.banners}
      {error && <div className="error">{error}</div>}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Salary — {monthLabel(props.month)}</h2>
        <div className="spacer">
          <form method="get" style={{ display: "flex", gap: 8, alignItems: "end" }}>
            <input type="hidden" name="tab" value="salary" />
            <FormField label="Month"><input type="month" name="month" defaultValue={props.month} /></FormField>
            <button type="submit" className="btn btn-small btn-primary">Show</button>
          </form>
          <PrintButton label="Print Salary Sheet" />
        </div>
      </div>

      {missing.length > 0 && (
        <>
          <h3>Not generated yet</h3>
          <div className="table-scroll" style={{ marginBottom: 14 }}>
            <table className="data-table">
              <thead><tr><th>Employee</th><th className="num">Basic</th><th></th></tr></thead>
              <tbody>
                {missing.map((e) => (
                  <tr key={s(e.id)}>
                    <td>{s(e.name)}</td>
                    <td className="num">{fmtMoney(e.basic as number)}</td>
                    <td>{props.canAdd && <button type="button" className="btn btn-small btn-primary" onClick={() => { setGenTarget(e); setOvertime("0"); }}>Generate</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h3>Generated Salaries</h3>
      <DataTable rows={props.salaries} columns={cols} exportName={`salaries-${props.month}`} canExport={props.canExport} emptyText="No salaries generated for this month." />

      <Modal open={Boolean(genTarget)} onClose={() => setGenTarget(null)} title={`Generate Salary — ${s(genTarget?.name)}`}>
        {error && <div className="error">{error}</div>}
        <p className="note">Net = basic + allowances + overtime − absent/late deductions − advance recovery. Attendance for {monthLabel(props.month)} is used automatically.</p>
        <FormField label="Overtime (Rs)"><input type="number" min="0" step="0.01" value={overtime} onChange={(e) => setOvertime(e.target.value)} /></FormField>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setGenTarget(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => genTarget && generate(genTarget)}>{busy ? "Generating…" : "Generate Salary"}</button>
        </div>
      </Modal>

      <Modal open={Boolean(regenTarget)} onClose={() => setRegenTarget(null)} title={`Edit Salary — ${props.empName(regenTarget?.employee_id)}`}>
        {error && <div className="error">{error}</div>}
        <p className="note">Editing regenerates the salary for {monthLabel(props.month)} using the latest attendance, advances and the overtime below.</p>
        <FormField label="Overtime (Rs)"><input type="number" min="0" step="0.01" value={overtime} onChange={(e) => setOvertime(e.target.value)} /></FormField>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setRegenTarget(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={regenerate}>{busy ? "Saving…" : "Save Salary"}</button>
        </div>
      </Modal>

      <Modal open={Boolean(payTarget)} onClose={() => setPayTarget(null)} title={`Pay Salary — ${props.empName(payTarget?.employee_id)}`}>
        {error && <div className="error">{error}</div>}
        <p>Net payable: <b>Rs {fmtMoney(payTarget?.net as number)}</b></p>
        <div className="form-grid">
          <FormField label="Pay From" required>
            <select value={payMode} onChange={(e) => setPayMode(e.target.value as "cash" | "bank")}>
              <option value="cash">Cash</option>
              <option value="bank">Bank</option>
            </select>
          </FormField>
          {payMode === "bank" && <FormField label="Bank Account" required><BankAccountPicker banks={props.bankOptions} value={payBank} onChange={setPayBank} /></FormField>}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setPayTarget(null)}>Cancel</button>
          <button
            type="button" className="btn btn-primary" disabled={busy || (payMode === "bank" && !payBank)}
            onClick={async () => {
              if (!payTarget) return;
              setBusy(true); setError(null);
              const res = (await paySalaryAction(s(payTarget.id), payMode, payMode === "bank" ? payBank : undefined)) as unknown as ActionResult;
              setBusy(false);
              if (res.ok) { toast("Salary paid."); setPayTarget(null); router.refresh(); }
              else setError(errText(res, "Could not pay salary."));
            }}
          >
            {busy ? "Paying…" : "Pay Salary"}
          </button>
        </div>
      </Modal>
      <ConfirmDialog
        open={Boolean(delTarget)}
        title={`Delete Salary — ${props.empName(delTarget?.employee_id)}`}
        message={`Delete the unpaid salary for ${monthLabel(props.month)}? It can be generated again.`}
        confirmLabel="Delete"
        busy={busy}
        onCancel={() => setDelTarget(null)}
        onConfirm={async () => {
          if (!delTarget || busy) return;
          setBusy(true); setError(null);
          const res = (await deleteSalaryAction(s(delTarget.id))) as unknown as ActionResult;
          setBusy(false);
          if (res.ok) { toast("Salary deleted."); setDelTarget(null); router.refresh(); }
          else { setDelTarget(null); setError(errText(res, "Could not delete the salary.")); }
        }}
      />
      {props.employeeModal}
    </div>
  );
}

function AdvancesTab(props: {
  employees: Rec[];
  employeeDetail: { employee: Rec; advances: Rec[]; salaries: Rec[]; attendanceSummary: Rec } | null;
  employeeId: string;
  canAdd: boolean;
  canExport: boolean;
  seeSalary: boolean;
  banners: React.ReactNode;
  empName: (id: unknown) => string;
  bankOptions: BankOption[];
  employeeModal: React.ReactNode;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ date: todayISO(), amount: "", installment: "", mode: "cash", bank_account_id: "", remarks: "" });
  const [editTarget, setEditTarget] = useState<Rec | null>(null);
  const [delTarget, setDelTarget] = useState<Rec | null>(null);

  const openAdvance = (a?: Rec) => {
    setError(null);
    setEditTarget(a ?? null);
    setForm(a
      ? { date: s(a.date) || todayISO(), amount: s(a.amount), installment: s(a.installment), mode: "cash", bank_account_id: "", remarks: s(a.remarks) }
      : { date: todayISO(), amount: "", installment: "", mode: "cash", bank_account_id: "", remarks: "" });
    setOpen(true);
  };

  const advances = props.employeeDetail?.advances ?? [];
  const cols: Column<Rec>[] = [
    { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
    { key: "amount", label: "Amount", numeric: true, value: (r) => n(r.amount), render: (r) => fmtMoney(r.amount as number) },
    { key: "inst", label: "Monthly Installment", numeric: true, value: (r) => n(r.installment), render: (r) => fmtMoney(r.installment as number) },
    { key: "recovered", label: "Recovered", numeric: true, value: (r) => n(r.recovered), render: (r) => fmtMoney(r.recovered as number) },
    { key: "remaining", label: "Remaining", numeric: true, value: (r) => n(r.amount) - n(r.recovered), render: (r) => fmtMoney(n(r.amount) - n(r.recovered)) },
    { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
    { key: "remarks", label: "Remarks", value: (r) => s(r.remarks) },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => props.canAdd ? (
        <span className="row-actions">
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => openAdvance(r)}>Edit</button>
          <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => setDelTarget(r)}>Delete</button>
        </span>
      ) : null,
    },
  ];

  return (
    <div className="card">
      {props.banners}
      {error && <div className="error">{error}</div>}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Employee Advances / Loans</h2>
        <div className="spacer">
          {props.canAdd && props.employeeId && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => openAdvance()}>+ Give Advance</button>}
        </div>
      </div>
      <div className="filter-bar">
        <FormField label="Employee">
          <NavSelect value={props.employeeId} onNavigate={(v) => router.push(`/employees?tab=advances&employee=${v}`)}>
            <option value="">Select employee…</option>
            {props.employees.map((e) => <option key={s(e.id)} value={s(e.id)}>{s(e.name)}</option>)}
          </NavSelect>
        </FormField>
      </div>
      {props.employeeId ? (
        <DataTable rows={advances} columns={cols} exportName="employee-advances" canExport={props.canExport} emptyText="No advances for this employee." />
      ) : (
        <EmptyState text="Select an employee to see advances." />
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={`${editTarget ? "Edit" : "Give"} Advance — ${props.empName(props.employeeId)}`}>
        {error && <div className="error">{error}</div>}
        {editTarget && <p className="note">Editing reverses the original payment and re-posts it from the source below — pick the same Cash/Bank it was originally paid from. An advance already recovered in salary cannot be edited.</p>}
        <div className="form-grid">
          <FormField label="Date" required><input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></FormField>
          <FormField label="Amount (Rs)" required><input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></FormField>
          <FormField label="Monthly Installment (Rs)" hint="Recovered from salary each month"><input type="number" min="0" step="0.01" value={form.installment} onChange={(e) => setForm({ ...form, installment: e.target.value })} /></FormField>
          <FormField label="Paid From">
            <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
              <option value="cash">Cash</option>
              <option value="bank">Bank</option>
            </select>
          </FormField>
          {form.mode === "bank" && <FormField label="Bank Account" required><BankAccountPicker banks={props.bankOptions} value={form.bank_account_id} onChange={(v) => setForm({ ...form, bank_account_id: v })} /></FormField>}
        </div>
        <FormField label="Remarks"><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></FormField>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button
            type="button" className="btn btn-primary" disabled={busy || !(Number(form.amount) > 0) || (form.mode === "bank" && !form.bank_account_id)}
            onClick={async () => {
              if (busy) return;
              setBusy(true); setError(null);
              const res = (editTarget
                ? await editAdvanceAction(s(editTarget.id), {
                    employee_id: props.employeeId,
                    date: form.date,
                    amount: Number(form.amount),
                    installment: Number(form.installment) || 0,
                    mode: form.mode as "cash" | "bank",
                    bank_account_id: form.mode === "bank" ? form.bank_account_id : null,
                    remarks: form.remarks || undefined,
                  })
                : await addAdvanceAction({
                    employee_id: props.employeeId,
                    date: form.date,
                    amount: Number(form.amount),
                    installment: Number(form.installment) || 0,
                    mode: form.mode as "cash" | "bank",
                    bank_account_id: form.mode === "bank" ? form.bank_account_id : null,
                    remarks: form.remarks || undefined,
                  })) as unknown as ActionResult;
              setBusy(false);
              if (res.ok) { toast(editTarget ? "Advance updated." : "Advance given."); setOpen(false); setEditTarget(null); router.refresh(); }
              else setError(errText(res, editTarget ? "Could not edit the advance." : "Could not give the advance."));
            }}
          >
            {busy ? "Saving…" : editTarget ? "Save Advance" : "Give Advance"}
          </button>
        </div>
      </Modal>
      <ConfirmDialog
        open={Boolean(delTarget)}
        title="Delete Advance"
        message={`Delete the advance of Rs ${fmtMoney(delTarget?.amount as number)} dated ${fmtDate(s(delTarget?.date))}? Its cash/bank payment and any salary recoveries will be reversed.`}
        confirmLabel="Delete"
        busy={busy}
        onCancel={() => setDelTarget(null)}
        onConfirm={async () => {
          if (!delTarget || busy) return;
          setBusy(true); setError(null);
          const res = (await deleteAdvanceAction(s(delTarget.id))) as unknown as ActionResult;
          setBusy(false);
          if (res.ok) { toast("Advance deleted."); setDelTarget(null); router.refresh(); }
          else { setDelTarget(null); setError(errText(res, "Could not delete the advance.")); }
        }}
      />
      {props.employeeModal}
    </div>
  );
}
