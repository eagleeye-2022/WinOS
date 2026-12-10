import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { ROUTES } from "@/constants/routes";
import { canAccessPulseAdmin, loadPulseViewer } from "@/features/pulse-permissions/server";
import {
  getPermissionMatrixAction,
  getUserModuleAccessAction,
} from "@/features/users/actions/permission-actions";
import { PermissionAccessWorkspace } from "@/features/users/components/permission-access-workspace";
import { getSrijanMatrixAction } from "@/features/projects/actions/srijan-permission-actions";
import { getPulseMatrixAction } from "@/features/pulse-permissions/actions";

export default async function PulseProfileAccessPage() {
  const session = await auth();
  if (!session?.user?.id) redirect(ROUTES.login);
  const viewer = await loadPulseViewer(session.user.id);
  if (!(await canAccessPulseAdmin(viewer))) {
    redirect(ROUTES.pulseHome);
  }

  const [userModules, clientModules, systemModules, userModuleAccess, srijan, pulse] = await Promise.all([
    getPermissionMatrixAction("USER"),
    getPermissionMatrixAction("CLIENT"),
    getPermissionMatrixAction("SYSTEM"),
    getUserModuleAccessAction(),
    getSrijanMatrixAction(),
    getPulseMatrixAction(),
  ]);

  return (
    <PermissionAccessWorkspace
      userModules={userModules}
      clientModules={clientModules}
      systemModules={systemModules}
      userModuleAccess={userModuleAccess}
      srijanMatrix={srijan.success ? srijan.matrix : null}
      pulseMatrix={pulse.success ? pulse.matrix : null}
    />
  );
}
