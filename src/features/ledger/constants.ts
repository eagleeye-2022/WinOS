/**
 * Ledger — manager-only task boards with Srijan's look and behaviour on their own tables
 * (Ledger* models, see prisma/schema.prisma). Pure constants, safe for server and client code.
 */

export const LEDGER_BASE_PATH = "/ledger";

export const ledgerPath = (ledgerCode: string) => `${LEDGER_BASE_PATH}/${encodeURIComponent(ledgerCode)}`;
export const ledgerTaskPath = (ledgerCode: string, taskCode: string) =>
  `${ledgerPath(ledgerCode)}/tasks/${encodeURIComponent(taskCode)}`;

/** Ledger codes are "LG-1", "LG-2"…; their tasks "LG-1-T1", subtasks "LG-1-T1.1". */
export const LEDGER_CODE_PREFIX = "LG";

/** The task list (board column) every new ledger starts with. */
export const LEDGER_DEFAULT_PHASE = { code: "P1", name: "GENERAL" } as const;

export const LEDGER_STATUSES = ["ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED"] as const;
export type LedgerStatus = (typeof LEDGER_STATUSES)[number];

export const LEDGER_STATUS_LABELS: Record<LedgerStatus, string> = {
  ACTIVE: "Active",
  ON_HOLD: "On Hold",
  COMPLETED: "Completed",
  ARCHIVED: "Archived",
};

/**
 * Browser storage keys for the Ledger timer. Deliberately different from Srijan's
 * ("winos:pendingTimerLog", "winos:activeTimerInstanceId"), so a stopped Ledger timer is never
 * picked up by Srijan's recovery and saved into Srijan — and vice versa.
 */
export const LEDGER_PENDING_TIMER_KEY = "winos:ledger:pendingTimerLog";
export const LEDGER_TIMER_USER_KEY = "winos:ledger:currentUserId";
export const LEDGER_PENDING_TIMER_EVENT = "winos:ledger:pending-timer-log";
export const LEDGER_ACTIVE_INSTANCE_KEY = "winos:ledger:activeTimerInstanceId";
