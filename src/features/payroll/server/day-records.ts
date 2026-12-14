// The month's attendance records for the payroll day drawer. Server-only: called by the payroll pages.

import { getMyAttendanceData } from "@/features/attendance/queries/attendance-queries";
import type { AttendanceRecord } from "@/features/attendance/types";
import { monthIndexYear } from "../payroll";

/**
 * Records by date for `month` — the signed-in person's, or `forUserId`'s (getMyAttendanceData checks
 * "View attendance" for someone else). Null when the viewer may not open their attendance: the
 * payroll calendar then shows the days without the drawer.
 */
export async function monthAttendanceRecords(month: string, forUserId?: string): Promise<Record<string, AttendanceRecord> | null> {
  const { monthIndex, year } = monthIndexYear(month);
  try {
    const data = await getMyAttendanceData(monthIndex, year, forUserId);
    return Object.fromEntries(data.records.map((r) => [r.date, r]));
  } catch {
    return null;
  }
}
