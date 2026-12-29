// Sandwich leave policy (Dec 2026) — applies to every leave type, whatever its own settings say.
//
// Leave next to off days (the person's weekend days and company holidays) that together make a run
// of 3 or more days in a row charges those off days as leave too:
//   Sat–Sun off, leave on Fri  → Fri + Sat + Sun = 3 days charged.
//   Sat–Sun off, leave on Mon  → Sat + Sun + Mon = 3 days charged.
//   Sun off, Mon holiday, leave on Sat (or Tue) → 3 days charged.
//   Only Sun off, leave on Sat → Sat + Sun = 2 days in a row, nothing extra.
// Full and half days both count (a half day on Fri = 0.5 + Sat + Sun = 2.5); quarter-day and hourly
// leave don't. The person's other live (pending / approved) leave joins the run, but off days are
// charged once — to the request that first claimed them.
//
// No extra column records which off days a request claimed: a request's range stays the dates the
// person picked, and `durationDays` holds working days + sandwiched days. `chargedOffKeys` works the
// claimed days back out from that total. Pure (dates are "YYYY-MM-DD" keys) so it can be unit-tested.

import { addDaysToKey } from "@/features/attendance/utils";
import type { LeaveDurationType } from "./leave-rules";

/** Days in a row (leave + off days) from which the off days are charged. */
export const SANDWICH_MIN_RUN = 3;
/** How far a run is followed either way — guards against a long stretch of off days. */
const MAX_WALK = 31;

export interface SandwichLeave {
  fromKey: string;
  toKey: string;
  durationType: LeaveDurationType | string;
  halfDayType?: "FIRST_HALF" | "SECOND_HALF" | string | null;
  /** What the request is charged (working days + sandwiched days). */
  durationDays: number;
}

const connectsBefore = (l: { durationType: string; halfDayType?: string | null }) =>
  !(l.durationType === "HALF_DAY" && l.halfDayType === "SECOND_HALF");

const connectsAfter = (l: { durationType: string; halfDayType?: string | null }) =>
  !(l.durationType === "HALF_DAY" && l.halfDayType === "FIRST_HALF");

const round = (n: number) => Math.round(n * 100) / 100;
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

/** Full and half days take part in the sandwich; quarter-day / hourly / early leave don't. */
export function joinsSandwich(durationType: string): boolean {
  return durationType === "FULL_DAY" || durationType === "HALF_DAY";
}

function keysBetween(fromKey: string, toKey: string): string[] {
  const keys: string[] = [];
  for (let k = fromKey; k <= toKey && keys.length < 400; k = addDaysToKey(k, 1)) keys.push(k);
  return keys;
}

/** The run of off days right before `key` (stops at 1 January, so a request stays in one leave year). */
function offBefore(key: string, isOff: (k: string) => boolean): string[] {
  const out: string[] = [];
  const year = key.slice(0, 4);
  for (let k = addDaysToKey(key, -1); out.length < MAX_WALK && k.slice(0, 4) === year && isOff(k); k = addDaysToKey(k, -1)) {
    out.unshift(k);
  }
  return out;
}

/** The run of off days right after `key` (stops at 31 December). */
function offAfter(key: string, isOff: (k: string) => boolean): string[] {
  const out: string[] = [];
  const year = key.slice(0, 4);
  for (let k = addDaysToKey(key, 1); out.length < MAX_WALK && k.slice(0, 4) === year && isOff(k); k = addDaysToKey(k, 1)) {
    out.push(k);
  }
  return out;
}

/** Working days in the range and what they cost on their own (half day = 0.5). */
export function baseCharge(l: Pick<SandwichLeave, "fromKey" | "toKey" | "durationType">, isOff: (k: string) => boolean) {
  const workingKeys = keysBetween(l.fromKey, l.toKey).filter((k) => !isOff(k));
  const days = l.durationType === "HALF_DAY" ? Math.min(1, workingKeys.length) * 0.5 : workingKeys.length;
  return { workingKeys, days };
}

/** Sandwiched days a stored request is charged for: its total minus its working days (never below 0). */
export function sandwichedDaysOf(l: SandwichLeave, isOff: (k: string) => boolean): number {
  if (!joinsSandwich(l.durationType)) return 0;
  return Math.max(0, round(l.durationDays - baseCharge(l, isOff).days));
}

/**
 * The off days a live request is already charged for, worked out from its total: the off days inside
 * its range, plus the off-day run before and/or after it, whichever adds up to what it was charged.
 * When that can't be told apart (same-size runs on both sides, one charged) both count as taken — so
 * nobody is charged twice for the same weekend.
 */
export function chargedOffKeys(l: SandwichLeave, isOff: (k: string) => boolean): string[] {
  if (!joinsSandwich(l.durationType)) return [];
  const { workingKeys, days } = baseCharge(l, isOff);
  if (workingKeys.length === 0) return [];
  const first = workingKeys[0];
  const last = workingKeys[workingKeys.length - 1];
  const inside = keysBetween(first, last).filter(isOff);
  const extra = round(l.durationDays - days - inside.length);
  if (extra < 0.01) return inside;

  const before = offBefore(first, isOff);
  const after = offAfter(last, isOff);
  if (near(extra, before.length + after.length)) return [...before, ...inside, ...after];
  const isBefore = before.length > 0 && near(extra, before.length);
  const isAfter = after.length > 0 && near(extra, after.length);
  if (isBefore && isAfter) return [...before, ...inside, ...after];
  if (isBefore) return [...before, ...inside];
  if (isAfter) return [...inside, ...after];
  return inside;
}

export interface SandwichCharge {
  /** Total charged: working days + sandwiched off days. */
  days: number;
  /** The off days charged as leave, in date order. */
  sandwichKeys: string[];
}

/**
 * What a full / half-day request costs under the sandwich policy, given the person's other live
 * leave (`others` must not include the request itself).
 */
export function applySandwich(args: {
  fromKey: string;
  toKey: string;
  durationType: LeaveDurationType | string;
  halfDayType?: "FIRST_HALF" | "SECOND_HALF" | string | null;
  /** The working days of the request and their cost (from countLeaveDays). */
  workingKeys: string[];
  baseDays: number;
  others: SandwichLeave[];
  /** The person's weekend days and company holidays. */
  isOff: (k: string) => boolean;
}): SandwichCharge {
  const { workingKeys, baseDays, isOff } = args;
  if (!joinsSandwich(args.durationType) || workingKeys.length === 0) return { days: baseDays, sandwichKeys: [] };

  // Days the person is away anyway: their other leave (its working days) — and whatever it already
  // claimed, which no one else is charged for.
  const awayOnLeave = new Set<string>();
  const taken = new Set<string>();
  for (const o of args.others) {
    if (!joinsSandwich(o.durationType)) continue;
    for (const k of baseCharge(o, isOff).workingKeys) awayOnLeave.add(k);
    for (const k of chargedOffKeys(o, isOff)) taken.add(k);
  }
  const isAway = (k: string) => isOff(k) || awayOnLeave.has(k);

  const canBefore = connectsBefore(args);
  const canAfter = connectsAfter(args);

  const first = workingKeys[0];
  const last = workingKeys[workingKeys.length - 1];
  let start = first;
  if (canBefore) {
    for (let k = addDaysToKey(first, -1), i = 0; i < MAX_WALK && isAway(k); i++, k = addDaysToKey(k, -1)) start = k;
  }
  let end = last;
  if (canAfter) {
    for (let k = addDaysToKey(last, 1), i = 0; i < MAX_WALK && isAway(k); i++, k = addDaysToKey(k, 1)) end = k;
  }
  if (keysBetween(start, end).length < SANDWICH_MIN_RUN) return { days: baseDays, sandwichKeys: [] };

  const sandwichKeys = [
    ...(canBefore ? offBefore(first, isOff).filter((k) => !taken.has(k)) : []),
    ...keysBetween(first, last).filter(isOff),
    ...(canAfter ? offAfter(last, isOff).filter((k) => !taken.has(k)) : []),
  ];
  return { days: round(baseDays + sandwichKeys.length), sandwichKeys };
}

// ── Absences ─────────────────────────────────────────────────────────────────

/** First day the rule applies to absences; earlier (already paid) months are never recalculated. */
export const ABSENCE_SANDWICH_FROM = "2026-12-01";

/**
 * The off days charged because of full-day absences (no check-in, no check-out, no leave): the same
 * run-of-3 rule as leave, each absence counting as one full day away. Off days already charged to a
 * leave request aren't charged again, and one between two absences is charged once.
 */
export function absenceSandwichKeys(args: {
  absentKeys: string[];
  /** The person's live (pending / approved) full and half-day leave around the absences. */
  leaves: SandwichLeave[];
  isOff: (k: string) => boolean;
}): string[] {
  const absences: SandwichLeave[] = args.absentKeys.map((k) => ({ fromKey: k, toKey: k, durationType: "FULL_DAY", durationDays: 1 }));
  const charged = new Set<string>();
  for (const a of absences) {
    const { sandwichKeys } = applySandwich({
      fromKey: a.fromKey,
      toKey: a.toKey,
      durationType: a.durationType,
      workingKeys: [a.fromKey],
      baseDays: 1,
      others: [...args.leaves, ...absences.filter((o) => o !== a)],
      isOff: args.isOff,
    });
    for (const k of sandwichKeys) charged.add(k);
  }
  return [...charged].sort();
}

/**
 * Every day of the sandwiches, for display: each unbroken stretch of absences and charged off days
 * (weekends, holidays) that has at least one charged day in it. Absences on their own aren't included.
 */
export function sandwichRunKeys(chargedKeys: string[], absentKeys: string[]): Set<string> {
  const charged = new Set(chargedKeys);
  const members = new Set([...chargedKeys, ...absentKeys]);
  const run = new Set<string>();
  for (const key of charged) {
    for (const step of [-1, 1]) {
      for (let k = key; members.has(k); k = addDaysToKey(k, step)) run.add(k);
    }
  }
  return run;
}

/** Whether only off days (or nothing) lie between two ranges — i.e. they can share a run. */
export function touchesThroughOffDays(
  a: { fromKey: string; toKey: string; durationType?: string; halfDayType?: string | null },
  b: { fromKey: string; toKey: string; durationType?: string; halfDayType?: string | null },
  isOff: (k: string) => boolean
): boolean {
  const [earlier, later] = a.fromKey <= b.fromKey ? [a, b] : [b, a];
  if (later.fromKey <= earlier.toKey) return true;
  if (earlier.durationType && !connectsAfter({ durationType: earlier.durationType, halfDayType: earlier.halfDayType })) {
    return false;
  }
  if (later.durationType && !connectsBefore({ durationType: later.durationType, halfDayType: later.halfDayType })) {
    return false;
  }
  const gap = keysBetween(addDaysToKey(earlier.toKey, 1), addDaysToKey(later.fromKey, -1));
  return gap.length <= MAX_WALK && gap.every(isOff);
}
