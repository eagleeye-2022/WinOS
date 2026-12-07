import { describe, it, expect, vi, beforeEach } from "vitest";

// All Projects table: Industry + Client Location (Country / City).
// Save actions run with auth/db mocked; the location dropdown data uses the real dataset.

const mocks = vi.hoisted(() => {
  const fn = () => vi.fn();
  const db = {
    user: { findUnique: fn() },
    project: { findFirst: fn(), update: fn() },
    projectMember: { findFirst: fn() },
    projectActivity: { create: fn() },
    // Srijan permission matrix (no saved changes → defaults).
    permissionModule: { findMany: fn() },
  };
  return { db, auth: vi.fn() };
});

vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { updateProjectIndustryAction, updateProjectLocationAction } from "@/features/projects/actions/project-actions";
import { getCityOptionsAction, getCountryOptionsAction } from "@/features/projects/actions/location-actions";
import { GET as getFlag } from "@/app/api/flags/[code]/route";

const d = mocks.db;

const baseProject = {
  id: "p1",
  code: "EEDP-1",
  industry: null as string | null,
  clientCountry: "India" as string | null,
  clientCountryCode: "IN" as string | null,
  clientState: "Madhya Pradesh" as string | null,
  clientStateCode: "MP" as string | null,
  clientCity: "Indore" as string | null,
};

function loginAs(role: "MANAGER" | "TEAM_MEMBER", member = false) {
  mocks.auth.mockResolvedValue({ user: { id: "u1", name: "Mia", role } });
  d.user.findUnique.mockResolvedValue({ id: "u1", name: "Mia", email: "mia@x.io", role, profileRole: null, isActive: true });
  d.projectMember.findFirst.mockResolvedValue(member ? { id: "m1" } : null);
  // The permission check reads project membership through project.findFirst (members / roles).
  d.project.findFirst.mockResolvedValue({
    ...baseProject,
    ownerId: "someone-else",
    createdByUserId: null,
    projectCategory: null,
    members: member ? [{ id: "m1" }] : [],
    roleAssignments: [],
  });
}

/** The `data` written by the last project.update call. */
const lastWrite = () => d.project.update.mock.calls.at(-1)?.[0]?.data;

beforeEach(() => {
  vi.clearAllMocks();
  d.project.findFirst.mockResolvedValue({ ...baseProject, ownerId: "someone-else" });
  // update() echoes back the merged row (what the action returns as `patch`).
  d.project.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...baseProject, ...data }));
  d.projectActivity.create.mockResolvedValue({});
  d.permissionModule.findMany.mockResolvedValue([]);
});

describe("updateProjectIndustryAction", () => {
  it("saves a listed or typed-in industry (trimmed)", async () => {
    loginAs("MANAGER");
    expect((await updateProjectIndustryAction("EEDP-1", "  Skin Care ")).success).toBe(true);
    expect(lastWrite()).toEqual({ industry: "Skin Care" });
    await updateProjectIndustryAction("EEDP-1", "Pet Grooming");
    expect(lastWrite()).toEqual({ industry: "Pet Grooming" });
  });

  it("clears with an empty value", async () => {
    loginAs("MANAGER");
    await updateProjectIndustryAction("EEDP-1", "");
    expect(lastWrite()).toEqual({ industry: null });
  });

  it("saves several industries as a clean comma-separated list", async () => {
    loginAs("MANAGER");
    await updateProjectIndustryAction("EEDP-1", " Healthcare ,Skin Care,, healthcare ");
    expect(lastWrite()).toEqual({ industry: "Healthcare, Skin Care" });
  });

  it("refuses users who are neither managers nor project members", async () => {
    loginAs("TEAM_MEMBER", false);
    const res = await updateProjectIndustryAction("EEDP-1", "Healthcare");
    expect(res.success).toBe(false);
    expect(d.project.update).not.toHaveBeenCalled();
  });

  it("allows project members (same rule as links / notes)", async () => {
    loginAs("TEAM_MEMBER", true);
    expect((await updateProjectIndustryAction("EEDP-1", "Healthcare")).success).toBe(true);
  });
});

describe("updateProjectLocationAction", () => {
  it("changing the country clears the city (and the retired state)", async () => {
    loginAs("MANAGER");
    const res = await updateProjectLocationAction("EEDP-1", "country", { name: "United Kingdom", code: "GB" });
    expect(lastWrite()).toEqual({
      clientCountry: "United Kingdom",
      clientCountryCode: "GB",
      clientState: null,
      clientStateCode: null,
      clientCity: null,
    });
    expect(res.patch).toEqual({ clientCountry: "United Kingdom", clientCountryCode: "GB", clientCity: undefined });
  });

  it("re-picking the same country keeps the city", async () => {
    loginAs("MANAGER");
    await updateProjectLocationAction("EEDP-1", "country", { name: "India", code: "IN" });
    expect(lastWrite()).toEqual({ clientCountry: "India", clientCountryCode: "IN", clientState: null, clientStateCode: null });
  });

  it("saves any city of the project's country, whatever its state", async () => {
    loginAs("MANAGER");
    expect((await updateProjectLocationAction("EEDP-1", "city", { name: "Mumbai" })).success).toBe(true);
    expect(lastWrite()).toEqual({ clientCity: "Mumbai", clientState: null, clientStateCode: null });
  });

  it("refuses typed-in countries and cities not in the country's list", async () => {
    loginAs("MANAGER");
    expect((await updateProjectLocationAction("EEDP-1", "country", { name: "Atlantis", code: "" })).success).toBe(false);
    expect((await updateProjectLocationAction("EEDP-1", "city", { name: "New Town" })).success).toBe(false);
    expect((await updateProjectLocationAction("EEDP-1", "city", { name: "London" })).success).toBe(false);
    expect(d.project.update).not.toHaveBeenCalled();
  });

  it("refuses a city when the country wasn't picked from the list", async () => {
    loginAs("MANAGER");
    d.project.findFirst.mockResolvedValue({ ...baseProject, clientCountry: "Atlantis", clientCountryCode: null, ownerId: "x" });
    expect((await updateProjectLocationAction("EEDP-1", "city", { name: "Indore" })).success).toBe(false);
    expect(d.project.update).not.toHaveBeenCalled();
  });

  it("clearing the country clears everything below it", async () => {
    loginAs("MANAGER");
    await updateProjectLocationAction("EEDP-1", "country", { name: "" });
    expect(lastWrite()).toEqual({
      clientCountry: null,
      clientCountryCode: null,
      clientState: null,
      clientStateCode: null,
      clientCity: null,
    });
  });

  it("logs the change to the project's activity timeline", async () => {
    loginAs("MANAGER");
    await updateProjectLocationAction("EEDP-1", "city", { name: "Bhopal" });
    expect(d.projectActivity.create).toHaveBeenCalled();
    expect(JSON.stringify(d.projectActivity.create.mock.calls[0][0])).toContain("Client City");
  });

  it("refuses an invalid level and unauthorized users", async () => {
    loginAs("MANAGER");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((await updateProjectLocationAction("EEDP-1", "planet" as any, { name: "Mars" })).success).toBe(false);
    loginAs("TEAM_MEMBER", false);
    expect((await updateProjectLocationAction("EEDP-1", "city", { name: "Pune" })).success).toBe(false);
    expect(d.project.update).not.toHaveBeenCalled();
  });
});

describe("location dropdown data (real dataset)", () => {
  beforeEach(() => mocks.auth.mockResolvedValue({ user: { id: "u1" } }));

  it("lists every country with its ISO code, sorted by name", async () => {
    const countries = await getCountryOptionsAction();
    expect(countries.length).toBeGreaterThan(240);
    expect(countries).toContainEqual({ code: "IN", name: "India" });
    expect(countries).toContainEqual({ code: "GB", name: "United Kingdom" });
    const names = countries.map((c) => c.name);
    expect([...names].sort((a, b) => a.localeCompare(b))).toEqual(names);
  });

  it("lists every city of a country across its states, sorted and de-duplicated", async () => {
    const names = (await getCityOptionsAction("IN")).map((c) => c.name);
    expect(names).toContain("Indore");
    expect(names).toContain("Mumbai");
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort((a, b) => a.localeCompare(b))).toEqual(names);
  });

  it("returns nothing for unknown codes or when signed out", async () => {
    expect(await getCityOptionsAction("")).toEqual([]);
    expect(await getCityOptionsAction("ZZ")).toEqual([]);
    mocks.auth.mockResolvedValue(null);
    expect(await getCountryOptionsAction()).toEqual([]);
  });
});

describe("GET /api/flags/[code]", () => {
  const get = (code: string) => getFlag(new Request(`http://x/api/flags/${code}`), { params: Promise.resolve({ code }) });

  it("serves the SVG flag for an ISO code (any case, optional .svg)", async () => {
    for (const code of ["IN", "gb", "US.svg"]) {
      const res = await get(code);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toContain("image/svg+xml");
      expect(await res.text()).toMatch(/^<svg/);
    }
  });

  it("is cached long-term and locked down", async () => {
    const res = await get("IN");
    expect(res.headers.get("Cache-Control")).toContain("immutable");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("404s for unknown codes and junk input", async () => {
    for (const code of ["ZZ", "IND", "", "../etc", "constructor"]) {
      expect((await get(code)).status).toBe(404);
    }
  });
});
