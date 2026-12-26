import { beforeEach, describe, expect, it, vi } from "vitest";

const { users, db, auth } = vi.hoisted(() => {
  const users: {
    id: string;
    role: string;
    profileRole: string;
    isActive: boolean;
    reportingToId: string | null;
    secondaryReportingToId: string | null;
  }[] = [];
  return {
    users,
    auth: vi.fn(),
    db: {
      user: {
        findMany: vi.fn(async () => users.filter((u) => u.isActive)),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => users.find((u) => u.id === where.id) ?? null),
        update: vi.fn(async () => ({})),
        delete: vi.fn(async () => ({})),
        count: vi.fn(async () => users.filter((u) => u.profileRole === "ADMIN").length),
      },
      permissionModule: { findMany: vi.fn(async () => []), upsert: vi.fn(async () => ({ id: "mod" })) },
      permissionAction: { upsert: vi.fn(async () => ({ id: "action" })) },
      userModuleAccess: {
        upsert: vi.fn(async () => ({})),
        findFirst: vi.fn(async (): Promise<{ id: string } | null> => null),
      },
      permissionRule: { upsert: vi.fn(async () => ({})) },
    },
  };
});
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { canManageUser } from "@/features/attendance/team-scope";
import { canActOnStep } from "@/features/leave/approval-flow";
import { updatePulsePermissionAction } from "@/features/pulse-permissions/actions";
import { pulseTierOf } from "@/features/pulse-permissions/catalog";
import { loadPulseViewer, pulseLevel, pulseTiersOf } from "@/features/pulse-permissions/server";
import { getLedgerUser } from "@/features/ledger/server/access";
import { canUseSetu } from "@/features/setu/server/guard";
import { roleDbFields, roleValueOf } from "@/features/users/profile-fields";
import { updateMemberProfileAction, updateProfileFieldAction } from "@/features/users/actions/profile-field-actions";
import { setUserModuleAccessAction } from "@/features/users/actions/permission-actions";
import {
  deleteTeamMemberAction,
  getTeamMembersAction,
  getUserDetailsAction,
  toggleUserLoginAction,
  updateTeamMemberAction,
} from "@/features/users/actions/user-actions";

const person = (id: string, over: Partial<(typeof users)[number]> = {}) => ({
  id,
  role: "TEAM_MEMBER",
  profileRole: "EMPLOYEE",
  isActive: true,
  reportingToId: null,
  secondaryReportingToId: null,
  ...over,
});

/** A row as the actions / queries load it. */
const plain = (id: string) => {
  const u = users.find((x) => x.id === id)!;
  return { id: u.id, role: u.role, profileRole: u.profileRole };
};

const tm = { id: "tm", department: null, reportingToId: "rm1", secondaryReportingToId: "rm2" };

beforeEach(() => {
  vi.clearAllMocks();
  users.splice(
    0,
    users.length,
    person("admin", { role: "MANAGER", profileRole: "ADMIN" }),
    person("rm1", { role: "MANAGER", reportingToId: "admin" }),
    person("rm2", { role: "MANAGER", profileRole: "SUPPORT", reportingToId: "admin" }),
    person("lead", { role: "MANAGER", profileRole: "SUPPORT", reportingToId: "admin" }),
    person("tm", { reportingToId: "rm1", secondaryReportingToId: "rm2" }),
    person("tm2", { reportingToId: "rm1", secondaryReportingToId: "lead" }),
    person("client", { profileRole: "CLIENT", reportingToId: "admin" })
  );
});

describe("pulseTierOf", () => {
  it("comes from the stored role", () => {
    expect(pulseTierOf({ role: "MANAGER", profileRole: "ADMIN" })).toBe("ADMIN");
    expect(pulseTierOf({ role: "MANAGER", profileRole: "SUPPORT" })).toBe("RM2");
    // Every manager from before RM2 existed.
    for (const profileRole of ["MANAGER", "EMPLOYEE", null]) expect(pulseTierOf({ role: "MANAGER", profileRole })).toBe("RM1");
    expect(pulseTierOf({ role: "TEAM_MEMBER" })).toBe("MEMBER");
    expect(pulseTierOf({ role: "TEAM_MEMBER", profileRole: "SUPPORT" })).toBe("MEMBER");
  });

  it.each(["TEAM_MEMBER", "MANAGER", "RM2", "ADMIN"])("saves and reads back the %s role", (value) => {
    expect(roleValueOf(roleDbFields(value))).toBe(value);
  });
});

describe("assigning roles", () => {
  it.each(["rm1", "rm2", "tm"])("refuses %s, on anyone or themselves", async (id) => {
    auth.mockResolvedValue({ user: { id } });
    for (const target of ["tm", id]) {
      expect((await updateProfileFieldAction(target, "role", "RM2")).ok).toBe(false);
      expect((await updateMemberProfileAction(target, { role: "ADMIN" })).ok).toBe(false);
    }
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("lets an admin set RM2", async () => {
    auth.mockResolvedValue({ user: { id: "admin" } });
    expect(await updateProfileFieldAction("tm", "role", "RM2")).toEqual({ ok: true, value: "RM2" });
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: "tm" }, data: { role: "MANAGER", profileRole: "SUPPORT" } });
  });
});

describe("plain user rows get the same level as loadPulseViewer", () => {
  it.each(["admin", "rm1", "rm2", "lead", "tm", "client"])("%s", async (id) => {
    const viewer = await loadPulseViewer(id);
    for (const key of ["leave.adjust", "leave.approve", "attendance.edit", "payroll.view"] as const) {
      expect(await pulseLevel(plain(id), key)).toBe(await pulseLevel(viewer, key));
    }
  });

  it("uses each role's own column", async () => {
    expect(await pulseLevel(plain("rm1"), "leave.adjust")).toBe("NONE");
    expect(await pulseLevel(plain("rm2"), "leave.adjust")).toBe("TEAM");
    expect(await pulseLevel(plain("lead"), "leave.adjust")).toBe("TEAM");
    expect(await pulseLevel(plain("tm"), "leave.approve")).toBe("NONE");
    expect(await pulseLevel(plain("admin"), "payroll.salary")).toBe("ALL");
  });
});

describe("approving the reporting manager step", () => {
  it("lets either RM1 or RM2 (or an admin) act, with no order", async () => {
    for (const id of ["rm1", "rm2", "admin"]) {
      expect(await canActOnStep(plain(id), "Reporting Manager", tm)).toBe(true);
    }
  });

  it("refuses the member and people outside their reporting line", async () => {
    expect(await canActOnStep(plain("tm"), "Reporting Manager", tm)).toBe(false);
    expect(await canActOnStep(plain("tm2"), "Reporting Manager", tm)).toBe(false);
    expect(await canActOnStep(plain("lead"), "Reporting Manager", tm)).toBe(false);
  });

  it("covers members they are the secondary manager of", async () => {
    expect(await canManageUser(plain("lead"), "tm2", "leave.approve")).toBe(true);
    expect(await canManageUser(plain("lead"), "tm2", "attendance.review")).toBe(true);
  });
});

describe("Users screen actions", () => {
  const signInAs = (id: string) => auth.mockResolvedValue({ user: { id } });

  it.each(["rm1", "rm2", "lead", "tm", "client"])("refuses %s to list, disable or remove users", async (id) => {
    signInAs(id);
    await expect(getTeamMembersAction()).rejects.toThrow();
    await expect(toggleUserLoginAction("tm2", false)).rejects.toThrow();
    await expect(deleteTeamMemberAction("tm2")).rejects.toThrow();
    await expect(setUserModuleAccessAction("tm2", "mod", false)).rejects.toThrow();
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.user.delete).not.toHaveBeenCalled();
    expect(db.userModuleAccess.upsert).not.toHaveBeenCalled();
  });

  it("allows an admin", async () => {
    signInAs("admin");
    await toggleUserLoginAction("tm2", false);
    await deleteTeamMemberAction("tm2");
    expect(db.user.update).toHaveBeenCalledOnce();
    expect(db.user.delete).toHaveBeenCalledOnce();
  });

  it("shows each person's tier", () => {
    const tiers = pulseTiersOf(users);
    expect(Object.fromEntries(tiers)).toEqual({
      admin: "ADMIN", rm1: "RM1", rm2: "RM2", lead: "RM2", tm: "MEMBER", tm2: "MEMBER", client: "MEMBER",
    });
  });

  const form = {
    id: "tm", firstName: "T", lastName: "M", email: "tm@x.io", role: "MANAGER" as const, employeeId: "1",
    designation: "Dev", department: "Tech", location: "Indore", reportingToId: "", dateOfBirth: "2000-01-01",
    gender: "Male", personalMobile: "123456", parentGuardianName: "P", parentGuardianRelationship: "Father",
    parentGuardianMobile: "123456", aadharNumber: "",
  };
  const savedData = () => (db.user.update.mock.calls as unknown as [{ data: Record<string, unknown> }][])[0][0].data;

  it("doesn't let a member change their own role, manager or bank details", async () => {
    signInAs("tm");
    await updateTeamMemberAction(form);
    expect(savedData()).toHaveProperty("gender", "Male");
    for (const field of ["role", "reportingToId", "email", "aadharNumber"]) expect(savedData()).not.toHaveProperty(field);
  });

  it("lets RM1 edit their member without wiping bank details they can't see", async () => {
    signInAs("rm1");
    await updateTeamMemberAction(form);
    expect(savedData()).toHaveProperty("title", "Dev");
    expect(savedData()).not.toHaveProperty("role");
    expect(savedData()).not.toHaveProperty("aadharNumber");
  });

  it("refuses editing someone outside their team", async () => {
    signInAs("lead");
    await expect(updateTeamMemberAction(form)).rejects.toThrow();
    expect(await getUserDetailsAction("tm")).toBeNull();
  });
});

describe("Setu and Ledger switches", () => {
  it("are on by default for managers, and never open to members", async () => {
    for (const [id, allowed] of [["rm1", true], ["rm2", true], ["admin", true], ["tm", false], ["client", false]] as const) {
      auth.mockResolvedValue({ user: { id } });
      expect(Boolean(await getLedgerUser())).toBe(allowed);
      expect(await canUseSetu(users.find((u) => u.id === id)!)).toBe(allowed);
    }
  });

  it("block a manager when switched off, but not an admin", async () => {
    db.userModuleAccess.findFirst.mockResolvedValue({ id: "off" });
    for (const [id, allowed] of [["rm1", false], ["rm2", false], ["admin", true]] as const) {
      auth.mockResolvedValue({ user: { id } });
      expect(Boolean(await getLedgerUser())).toBe(allowed);
      expect(await canUseSetu(users.find((u) => u.id === id)!)).toBe(allowed);
    }
    db.userModuleAccess.findFirst.mockResolvedValue(null);
  });

  it("create the module row the first time an admin changes one", async () => {
    auth.mockResolvedValue({ user: { id: "admin" } });
    await setUserModuleAccessAction("rm1", "SETU", false);
    expect(db.permissionModule.upsert).toHaveBeenCalledOnce();
    expect(db.userModuleAccess.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: { userId: "rm1", moduleId: "mod", enabled: false } })
    );
  });
});

describe("changing the matrix", () => {
  it.each(["rm1", "rm2", "lead", "tm", "client"])("refuses %s", async (id) => {
    auth.mockResolvedValue({ user: { id } });
    expect((await updatePulsePermissionAction("payroll.view", "RM1", "ALL")).success).toBe(false);
    expect(db.permissionRule.upsert).not.toHaveBeenCalled();
  });

  it("allows an admin", async () => {
    auth.mockResolvedValue({ user: { id: "admin" } });
    expect((await updatePulsePermissionAction("payroll.view", "RM2", "TEAM")).success).toBe(true);
    expect(db.permissionRule.upsert).toHaveBeenCalledOnce();
  });
});
