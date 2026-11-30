import { describe, expect, it } from "vitest";
import { projectPillName, shortProjectName } from "@/features/projects/utils/project-name";

describe("projectPillName (DSM project column)", () => {
  it("shows the part before the first colon", () => {
    expect(projectPillName("MGM : MalavGram")).toBe("MGM");
    expect(projectPillName("ALS : Ayurveda Labs")).toBe("ALS");
  });

  it("without a short name (no colon), shows the full project name", () => {
    expect(projectPillName("Kosmetics")).toBe("Kosmetics");
    expect(projectPillName("Pamas")).toBe("Pamas");
    expect(projectPillName("7Dots")).toBe("7Dots");
    expect(projectPillName("  NES HRMS ")).toBe("NES HRMS");
    expect(projectPillName("WhyFi School")).toBe("WhyFi School");
    expect(projectPillName("WFS")).toBe("WhyFi School");
  });

  it("with nothing before the colon, shows the full project name", () => {
    expect(projectPillName(": Untitled")).toBe(": Untitled");
    expect(projectPillName("")).toBe("");
    expect(projectPillName(null)).toBe("");
  });
});

describe("shortProjectName", () => {
  it("shows the part before the first colon", () => {
    expect(shortProjectName("MGM : MalavGram")).toBe("MGM");
    expect(shortProjectName("SBI: Scribs")).toBe("SBI");
    expect(shortProjectName("A: B: C")).toBe("A");
  });

  it("shows the full name when there is no colon", () => {
    expect(shortProjectName("NES HRMS")).toBe("NES HRMS");
    expect(shortProjectName("  WinOS ")).toBe("WinOS");
  });

  it("falls back to the full name when nothing is before the colon", () => {
    expect(shortProjectName(": Untitled")).toBe(": Untitled");
    expect(shortProjectName("")).toBe("");
    expect(shortProjectName(null)).toBe("");
  });
});
