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

export default async function PulseUsersPage() {
  const session = await auth();
  if (!session?.user?.id) redirect(ROUTES.login);
  const viewer = await loadPulseViewer(session.user.id);
  if (!(await canAccessPulseAdmin(viewer))) {
    redirect(ROUTES.pulseHome);
  }

  const [members, employeeTree, departmentTree, moduleColumns] = await Promise.all([
    getTeamMembersAction(),
    getEmployeeTreeAction(),
    getDepartmentTreeAction(),
    getModuleAccessColumnsAction(),
  ]);

  return (
    <TeamWorkspace
      members={members}
      employeeTree={employeeTree}
      departmentTree={departmentTree}
      moduleColumns={moduleColumns}
    />
  );
}
