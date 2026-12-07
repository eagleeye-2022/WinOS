import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { ROUTES } from "@/constants/routes";
import { srijanCan } from "@/features/projects/permissions/server";
import { ProjectsUsersClient } from "./projects-users-client";

export default async function ProjectsUsersPage() {
  const session = await auth();
  if (!session?.user?.id) redirect(ROUTES.login);
  // Srijan "Users page" (managers by default).
  if (!(await srijanCan(session.user.id, "workspace.users"))) {
    redirect(ROUTES.dashboard);
  }

  return <ProjectsUsersClient />;
}
