import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import EmployeesClient from "./EmployeesClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "employees");
  const today = todayISO();
  const month = sp(params.month, today.slice(0, 7));
  const employeeId = sp(params.employee, "");
  const store = getStore();

  const [employees, salesmen, banks, sheetRes, salaries] = await Promise.all([
    store.listEmployees(session).catch(() => []),
    store.listSalesmen(session).catch(() => []),
    store.listBankAccounts(session).catch(() => []),
    tab === "attendance" ? store.getAttendanceSheet(session, month).catch(() => null) : Promise.resolve(null),
    tab === "salary" ? store.listSalaries(session, month).catch(() => []) : Promise.resolve([]),
  ]);

  // Build the monthly matrix rows the client renders: one row per employee
  // with a per-day status map plus P/A/L/H/Late counts.
  const sheet = (sheetRes?.employees ?? []).map((e) => {
    const days: Record<string, string> = {};
    const counts = { present: 0, absent: 0, leave: 0, half_day: 0, late: 0 };
    for (const a of sheetRes?.attendance ?? []) {
      if (a.employee_id !== e.id) continue;
      days[a.date] = a.status;
      if (a.status in counts) counts[a.status as keyof typeof counts] += 1;
    }
    return { employee_id: e.id, name: e.name, code: e.code, days, ...counts };
  });

  let employeeDetail: { employee: unknown; advances: unknown[]; salaries: unknown[]; attendanceSummary: unknown } | null = null;
  if (employeeId) {
    const d = await store.getEmployee(session, employeeId).catch(() => null);
    if (d) {
      employeeDetail = {
        employee: d.employee,
        advances: d.advances,
        salaries: d.salaries,
        attendanceSummary: d.attendance_summary,
      };
    }
  }

  const tabs = [
    { key: "employees", label: "Employees" },
    { key: "attendance", label: "Attendance" },
    { key: "salary", label: "Salary" },
    { key: "advances", label: "Advances" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Employees</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/employees" />
      <EmployeesClient
        tab={tab}
        employees={employees as never}
        salesmen={salesmen as never}
        banks={banks as never}
        sheet={sheet as never}
        salaries={salaries as never}
        employeeDetail={employeeDetail as never}
        employeeId={employeeId}
        month={month}
        canAdd={Boolean(session.role.perms.modules.employees?.includes("add"))}
        canEdit={Boolean(session.role.perms.modules.employees?.includes("edit"))}
        canExport={Boolean(session.role.perms.modules.employees?.includes("export"))}
        seeSalary={Boolean(session.role.perms.see_salary)}
      />
    </div>
  );
}
