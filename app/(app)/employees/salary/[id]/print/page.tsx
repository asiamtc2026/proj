import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { PrintBar, PrintShell } from "@/components/Bits";
import { fmtDate, fmtMoney, monthLabel } from "@/components/format";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function SalarySlipPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.role.perms.see_salary) {
    return <div className="card"><p>Salary figures are hidden for your role.</p></div>;
  }
  const { id } = await params;
  const store = getStore();
  const sal = await store.getSalary(session, id).catch(() => null);
  if (!sal) notFound();
  const emp = sal.employee;
  const settings = await store.getSettings(session).catch(() => null);
  const companyName = settings?.company_name || "Younis Melamine";
  const earnings = sal.basic + sal.allowances + sal.overtime;

  return (
    <div className="print-standalone">
      <PrintBar />
      <PrintShell title={`Salary Slip — ${monthLabel(sal.month)}`} companyName={companyName}>
        <p style={{ fontSize: 13 }}>
          <b>Employee:</b> {emp?.name ?? sal.employee_id} ({emp?.code ?? ""})<br />
          <b>Designation:</b> {emp?.designation || "—"} · <b>Department:</b> {emp?.department || "—"}<br />
          <b>Status:</b> {sal.status}{sal.paid_date ? ` · Paid ${fmtDate(sal.paid_date)} (${sal.paid_mode ?? ""})` : ""}
        </p>
        <table className="print-table">
          <tbody>
            <tr><td>Basic Salary</td><td className="num">{fmtMoney(sal.basic)}</td></tr>
            <tr><td>Allowances</td><td className="num">{fmtMoney(sal.allowances)}</td></tr>
            <tr><td>Overtime</td><td className="num">{fmtMoney(sal.overtime)}</td></tr>
            <tr><td><b>Total Earnings</b></td><td className="num"><b>{fmtMoney(earnings)}</b></td></tr>
            <tr><td>Deductions (absent {sal.absent_days}d, late {sal.late_days}d)</td><td className="num">- {fmtMoney(sal.deductions)}</td></tr>
            <tr><td>Advance Recovery</td><td className="num">- {fmtMoney(sal.advance_recovery)}</td></tr>
            <tr><td><b>Net Payable</b></td><td className="num"><b>Rs {fmtMoney(sal.net)}</b></td></tr>
          </tbody>
        </table>
        <div className="sig-row">
          <div className="sig">Employee Signature</div>
          <div className="sig">For {companyName}</div>
        </div>
      </PrintShell>
    </div>
  );
}
