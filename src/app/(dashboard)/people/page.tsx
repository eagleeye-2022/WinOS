import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { ROUTES } from "@/constants/routes";
import { loadPulseViewer, pulseReaches } from "@/features/pulse-permissions/server";
import PeopleWorkspace from "./people-workspace";

export default async function PeoplePage() {
  const session = await auth();
  if (!session?.user?.id) redirect(ROUTES.login);
  const viewer = await loadPulseViewer(session.user.id);
  if (!viewer) redirect(ROUTES.login);

  return (
    <PeopleWorkspace
      currentUser={{
        id: session.user.id,
        name: session.user.name ?? session.user.email ?? "Unknown User",
        email: session.user.email ?? "",
        // "RTD & ICA of someone else" at Team / All — the same rule the server applies to these documents.
        role: (await pulseReaches(viewer, "people.documents")) ? "MANAGER" : "TEAM_MEMBER",
      }}
    />
  );
}
