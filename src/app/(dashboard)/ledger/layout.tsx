import { redirect } from "next/navigation";
import { ROUTES } from "@/constants/routes";
import { getLedgerUser } from "@/features/ledger/server/access";
import { PendingTimerLogRecovery } from "@/features/ledger/components/pending-timer-log-recovery";

/** Managers only, unless an admin switched Ledger off for them; everyone else sees /restricted. */
export default async function LedgerLayout({ children }: { children: React.ReactNode }) {
  const user = await getLedgerUser();
  if (!user) redirect(`${ROUTES.restricted}?module=LEDGER`);
  return (
    <>
      {/* Re-opens the "Timer stopped" modal if a stopped Ledger timer's log was never saved. */}
      <PendingTimerLogRecovery userId={user.id} />
      {children}
    </>
  );
}
