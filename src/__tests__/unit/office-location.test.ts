import { describe, expect, it } from "vitest";
import {
  addressMatchesOffice,
  DEFAULT_OFFICE_KEYWORDS,
  DEFAULT_OFFICE_PIN,
  DEFAULT_OFFICE_RADIUS_M,
  detectWorkMode,
  distanceMetres,
  normaliseAddress,
  OFFICE_CONFIG,
  withinOfficeRadius,
  type OfficeConfig,
} from "@/features/attendance/office-location";

const PIN = { latitude: 22.7, longitude: 75.9 };
const config: OfficeConfig = { ...PIN, radiusM: 200, keywords: DEFAULT_OFFICE_KEYWORDS };
/** ~1 m of latitude in degrees. */
const M = 1 / 111_195;

describe("distanceMetres", () => {
  it("is ~111 km per degree of latitude", () => {
    expect(distanceMetres(0, 0, 1, 0)).toBeCloseTo(111_195, -2);
  });
  it("is 0 for the same point", () => {
    expect(distanceMetres(22.7, 75.9, 22.7, 75.9)).toBe(0);
  });
});

describe("withinOfficeRadius", () => {
  it("counts a fix inside the radius", () => {
    expect(withinOfficeRadius({ latitude: PIN.latitude + 150 * M, longitude: PIN.longitude }, config)).toBe(true);
  });
  it("rejects a fix outside the radius", () => {
    expect(withinOfficeRadius({ latitude: PIN.latitude + 400 * M, longitude: PIN.longitude }, config)).toBe(false);
  });
  it("allows for accuracy, capped at 100 m", () => {
    const at280 = { latitude: PIN.latitude + 280 * M, longitude: PIN.longitude };
    expect(withinOfficeRadius({ ...at280, accuracy: 90 }, config)).toBe(true);
    const at400 = { latitude: PIN.latitude + 400 * M, longitude: PIN.longitude };
    expect(withinOfficeRadius({ ...at400, accuracy: 2000 }, config)).toBe(false);
  });
  it("is false with no office pin", () => {
    expect(withinOfficeRadius(PIN, { radiusM: 200, keywords: [] })).toBe(false);
  });
});

describe("addressMatchesOffice", () => {
  it.each([
    "Chawla Chambers, Brajeshwari Extension, Indore",
    "Brajeshwari Ext., Indore 452016, Madhya Pradesh",
    "Pipliyahana Square, Indore",
    "Piplihana, Indore",
    "Piplya Hana, Indore",
    "PIPLYAHANA, INDORE",
  ])("matches %s", (addr) => {
    expect(addressMatchesOffice(addr, DEFAULT_OFFICE_KEYWORDS)).toBe(true);
  });
  it.each(["Vijay Nagar, Indore, Madhya Pradesh", "Wagholi, Pune", "", null])("does not match %s", (addr) => {
    expect(addressMatchesOffice(addr, DEFAULT_OFFICE_KEYWORDS)).toBe(false);
  });
  it("normalises punctuation and case", () => {
    expect(normaliseAddress("  Brajeshwari  Ext., INDORE ")).toBe("brajeshwari ext indore");
  });
});

describe("detectWorkMode", () => {
  const far = { latitude: PIN.latitude + 0.05, longitude: PIN.longitude };
  it("is Office inside the radius, whatever the address", () => {
    expect(detectWorkMode(PIN, "Somewhere else", config)).toEqual({ workMode: "OFFICE", reason: "radius" });
  });
  it("falls back to the address when GPS lands off", () => {
    expect(detectWorkMode(far, "Pipliyahana Square, Indore", config)).toEqual({ workMode: "OFFICE", reason: "address" });
  });
  it("works with keywords only (no pin set)", () => {
    const kwOnly = { radiusM: 200, keywords: DEFAULT_OFFICE_KEYWORDS };
    expect(detectWorkMode(far, "Brajeshwari Extension", kwOnly).workMode).toBe("OFFICE");
  });
  it("is Remote otherwise", () => {
    expect(detectWorkMode(far, "Vijay Nagar, Indore", config)).toEqual({ workMode: "REMOTE", reason: "none" });
    expect(detectWorkMode(far, null, config).workMode).toBe("REMOTE");
  });
});

describe("OFFICE_CONFIG", () => {
  const c = OFFICE_CONFIG;
  it("is the Indore office with a 500 m radius", () => {
    expect(c.latitude).toBe(DEFAULT_OFFICE_PIN.latitude);
    expect(c.longitude).toBe(DEFAULT_OFFICE_PIN.longitude);
    expect(c.radiusM).toBe(500);
    expect(DEFAULT_OFFICE_RADIUS_M).toBe(500);
    expect(c.keywords).toEqual(DEFAULT_OFFICE_KEYWORDS);
  });
  it("counts 450 m away as Office and 700 m away as Remote", () => {
    const at = (m: number) => ({ latitude: DEFAULT_OFFICE_PIN.latitude + m * M, longitude: DEFAULT_OFFICE_PIN.longitude });
    expect(withinOfficeRadius(at(450), c)).toBe(true);
    expect(withinOfficeRadius(at(700), c)).toBe(false);
  });
  it("counts the real office fix and address as Office", () => {
    const fix = { latitude: 22.7051, longitude: 75.9066, accuracy: 40 };
    expect(detectWorkMode(fix, null, c)).toEqual({ workMode: "OFFICE", reason: "radius" });
    expect(
      addressMatchesOffice("31, Rajendra Dharkar Road, Brijeshwari Extension Colony, Sahara City Homes, Indore", c.keywords)
    ).toBe(true);
  });
});
