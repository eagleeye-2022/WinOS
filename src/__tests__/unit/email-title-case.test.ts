import { describe, expect, it } from "vitest";
import { renderRequestUpdateEmail } from "@/lib/email";

const render = (over: Partial<Parameters<typeof renderRequestUpdateEmail>[0]> = {}) =>
  renderRequestUpdateEmail(
    {
      to: "member@example.com",
      title: "Leave request to review",
      message: "Priya applied for leave on 26 Dec.",
      actorName: "Priya",
      actorLabel: "Requested by",
      url: "https://example.com/pulse/my/leaves/requests/abc",
      actions: "review",
      ...over,
    },
    "cid:logo"
  );

describe("request emails in title case", () => {
  it("cases the subject, body, labels and button", () => {
    const { subject, text, html } = render();
    expect(subject).toBe("WinOS: Leave Request to Review");
    expect(text).toContain("Hi There,");
    expect(text).toContain("Priya Applied for Leave on 26 Dec.");
    expect(text).toContain("Requested by: Priya");
    expect(html).toContain(">Pending Approval<");
    expect(html).toContain(">View Request<");
  });

  it("cases people's names", () => {
    const { text } = render({ recipientName: "asha rao", actorName: "priya shah" });
    expect(text).toContain("Hi Asha Rao,");
    expect(text).toContain("Requested by: Priya Shah");
  });

  it("leaves links as they are", () => {
    const { text, html } = render();
    expect(text).toContain("View Request: https://example.com/pulse/my/leaves/requests/abc");
    expect(html).toContain('href="https://example.com/pulse/my/leaves/requests/abc"');
  });

  it("doesn't capitalise after a curly apostrophe or an accented letter", () => {
    const { text } = render({ message: "Renée normalised it. Comment: “didn’t know, it's fine”" });
    expect(text).toContain("Renée Normalised It. Comment: “Didn’t Know, It's Fine”");
  });
});
