// Pure iNotes card-share rules, shared by the server actions and the UI (no imports on purpose).

/**
 * Whether a card-share row (BoardNoteShare) gives its user edit rights: a card shared with someone
 * directly may be edited (and added to) by them. Direct shares are written with `canEdit: true`
 * (see DIRECT_CARD_SHARE in actions/_utils); a `canEdit: false` row is an old inherited copy of a
 * list/board share when the person is on that list or board — then the list/board share decides —
 * and otherwise an old direct share.
 */
export function cardShareGrantsEdit(
  share: { canEdit?: boolean | null } | null | undefined,
  seesViaListOrBoard: boolean
): boolean {
  if (!share) return false;
  return share.canEdit === true || !seesViaListOrBoard;
}
