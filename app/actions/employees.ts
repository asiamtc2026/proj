'use server';

import { getStore } from "@/lib/store";
import type { EmployeeInput } from "@/lib/domain/documents";
import type {
  ActionResult,
  Employee,
  EmployeeAdvance,
  Salary,
} from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function saveEmployeeAction(
  input: Omit<EmployeeInput, "salary_type" | "status"> & {
    salary_type?: string;
    status?: string;
  },
): Promise<ActionResult<{ employee: Employee }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const employee = await getStore().saveEmployee(user, {
      ...input,
      salary_type: input.salary_type === "daily" ? "daily" : "monthly",
      status: input.status === "inactive" ? "inactive" : "active",
    });
    revalidateAll();
    return { ok: true, employee };
  } catch (err) {
    return actionError(err);
  }
}

export async function markAttendanceAction(
  entries: {
    employee_id: string;
    date: string;
    status: string;
    remarks?: string;
  }[],
): Promise<ActionResult<{ count: number }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const allowed = ["present", "absent", "leave", "half_day", "late"] as const;
    const normalized = entries.map((e) => ({
      ...e,
      status: (allowed as readonly string[]).includes(e.status)
        ? (e.status as (typeof allowed)[number])
        : ("present" as const),
    }));
    const count = await getStore().markAttendance(user, normalized);
    revalidateAll();
    return { ok: true, count };
  } catch (err) {
    return actionError(err);
  }
}

export async function generateSalaryAction(
  employeeId: string,
  month: string,
  opts?: { overtime?: number; date?: string },
): Promise<ActionResult<{ salary: Salary }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const salary = await getStore().generateSalary(user, employeeId, month, opts);
    revalidateAll();
    return { ok: true, salary };
  } catch (err) {
    return actionError(err);
  }
}

export async function regenerateSalaryAction(
  salaryOrEmployeeId: string,
  monthOrOpts?: string | { overtime?: number },
  optsArg?: { overtime?: number },
): Promise<ActionResult<{ salary: Salary }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    let salaryId = salaryOrEmployeeId;
    let opts = typeof monthOrOpts === "object" ? monthOrOpts : optsArg;
    if (typeof monthOrOpts === "string") {
      // Called with (employeeId, month): resolve the salary row first.
      const salaries = await getStore().listSalaries(user, monthOrOpts);
      const found = salaries.find((s) => s.employee_id === salaryOrEmployeeId);
      if (!found) return { ok: false, error: "Salary not found for this employee and month." };
      salaryId = found.id;
      opts = optsArg;
    }
    const salary = await getStore().regenerateSalary(user, salaryId, opts);
    revalidateAll();
    return { ok: true, salary };
  } catch (err) {
    return actionError(err);
  }
}

export async function paySalaryAction(
  salaryId: string,
  mode: "cash" | "bank",
  bankAccountId?: string | null,
  date?: string,
): Promise<ActionResult<{ salary: Salary }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const salary = await getStore().paySalary(user, salaryId, mode, bankAccountId, date);
    revalidateAll();
    return { ok: true, salary };
  } catch (err) {
    return actionError(err);
  }
}

export async function addAdvanceAction(input: {
  employee_id: string;
  date: string;
  amount: number;
  installment?: number;
  mode?: string;
  bank_account_id?: string | null;
  remarks?: string;
}): Promise<ActionResult<{ advance: EmployeeAdvance }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const advance = await getStore().addAdvance(user, {
      ...input,
      mode: input.mode === "bank" ? "bank" : "cash",
    });
    revalidateAll();
    return { ok: true, advance };
  } catch (err) {
    return actionError(err);
  }
}
