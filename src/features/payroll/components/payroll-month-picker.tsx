"use client";

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { PeriodNav } from "@/components/shared/period-nav";

/** Month picker for the payroll pages: the month lives in `?month=YYYY-MM` (server-rendered). */
export function PayrollMonthPicker({ month }: { month: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-2">
      <PeriodNav
        modes={["month"]}
        value={month}
        onChange={(next) => startTransition(() => router.push(`${pathname}?month=${next}`))}
      />
      {pending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
    </div>
  );
}
