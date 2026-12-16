"use client";

import Link from "next/link";
import { Plus, UsersRound } from "lucide-react";
import { NewTeamModal } from "@/features/dsm/manager/components/new-team-modal";
import type { TeamWithMembers, AllUser } from "@/features/dsm/manager/queries";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/constants/routes";
import type {
  TeamMemberRow,
  EmployeeTreeNode,
  DepartmentTreeGroup,
  ModuleAccessColumn,
} from "@/features/users/actions/user-actions";
import { TeamTable } from "./team-table";
import { EmployeeTree } from "./employee-tree";
import { DepartmentTree } from "./department-tree";
import { UserProfileCard } from "./user-profile-card";
import { useUrlState, usePageViewState } from "@/lib/navigation/use-url-state";

const WORKSPACE_TABS = ["my-team", "employee-tree", "department-tree"] as const;
type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

interface TeamWorkspaceProps {
  members: TeamMemberRow[];
  employeeTree: EmployeeTreeNode[];
  departmentTree: DepartmentTreeGroup[];
  moduleColumns: ModuleAccessColumn[];
  /** Managers only: DSM teams + users for the "Manage Teams" modal (same as All DSM's "+"). */
  teamManagement?: { teams: TeamWithMembers[]; allUsers: AllUser[] };
}

export function TeamWorkspace({
  members,
  employeeTree,
  departmentTree,
  moduleColumns,
  teamManagement,
}: TeamWorkspaceProps) {
  const [showTeamModal, setShowTeamModal] = usePageViewState("TeamWorkspace:showTeamModal", false);
  // Tab and the open profile card live in the URL so they're restored when returning here.
  const [tab, setTab] = useUrlState<WorkspaceTab>("tab", "my-team", { allowed: WORKSPACE_TABS, history: "push" });
  const [profileParam, setProfileParam] = useUrlState("member", "", { history: "push" });
  const setProfileUserId = (id: string | null) => setProfileParam(id ?? "");

  const profileUser = members.find((m) => m.id === profileParam) || null;

  return (
    <div className="h-full w-full overflow-y-auto p-6 pb-8">
      <Tabs value={tab} onValueChange={(value) => setTab(value as WorkspaceTab)}>
        <div className="flex items-center justify-between mb-4">
          <TabsList>
            <TabsTrigger value="my-team">My Team</TabsTrigger>
            <TabsTrigger value="employee-tree">Organization Tree</TabsTrigger>
            <TabsTrigger value="department-tree">Department Tree</TabsTrigger>
          </TabsList>

          <div className="flex items-center gap-2">
            {/* Create a DSM team or add / remove a team's members — the All DSM "+" modal. */}
            {teamManagement && (
              <Button variant="outline" className="gap-1.5" onClick={() => setShowTeamModal(true)}>
                <UsersRound size={16} />
                Manage Teams
              </Button>
            )}
            <Button asChild className="gap-1.5">
              <Link href={ROUTES.pulseAddMember}>
                <Plus size={16} />
                Add Member
              </Link>
            </Button>
          </div>
        </div>

        <TabsContent value="my-team" className="mt-0">
          <TeamTable members={members} moduleColumns={moduleColumns} onSelectUser={setProfileUserId} />
        </TabsContent>

        <TabsContent value="employee-tree" className="mt-0">
          <EmployeeTree nodes={employeeTree} onSelectUser={setProfileUserId} />
        </TabsContent>

        <TabsContent value="department-tree" className="mt-0">
          <DepartmentTree groups={departmentTree} onSelectUser={setProfileUserId} />
        </TabsContent>
      </Tabs>

      <UserProfileCard
        member={profileUser}
        onClose={() => setProfileUserId(null)}
      />

      {teamManagement && showTeamModal && (
        <NewTeamModal
          teams={teamManagement.teams}
          allUsers={teamManagement.allUsers}
          onClose={() => setShowTeamModal(false)}
        />
      )}
    </div>
  );
}
