/**
 * The priority a task gets when it joins today's list from the parking lot ("To Today"): the lowest
 * P-level no other task on the list holds. Today's levels run P1…Pn for n tasks, so with P1, P2, P3
 * taken the next is P4; a gap (P1, P3) is filled first (P2).
 */
export function nextFreePriority(taken: ReadonlyArray<string | null | undefined>): string {
  const used = new Set(taken.filter(Boolean).map((p) => p!.trim().toUpperCase()));
  let n = 1;
  while (used.has(`P${n}`)) n++;
  return `P${n}`;
}
