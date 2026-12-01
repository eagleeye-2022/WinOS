import { WHYFI_PROJECT_LABEL } from "@/features/whyfi/constants";

/**
 * Project pill label (DSM project column): the short name, the part before the first ":"
 * ("MGM : MalavGram" → "MGM"); the full project name when it has no short name ("Kosmetics").
 */
export function projectPillName(name: string | null | undefined): string {
  const full = (name || "").trim();
  if (full === WHYFI_PROJECT_LABEL || full === "WFS") return WHYFI_PROJECT_LABEL;
  return shortProjectName(full);
}

/** Short project name for /projects: the part before the first ":" ("MGM : MalavGram" → "MGM");
 *  the full name when there's no ":" (or nothing before it). Show the full name on hover. */
export function shortProjectName(name: string | null | undefined): string {
  const full = (name || "").trim();
  const idx = full.indexOf(":");
  if (idx === -1) return full;
  const short = full.slice(0, idx).trim();
  return short || full;
}
