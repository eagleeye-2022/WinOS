import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { ROUTES } from "@/constants/routes";
import { canAccessPulseAdmin, loadPulseViewer } from "@/features/pulse-permissions/server";
import {
  getTeamMembersAction,
  getEmployeeTreeAction,
  getDepartmentTreeAction,
  getModuleAccessColumnsAction,
} from "@/features/users/actions/user-actions";
import { TeamWorkspace } from "@/features/users/components/team-workspace";
import { getAllTeams, getAllUsers } from "@/features/dsm/manager/queries";

export default async function PulseUsersPage() {
  const session = await auth();
  if (!session?.user?.id) redirect(ROUTES.login);
  const viewer = await loadPulseViewer(session.user.id);
  if (!(await canAccessPulseAdmin(viewer))) {
    redirect(ROUTES.pulseHome);
  }

  // DSM teams (the All DSM "+" modal) — managers only, as the team actions require it.
  const isManager = session.user.role === "MANAGER";
  const [members, employeeTree, departmentTree, moduleColumns, teams, allUsers] = await Promise.all([
    getTeamMembersAction(),
    getEmployeeTreeAction(),
    getDepartmentTreeAction(),
    getModuleAccessColumnsAction(),
    isManager ? getAllTeams() : Promise.resolve(null),
    isManager ? getAllUsers() : Promise.resolve(null),
  ]);

  return (
    <TeamWorkspace
      members={members}
      employeeTree={employeeTree}
      departmentTree={departmentTree}
      moduleColumns={moduleColumns}
      teamManagement={teams && allUsers ? { teams, allUsers } : undefined}
    />
  );
}
