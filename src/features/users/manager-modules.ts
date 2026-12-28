/**
 * Modules only managers can open, with a per-person switch on Profile Access → User Access. On unless
 * an admin turns it off; admins always have them, and members never do. Pure (client + server); the
 * check itself is in server/manager-module-access.ts.
 *
 * Their PermissionModule row (profileType "USER") is created the first time a switch is changed, not
 * seeded on page load like the other modules; until then the module's key stands in for its id.
 */
export const MANAGER_MODULES = [
  { key: "SETU", name: "Setu" },
  { key: "LEDGER", name: "Ledger" },
] as const;

export type ManagerModuleKey = (typeof MANAGER_MODULES)[number]["key"];

export function managerModule(key: string) {
  return MANAGER_MODULES.find((m) => m.key === key);
}
