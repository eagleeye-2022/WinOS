import type { WfhStatus } from "./wfh";

/** One Work From Home request as the Pulse tabs show it. */
export interface WfhRow {
  id: string;
  userId: string;
  employeeName: string;
  department: string;
  avatarText: string;
  fromKey: string;
  toKey: string;
  datesLabel: string;
  days: number;
  reason: string;
  status: WfhStatus;
  /** "05 Aug 2026 at 02:30 PM" (IST). */
  appliedOn: string;
  seenByName: string | null;
  seenOn: string | null;
  managerNote: string | null;
  /** The person can still cancel it (own, not cancelled, last day not over). */
  canCancel: boolean;
  /** The viewer may mark it seen (a team member's, still not seen). */
  canMarkSeen: boolean;
}

/** `ready: false` → the WfhRequest table isn't in this database yet (migration not applied). */
export interface WfhList {
  ready: boolean;
  rows: WfhRow[];
}
