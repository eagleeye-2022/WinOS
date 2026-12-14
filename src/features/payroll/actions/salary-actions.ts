"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadPulseViewer, pulseDenied } from "@/features/pulse-permissions/server";
import { dateFromKey } from "@/features/attendance/utils";
import { normalizeMonth, parseMonthlyGross } from "../payroll";
import { salaryEditor } from "../server/access";

export type SalaryActionResult = { ok: true } | { ok: false; error: string };

const MIGRATION_MISSING =
  "Salaries can't be saved yet: the EmployeeSalary table isn't in the database (migration 20261214000000_employee_salary).";

async function gate(userId: string): Promise<{ ok: true; viewerId: string } | { ok: false; error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Unauthorized" };
  // Re-read the viewer (never trust the JWT for roles); null when deleted / deactivated.
  const viewer = await loadPulseViewer(session.user.id);
  if (!viewer) return { ok: false, error: "Unauthorized" };
  const target = await db.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true } });
  if (!target?.isActive) return { ok: false, error: "That team member no longer exists." };
  const canEdit = await salaryEditor(viewer);
  if (!canEdit(userId)) {
    return { ok: false, error: userId === viewer.id ? "You can't set your own salary." : pulseDenied("payroll.salary") };
  }
  return { ok: true, viewerId: viewer.id };
}

function revalidatePayroll() {
  revalidatePath("/pulse/team/payroll", "layout");
  revalidatePath("/pulse/my/payroll");
}

function isMissingTable(err: unknown): boolean {
  return (err as { code?: string })?.code === "P2021";
}

/** Sets someone's monthly gross from a month onwards (replaces an entry for the same month). */
export async function setSalaryAction(input: {
  userId: string;
  monthlyGross: string | number;
  /** "YYYY-MM" */
  effectiveFrom: string;
  note?: string;
}): Promise<SalaryActionResult> {
  const monthlyGross = parseMonthlyGross(input.monthlyGross);
  if (monthlyGross === null) return { ok: false, error: "Enter the monthly gross in whole rupees (1 – 1,00,00,000)." };
  const month = normalizeMonth(input.effectiveFrom);
  if (!month) return { ok: false, error: "Pick the month it applies from." };
  const note = input.note?.trim().slice(0, 300) || null;

  const g = await gate(input.userId);
  if (!g.ok) return g;

  const effectiveFrom = dateFromKey(`${month}-01`)!;
  try {
    await db.employeeSalary.upsert({
      where: { userId_effectiveFrom: { userId: input.userId, effectiveFrom } },
      create: { userId: input.userId, effectiveFrom, monthlyGross, note, setById: g.viewerId },
      update: { monthlyGross, note, setById: g.viewerId },
    });
  } catch (err) {
    if (isMissingTable(err)) return { ok: false, error: MIGRATION_MISSING };
    console.error("[setSalaryAction]", err);
    return { ok: false, error: "Couldn't save the salary. Please try again." };
  }
  revalidatePayroll();
  return { ok: true };
}

/** Removes one entry of someone's salary history (e.g. a typo). */
export async function deleteSalaryAction(input: { userId: string; effectiveFrom: string }): Promise<SalaryActionResult> {
  const month = normalizeMonth(input.effectiveFrom);
  if (!month) return { ok: false, error: "Unknown salary entry." };

  const g = await gate(input.userId);
  if (!g.ok) return g;

  try {
    await db.employeeSalary.deleteMany({
      where: { userId: input.userId, effectiveFrom: dateFromKey(`${month}-01`)! },
    });
  } catch (err) {
    if (isMissingTable(err)) return { ok: false, error: MIGRATION_MISSING };
    console.error("[deleteSalaryAction]", err);
    return { ok: false, error: "Couldn't remove the salary entry. Please try again." };
  }
  revalidatePayroll();
  return { ok: true };
}
