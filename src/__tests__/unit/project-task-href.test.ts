import { describe, expect, it } from "vitest";
import { projectTaskHref } from "@/lib/project-task-href";

describe("projectTaskHref", () => {
  it("opens Srijan tasks under /projects", () => {
    expect(projectTaskHref("EEDP-3", "EEDP-3-T5.1")).toBe("/projects/EEDP-3/tasks/EEDP-3-T5.1");
    expect(projectTaskHref("cmabc123", "EEDP-3-T5")).toBe("/projects/cmabc123/tasks/EEDP-3-T5");
  });

  it("opens WhyFi School tasks under Pulse when given the list's code", () => {
    expect(projectTaskHref("WL-3", "WIFI12")).toBe("/pulse/whyfi-learning/WL-3/tasks/WIFI12");
  });

  it("is null when the project or code is unknown", () => {
    expect(projectTaskHref(null, "T1")).toBeNull();
    expect(projectTaskHref("EEDP-3", "")).toBeNull();
  });
});
