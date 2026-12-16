"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadPulseViewer } from "@/features/pulse-permissions/server";
import { managedUserIds } from "../team-scope";

export type MemberSearchOption = {
  id: string;
  name: string;
  email: string;
  title: string | null;
  image: string | null;
};

/**
 * People the viewer can open a profile for (Pulse "people.view": Team → their team, All → everyone),
 * for the member search on a member's profile page. Active, non-client users; read-only.
 * `excludeSelf`: leave the signed-in person out (the search on their own profile).
 */
export async function getProfileSearchMembersAction(excludeSelf = false): Promise<MemberSearchOption[]> {
  const session = await auth();
  if (!session?.user?.id) return [];
  const viewer = await loadPulseViewer(session.user.id);
  if (!viewer) return [];
  const ids = await managedUserIds(viewer, "people.view");
  if (ids && ids.size === 0) return [];

  const users = await db.user.findMany({
    where: {
      isActive: true,
      NOT: { profileRole: "CLIENT" },
      ...(ids ? { id: { in: [...ids] } } : {}),
      ...(excludeSelf ? { AND: [{ id: { not: session.user.id } }] } : {}),
    },
    select: { id: true, name: true, email: true, title: true, image: true },
    orderBy: { name: "asc" },
  });
  return users.map((u) => ({ id: u.id, name: u.name || u.email, email: u.email, title: u.title, image: u.image }));
}
