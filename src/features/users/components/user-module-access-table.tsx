"use client";

import { UserAvatar } from "@/components/shared/user-avatar";
import { UserName } from "@/components/shared/user-card";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { PULSE_TIER_BADGE } from "@/features/pulse-permissions/catalog";
import { usePageViewState } from "@/lib/navigation/use-url-state";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { UserModuleAccessView } from "@/features/users/actions/permission-actions";
import { setUserModuleAccessAction } from "@/features/users/actions/permission-actions";
import { managerModule } from "@/features/users/manager-modules";
import { moduleStyle } from "@/features/users/module-access-style";

const AVATAR_COLORS = [
  "bg-indigo-500",
  "bg-emerald-500",
  "bg-purple-500",
  "bg-amber-500",
  "bg-pink-500",
  "bg-sky-500",
  "bg-rose-500",
];

function initialsOf(name: string) {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "U"
  );
}

interface UserModuleAccessTableProps {
  data: UserModuleAccessView;
}

export function UserModuleAccessTable({ data }: UserModuleAccessTableProps) {
  const [access, setAccess] = useState(
    () => new Map(data.users.map((u) => [u.userId, { ...u.access }]))
  );
  const [, startTransition] = useTransition();
  // Active members only until the button is pressed (same as the Users page); inactive ones go last.
  const [showInactive, setShowInactive] = usePageViewState("module-access-show-inactive", false);
  const activeUsers = data.users.filter((u) => u.isActive);
  const inactiveUsers = data.users.filter((u) => !u.isActive);
  const visibleUsers = showInactive ? [...activeUsers, ...inactiveUsers] : activeUsers;

  function setCell(userId: string, moduleKey: string, checked: boolean) {
    setAccess((prev) => {
      const next = new Map(prev);
      next.set(userId, { ...next.get(userId), [moduleKey]: checked });
      return next;
    });
  }

  function toggle(userId: string, moduleId: string, moduleKey: string, checked: boolean) {
    setCell(userId, moduleKey, checked);
    startTransition(async () => {
      try {
        await setUserModuleAccessAction(userId, moduleId, checked);
      } catch {
        setCell(userId, moduleKey, !checked);
        toast.error("Couldn't save the change. Please try again.");
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* Modules legend */}
      {/* <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3">
        <span className="text-sm font-semibold text-foreground mr-1">Modules</span>
        {data.modules.map((mod) => {
          const style = moduleStyle(mod.key);
          const Icon = style.icon;
          return (
            <span
              key={mod.id}
              className="flex items-center gap-2 rounded-full bg-muted/60 pl-1.5 pr-3 py-1 text-sm font-medium text-foreground"
            >
              <span className={cn("flex h-6 w-6 items-center justify-center rounded-md text-white", style.bg)}>
                <Icon size={13} />
              </span>
              {mod.name}
            </span>
          );
        })}
      </div> */}

      {inactiveUsers.length > 0 && (
        <div className="flex justify-end">
          <Button type="button" variant="outline" className="h-9" onClick={() => setShowInactive(!showInactive)}>
            {showInactive ? "Show active members only" : `Show inactive members (${inactiveUsers.length})`}
          </Button>
        </div>
      )}

      {/* Access table */}
      {/* Dragging the "User" header's edge (TableColumnResizer) sets --colw-module-access-user here. */}
      <div data-col-scope className="rounded-xl border bg-card overflow-x-auto">
        <div
          className="grid items-center border-b bg-muted/40 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
          style={{ gridTemplateColumns: `var(--colw-module-access-user, 260px) repeat(${data.modules.length}, 1fr)` }}
        >
          <span data-resizable-col data-col-key="module-access-user" className="block">User</span>
          {data.modules.map((mod) => {
            // const style = moduleStyle(mod.key);
            // const Icon = style.icon;
            return (
              <span key={mod.id} className="flex items-center gap-2 justify-self-center normal-case text-foreground">
                {/* <span className={cn("flex h-5 w-5 items-center justify-center rounded text-white", style.bg)}>
                  <Icon size={11} />
                </span> */}
                {mod.name}
              </span>
            );
          })}
        </div>

        <div className="divide-y">
          {visibleUsers.map((u, idx) => (
            <div
              key={u.userId}
              className={cn(
                "grid items-center px-4 py-3",
                !u.isActive && "opacity-50"
              )}
              style={{ gridTemplateColumns: `var(--colw-module-access-user, 260px) repeat(${data.modules.length}, 1fr)` }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <UserAvatar
                  userId={u.userId}
                  name={u.name}
                  email={u.email}
                  image={u.image}
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white",
                    AVATAR_COLORS[idx % AVATAR_COLORS.length]
                  )}
                >
                  {initialsOf(u.name)[0]}
                </UserAvatar>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-medium text-foreground">
                      <UserName userId={u.userId} name={u.name} email={u.email} />
                    </p>
                    <span
                      title={PULSE_TIER_BADGE[u.tier].hint}
                      className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold", PULSE_TIER_BADGE[u.tier].className)}
                    >
                      {PULSE_TIER_BADGE[u.tier].label}
                    </span>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{u.email}</p>
                </div>
              </div>
              {data.modules.map((mod) => (
                <div key={mod.id} className="justify-self-center">
                  {managerModule(mod.key) && u.tier === "MEMBER" ? (
                    <span className="text-xs text-muted-foreground" title={`${mod.name} is for managers only`}>
                      Managers only
                    </span>
                  ) : managerModule(mod.key) && u.tier === "ADMIN" ? (
                    <span title={`Admins always have ${mod.name}`}>
                      <Switch checked disabled aria-label={`${mod.name} — ${u.name}`} />
                    </span>
                  ) : (
                    <Switch
                      aria-label={`${mod.name} — ${u.name}`}
                      checked={access.get(u.userId)?.[mod.key] ?? true}
                      onCheckedChange={(checked) => toggle(u.userId, mod.id, mod.key, checked)}
                    />
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
