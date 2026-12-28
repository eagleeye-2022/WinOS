import { describe, expect, it } from "vitest";
import {
  SRIJAN_PERMISSIONS,
  cellsFromRules,
  decide,
  defaultMatrix,
  levelToStored,
  levelsFor,
  reach,
  sanitizeLevel,
  srijanTierOf,
  storedToLevel,
  type Column,
  type Level,
  type PermissionRow,
  type SrijanMatrix,
} from "@/features/projects/permissions/catalog";

const ROWS = SRIJAN_PERMISSIONS as readonly PermissionRow[];

function withCell(key: string, column: Column, level: Level): SrijanMatrix {
  const m = defaultMatrix();
  m[key] = { ...m[key], [column]: level };
  return m;
}

describe("Srijan permission catalog", () => {
  it("has unique keys and defaults every row offers", () => {
    const keys = ROWS.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of ROWS) {
      for (const column of ["MANAGER", "OWNER", "MEMBER"] as const) {
        const def = row.defaults[column];
        if (def !== undefined) expect(levelsFor(row, column)).toContain(def);
      }
    }
  });

  it("never offers All to the Project Owner column", () => {
    for (const row of ROWS) expect(levelsFor(row, "OWNER")).not.toContain("ALL");
  });

  it("round-trips every level through PermissionRule storage", () => {
    for (const level of ["NONE", "OWN", "PROJECT", "ALL"] as Level[]) {
      expect(storedToLevel(levelToStored(level))).toBe(level);
    }
  });

  it("falls back to the default for a stored level the row doesn't offer", () => {
    const row = ROWS.find((r) => r.key === "projects.create")!;
    expect(sanitizeLevel(row, "MEMBER", "PROJECT")).toBe("NONE");
    expect(sanitizeLevel(row, "OWNER", "ALL")).toBeUndefined();
  });
});

describe("decide — defaults match Srijan before the matrix", () => {
  const m = defaultMatrix();

  it("lets admins do anything, whatever the matrix says", () => {
    const locked = withCell("projects.delete", "MANAGER", "NONE");
    expect(decide(locked, "projects.delete", "ADMIN")).toBe(true);
  });

  it("only managers create and delete projects", () => {
    expect(decide(m, "projects.create", "MANAGER")).toBe(true);
    expect(decide(m, "projects.create", "MEMBER")).toBe(false);
    expect(decide(m, "projects.delete", "MEMBER", { inProject: true, ownsProject: true })).toBe(false);
  });

  it("project users edit any task in their project; outsiders only their own", () => {
    expect(decide(m, "tasks.edit", "MEMBER", { inProject: true })).toBe(true);
    expect(decide(m, "tasks.edit", "MEMBER", { inProject: false })).toBe(false);
    expect(decide(m, "tasks.edit", "MEMBER", { inProject: false, isOwn: true })).toBe(true);
  });

  it("project owners manage members of their project, members don't", () => {
    expect(decide(m, "projects.members", "MEMBER", { inProject: true, ownsProject: true })).toBe(true);
    expect(decide(m, "projects.members", "MEMBER", { inProject: true })).toBe(false);
  });

  it("clients can only be managed by managers and the project's owner", () => {
    expect(decide(m, "clients.manage", "MEMBER", { inProject: true })).toBe(false);
    expect(decide(m, "clients.manage", "MEMBER", { inProject: true, ownsProject: true })).toBe(true);
    expect(decide(m, "clients.manage", "MANAGER")).toBe(true);
  });

  it("members delete only their own documents and logs", () => {
    expect(decide(m, "docs.delete", "MEMBER", { inProject: true })).toBe(false);
    expect(decide(m, "docs.delete", "MEMBER", { isOwn: true })).toBe(true);
    expect(decide(m, "logs.edit", "MEMBER", { isOwn: false, inProject: true })).toBe(false);
  });
});

describe("decide — changed cells", () => {
  it("narrowing members to Own blocks other people's tasks in their project", () => {
    const m = withCell("tasks.edit", "MEMBER", "OWN");
    expect(decide(m, "tasks.edit", "MEMBER", { inProject: true })).toBe(false);
    expect(decide(m, "tasks.edit", "MEMBER", { inProject: true, isOwn: true })).toBe(true);
  });

  it("an owner cell only applies inside the project they own", () => {
    const m = withCell("projects.delete", "OWNER", "PROJECT");
    expect(decide(m, "projects.delete", "MEMBER", { ownsProject: true })).toBe(true);
    expect(decide(m, "projects.delete", "MEMBER", { inProject: true })).toBe(false);
  });

  it("the Manager column can restrict managers", () => {
    const m = withCell("logs.approve", "MANAGER", "NONE");
    expect(decide(m, "logs.approve", "MANAGER")).toBe(false);
  });
});

describe("Reporting Manager 1 / 2", () => {
  const row = ROWS.find((r) => r.key === "projects.delete")!;

  it("reads the tier from the role set on the profile", () => {
    expect(srijanTierOf({ role: "MANAGER", profileRole: "ADMIN" })).toBe("ADMIN");
    expect(srijanTierOf({ role: "MANAGER", profileRole: "MANAGER" })).toBe("MANAGER");
    expect(srijanTierOf({ role: "MANAGER", profileRole: null })).toBe("MANAGER");
    expect(srijanTierOf({ role: "MANAGER", profileRole: "SUPPORT" })).toBe("RM2");
    expect(srijanTierOf({ role: "TEAM_MEMBER", profileRole: "SUPPORT" })).toBe("MEMBER");
    expect(srijanTierOf({ role: "TEAM_MEMBER", profileRole: "EMPLOYEE" })).toBe("MEMBER");
  });

  it("gives RM2 the same defaults as RM1", () => {
    const m = defaultMatrix();
    for (const r of ROWS) expect(m[r.key].RM2).toBe(m[r.key].MANAGER);
  });

  it("an RM2 cell never saved follows the saved RM1 cell; a saved one is its own", () => {
    const rm1Off = { role: "MANAGER", ...levelToStored("NONE") };
    expect(cellsFromRules(row, [rm1Off])).toMatchObject({ MANAGER: "NONE", RM2: "NONE", MEMBER: "NONE" });
    expect(cellsFromRules(row, [rm1Off, { role: "SUPPORT", ...levelToStored("PROJECT") }])).toMatchObject({
      MANAGER: "NONE",
      RM2: "PROJECT",
    });
    expect(cellsFromRules(row, [])).toEqual({ ...row.defaults, RM2: "ALL" });
  });

  it("decides and reaches with the RM2 cell only", () => {
    const m = withCell("projects.delete", "RM2", "NONE");
    expect(decide(m, "projects.delete", "RM2")).toBe(false);
    expect(decide(m, "projects.delete", "MANAGER")).toBe(true);
    expect(reach(m, "projects.delete", "RM2")).toEqual({ level: "NONE", ownedProjects: false });
  });
});

describe("reach", () => {
  it("reports the widest level and whether owned projects add to it", () => {
    const m = defaultMatrix();
    expect(reach(m, "logs.view", "MANAGER")).toEqual({ level: "ALL", ownedProjects: false });
    expect(reach(m, "logs.view", "MEMBER")).toEqual({ level: "OWN", ownedProjects: true });
    expect(reach(m, "workspace.timers", "MEMBER")).toEqual({ level: "OWN", ownedProjects: false });
    expect(reach(m, "projects.view", "ADMIN")).toEqual({ level: "ALL", ownedProjects: false });
  });
});
