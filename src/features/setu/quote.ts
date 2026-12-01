// Pure helpers for the Line-Item Quote Builder inside Proposals & Docs.
// Stored inside CrmProposal.reason as an HTML comment so no DB migration is required.

export interface QuoteLineItem {
  id: string;
  name: string;
  qty: number;
  unitPrice: number;
}

export interface QuoteBreakdown {
  items: QuoteLineItem[];
  discountPercent: number;
  gstPercent: number;
}

export interface QuoteTotals {
  subtotal: number;
  discountAmount: number;
  taxableAmount: number;
  gstAmount: number;
  grandTotal: number;
}

export const GST_RATES = [0, 5, 12, 18, 28] as const;

const QUOTE_MARKER_RE = /\n?<!--setu-quote:([\s\S]*?)-->\s*$/;

export function computeQuoteTotals(quote: QuoteBreakdown): QuoteTotals {
  const subtotal = Math.round(
    quote.items.reduce((sum, it) => sum + Math.max(0, Number(it.qty) || 0) * Math.max(0, Number(it.unitPrice) || 0), 0)
  );
  const discPct = Math.min(100, Math.max(0, Number(quote.discountPercent) || 0));
  const gstPct = Math.min(100, Math.max(0, Number(quote.gstPercent) || 0));
  const discountAmount = Math.round((subtotal * discPct) / 100);
  const taxableAmount = Math.max(0, subtotal - discountAmount);
  const gstAmount = Math.round((taxableAmount * gstPct) / 100);
  const grandTotal = taxableAmount + gstAmount;
  return { subtotal, discountAmount, taxableAmount, gstAmount, grandTotal };
}

export function encodeProposalReason(notesHtml: string, quote?: QuoteBreakdown): string {
  const cleanNotes = (notesHtml ?? "").replace(QUOTE_MARKER_RE, "").trim();
  if (!quote || quote.items.length === 0) return cleanNotes;
  const payload: QuoteBreakdown = {
    items: quote.items.map((it) => ({
      id: it.id,
      name: it.name.trim(),
      qty: Math.max(1, Number(it.qty) || 1),
      unitPrice: Math.max(0, Math.round(Number(it.unitPrice) || 0)),
    })),
    discountPercent: Math.min(100, Math.max(0, Number(quote.discountPercent) || 0)),
    gstPercent: Math.min(100, Math.max(0, Number(quote.gstPercent) || 0)),
  };
  return `${cleanNotes}${cleanNotes ? "\n" : ""}<!--setu-quote:${JSON.stringify(payload)}-->`;
}

export function decodeProposalReason(reason: string): { notesHtml: string; quote?: QuoteBreakdown } {
  const raw = reason ?? "";
  const match = QUOTE_MARKER_RE.exec(raw);
  if (!match) return { notesHtml: raw };
  const notesHtml = raw.slice(0, match.index).trim();
  try {
    const parsed = JSON.parse(match[1]) as Partial<QuoteBreakdown>;
    if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
      return {
        notesHtml,
        quote: {
          items: parsed.items.map((it, idx) => ({
            id: typeof it.id === "string" && it.id ? it.id : `item-${idx}`,
            name: String(it.name ?? ""),
            qty: Math.max(1, Number(it.qty) || 1),
            unitPrice: Math.max(0, Number(it.unitPrice) || 0),
          })),
          discountPercent: Math.min(100, Math.max(0, Number(parsed.discountPercent) || 0)),
          gstPercent: Math.min(100, Math.max(0, Number(parsed.gstPercent) || 0)),
        },
      };
    }
  } catch {
    // Ignore malformed marker and fall back to plain notes.
  }
  return { notesHtml };
}
