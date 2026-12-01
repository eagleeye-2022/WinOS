import { describe, expect, it } from "vitest";
import { checkStageGate, decodeTaskBody, encodeTaskBody } from "@/features/setu/bni";
import { daysSince, openDealTasks, staleDeals } from "@/features/setu/insights";
import { computeQuoteTotals, decodeProposalReason, encodeProposalReason } from "@/features/setu/quote";
import type { Deal, DealNote } from "@/features/setu/types";

const baseDeal = (over: Partial<Deal> = {}): Deal => ({
  id: "d1",
  leadCode: "LD-2026-0001",
  title: "Website",
  company: "Acme Corp",
  contactName: "Asha Rao",
  contactRole: "CEO",
  phone: "9876543210",
  email: "asha@acme.com",
  location: "Indore",
  source: "",
  stage: "LEAD",
  ownerId: "u1",
  ownerName: "Mohit",
  remark: "",
  updatedAt: "2026-11-20T10:00:00Z",
  ...over,
});

describe("checkStageGate", () => {
  it("blocks ESTIMATE_SENT when neither value nor active proposal exists", () => {
    const res = checkStageGate(baseDeal(), "ESTIMATE_SENT", []);
    expect(res.ok).toBe(false);
    expect(res.needValue).toBe(true);
    expect(res.tab).toBe("proposals");
  });

  it("allows ESTIMATE_SENT when an active proposal exists", () => {
    const res = checkStageGate(baseDeal(), "ESTIMATE_SENT", [{ dealId: "d1", status: "ACTIVE" }]);
    expect(res.ok).toBe(true);
  });

  it("blocks NEGOTIATION and AGREEMENT without deal value", () => {
    expect(checkStageGate(baseDeal(), "NEGOTIATION").ok).toBe(false);
    expect(checkStageGate(baseDeal({ value: 50000 }), "AGREEMENT").ok).toBe(true);
  });

  it("blocks LOST without loss details or remark", () => {
    const res = checkStageGate(baseDeal(), "LOST");
    expect(res.ok).toBe(false);
    expect(res.needRemark).toBe(true);
    expect(checkStageGate(baseDeal({ remark: "Pricing Too High" }), "LOST").ok).toBe(true);
  });
});

describe("task body & alerts", () => {
  it("round-trips task text with optional due date", () => {
    const encoded = encodeTaskBody("Call CFO", "2026-12-05");
    expect(encoded).toBe("[due:2026-12-05] Call CFO");
    expect(decodeTaskBody(encoded)).toEqual({ text: "Call CFO", dueDate: "2026-12-05" });
    expect(decodeTaskBody("Plain task")).toEqual({ text: "Plain task" });
  });

  it("identifies stale open prospects and open overdue tasks", () => {
    const d1 = baseDeal({ id: "d1", updatedAt: "2026-11-20T10:00:00Z" });
    const d2 = baseDeal({ id: "d2", updatedAt: "2026-11-30T10:00:00Z" });
    const dClosed = baseDeal({ id: "d3", stage: "CLOSED_WON", updatedAt: "2026-10-01T10:00:00Z" });

    expect(daysSince("2026-11-20T10:00:00Z", "2026-12-01")).toBe(11);
    const stale = staleDeals([d1, d2, dClosed], "2026-12-01", 7);
    expect(stale.map((s) => s.deal.id)).toEqual(["d1"]);

    const notes: DealNote[] = [
      { id: "n1", dealId: "d1", category: "NOTE", title: "bni:todo", body: "[due:2026-11-28] Follow up", pinned: false, authorId: "u1", authorName: "Mohit", createdAt: "2026-11-25T10:00:00Z" },
      { id: "n2", dealId: "d2", category: "NOTE", title: "bni:todo-done", body: "Done", pinned: false, authorId: "u1", authorName: "Mohit", createdAt: "2026-11-25T10:00:00Z" },
    ];
    const tasks = openDealTasks([d1, d2], notes, "2026-12-01");
    expect(tasks).toHaveLength(1);
    expect(tasks[0].overdue).toBe(true);
    expect(tasks[0].text).toBe("Follow up");
  });
});

describe("quote builder helpers", () => {
  it("computes subtotal, discount, GST and grand total", () => {
    const totals = computeQuoteTotals({
      items: [
        { id: "1", name: "Design", qty: 1, unitPrice: 50000 },
        { id: "2", name: "Dev", qty: 2, unitPrice: 25000 },
      ],
      discountPercent: 10,
      gstPercent: 18,
    });
    expect(totals).toEqual({
      subtotal: 100000,
      discountAmount: 10000,
      taxableAmount: 90000,
      gstAmount: 16200,
      grandTotal: 106200,
    });
  });

  it("encodes and decodes quote inside proposal reason without losing notes", () => {
    const quote = { items: [{ id: "1", name: "SEO", qty: 1, unitPrice: 20000 }], discountPercent: 0, gstPercent: 18 };
    const encoded = encodeProposalReason("<p>Includes 3 months support.</p>", quote);
    const decoded = decodeProposalReason(encoded);
    expect(decoded.notesHtml).toBe("<p>Includes 3 months support.</p>");
    expect(decoded.quote).toEqual(quote);
  });
});
