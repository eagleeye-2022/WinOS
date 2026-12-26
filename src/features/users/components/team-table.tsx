"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { PULSE_TIER_BADGE } from "@/features/pulse-permissions/catalog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/shared/user-avatar";
import { UserName } from "@/components/shared/user-card";
import { ROUTES } from "@/constants/routes";
import { useUrlState } from "@/lib/navigation/use-url-state";

function getAvatarUrl(image?: string | null, _id?: string, _name?: string) {
  if (image && image.trim()) return image;
  return "/default-avatar.png";
}
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { TeamMemberRow, ModuleAccessColumn } from "@/features/users/actions/user-actions";
import {
  toggleUserLoginAction,
  deleteTeamMemberAction,
} from "@/features/users/actions/user-actions";

const ROLE_FILTERS = ["ALL", "ADMIN", "RM1", "RM2", "MEMBER"] as const;
type RoleFilter = (typeof ROLE_FILTERS)[number];

/** The list opens with active members only; "Show inactive members" switches to ALL. */
const STATUS_FILTERS = ["ACTIVE", "INACTIVE", "ALL"] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

interface TeamTableProps {
  members: TeamMemberRow[];
  moduleColumns: ModuleAccessColumn[];
  onSelectUser: (id: string) => void;
}

export function TeamTable({ members, moduleColumns, onSelectUser }: TeamTableProps) {
  const router = useRouter();
  const [roleFilter, setRoleFilter] = useUrlState<RoleFilter>("role", "ALL", { allowed: ROLE_FILTERS });
  const [statusFilter, setStatusFilter] = useUrlState<StatusFilter>("status", "ACTIVE", { allowed: STATUS_FILTERS });
  const [pendingToggleId, setPendingToggleId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TeamMemberRow | null>(null);
  const [isPending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    return members
      .filter((m) => {
        if (roleFilter !== "ALL" && m.tier !== roleFilter) return false;
        if (statusFilter === "ACTIVE" && !m.isActive) return false;
        if (statusFilter === "INACTIVE" && m.isActive) return false;
        return true;
      })
      .sort((a, b) => Number(b.isActive) - Number(a.isActive)); // inactive members last
  }, [members, roleFilter, statusFilter]);
  const inactiveCount = members.filter((m) => !m.isActive && (roleFilter === "ALL" || m.tier === roleFilter)).length;

  function handleToggle(member: TeamMemberRow, checked: boolean) {
    setPendingToggleId(member.id);
    startTransition(async () => {
      try {
        await toggleUserLoginAction(member.id, checked);
      } catch {
        toast.error(`Couldn't change ${member.name}'s login. Only an Admin can do this.`);
      }
      setPendingToggleId(null);
    });
  }

  function handleDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    startTransition(async () => {
      try {
        await deleteTeamMemberAction(target.id);
        setDeleteTarget(null);
      } catch {
        toast.error(`Couldn't remove ${target.name}. Please try again.`);
      }
    });
  }

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <Select value={roleFilter} onValueChange={(v) => setRoleFilter(v as RoleFilter)}>
            <SelectTrigger className="h-9 w-[160px]">
              <SelectValue placeholder="Role" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Role: All</SelectItem>
              <SelectItem value="ADMIN">Admin</SelectItem>
              <SelectItem value="RM1">RM1</SelectItem>
              <SelectItem value="RM2">RM2</SelectItem>
              <SelectItem value="MEMBER">Member</SelectItem>
            </SelectContent>
          </Select>

          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
            <SelectTrigger className="h-9 w-[160px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Status: All</SelectItem>
              <SelectItem value="ACTIVE">Active</SelectItem>
              <SelectItem value="INACTIVE">Inactive</SelectItem>
            </SelectContent>
          </Select>

          {(inactiveCount > 0 || statusFilter !== "ACTIVE") && (
            <Button
              type="button"
              variant="outline"
              className="h-9"
              onClick={() => setStatusFilter(statusFilter === "ACTIVE" ? "ALL" : "ACTIVE")}
            >
              {statusFilter === "ACTIVE" ? `Show inactive members (${inactiveCount})` : "Show active members only"}
            </Button>
          )}
        </div>

        <span className="text-xs text-muted-foreground font-medium">
          Showing {filtered.length} of {members.length} results
        </span>
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-center">Profile</TableHead>
              <TableHead className="text-center">Member</TableHead>
              <TableHead className="text-center">Role</TableHead>
              <TableHead className="text-center">Reports to</TableHead>
              <TableHead className="text-center">Department</TableHead>
              <TableHead className="text-center">Login (Enable/Disable)</TableHead>
              <TableHead className="text-center">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                  No team members found.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((member) => (
                <TableRow key={member.id} className={member.isActive ? undefined : "bg-muted/40 opacity-70"}>
                  <TableCell className="text-center">
                    <div className="mx-auto flex w-fit hover:opacity-80">
                      <UserAvatar
                        userId={member.id}
                        name={member.name}
                        email={member.email}
                        image={getAvatarUrl(member.image, member.id, member.name)}
                        title=""
                        className="h-11 w-11 border shadow-2xs bg-primary/10"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src="/default-avatar.png" alt="" className="h-full w-full object-cover" />
                      </UserAvatar>
                    </div>
                  </TableCell>
                  <TableCell className="text-center">
                    <button
                      type="button"
                      onClick={() => onSelectUser(member.id)}
                      className="mx-auto flex flex-col items-center text-center hover:opacity-80"
                    >
                      <UserName userId={member.id} name={member.name} email={member.email} className="font-medium text-foreground" />
                      <span className="text-xs text-muted-foreground">{member.email}</span>
                    </button>
                  </TableCell>
                  <TableCell className="text-center">
                    <Badge
                      className={`border-transparent ${PULSE_TIER_BADGE[member.tier].className}`}
                      variant="outline"
                      title={PULSE_TIER_BADGE[member.tier].hint}
                    >
                      {PULSE_TIER_BADGE[member.tier].label}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-center text-xs text-muted-foreground">
                    {member.rm1Name && <div>RM1: <span className="text-foreground">{member.rm1Name}</span></div>}
                    {member.rm2Name && <div>RM2: <span className="text-foreground">{member.rm2Name}</span></div>}
                    {!member.rm1Name && !member.rm2Name && "—"}
                  </TableCell>
                  <TableCell className="text-center text-muted-foreground">
                    {member.department || "—"}
                  </TableCell>
                  <TableCell className="text-center">
                    <Switch
                      className="mx-auto"
                      checked={member.isActive}
                      disabled={isPending && pendingToggleId === member.id}
                      onCheckedChange={(checked) => handleToggle(member, checked)}
                    />
                  </TableCell>
                  <TableCell className="text-center">
                    <div className="mx-auto flex w-fit items-center justify-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        onClick={() => router.push(ROUTES.pulseMemberProfile(member.id))}
                        title="Edit member"
                      >
                        <Pencil size={15} />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        onClick={() => setDeleteTarget(member)}
                        title="Remove member"
                      >
                        <Trash2 size={16} />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove team member?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will permanently remove {deleteTarget?.name} from the team. This action cannot be undone.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={isPending}>
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
