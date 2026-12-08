"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PermissionModuleView, UserModuleAccessView } from "@/features/users/actions/permission-actions";
import { PermissionMatrix } from "./permission-matrix";
import { UserModuleAccessTable } from "./user-module-access-table";
import { SrijanPermissionMatrix } from "./srijan-permission-matrix";
import type { SrijanMatrix } from "@/features/projects/permissions/catalog";
import { PulsePermissionMatrix } from "./pulse-permission-matrix";
import type { PulseMatrix } from "@/features/pulse-permissions/catalog";

interface PermissionAccessWorkspaceProps {
  userModules: PermissionModuleView[];
  clientModules: PermissionModuleView[];
  systemModules: PermissionModuleView[];
  userModuleAccess: UserModuleAccessView;
  srijanMatrix: SrijanMatrix | null;
  pulseMatrix: PulseMatrix | null;
}

export function PermissionAccessWorkspace({
  userModules,
  clientModules,
  systemModules,
  userModuleAccess,
  srijanMatrix,
  pulseMatrix,
}: PermissionAccessWorkspaceProps) {
  return (
    <div className="h-full overflow-y-auto p-6" data-scroll-key="profile-access">
      <Tabs defaultValue="access">
        <TabsList className="mb-4">
          <TabsTrigger value="access">User Access</TabsTrigger>
          {srijanMatrix && <TabsTrigger value="srijan">Srijan Permissions</TabsTrigger>}
          {pulseMatrix && <TabsTrigger value="pulse">Pulse Permissions</TabsTrigger>}
          {/* <TabsTrigger value="user">User Profile</TabsTrigger> */}
          {/* <TabsTrigger value="client">Client Profile</TabsTrigger> */}
          {/* <TabsTrigger value="system">System Profile</TabsTrigger> */}
        </TabsList>

        <TabsContent value="access" className="mt-0">
          <UserModuleAccessTable data={userModuleAccess} />
        </TabsContent>
        {srijanMatrix && (
          <TabsContent value="srijan" className="mt-0">
            <SrijanPermissionMatrix initialMatrix={srijanMatrix} />
          </TabsContent>
        )}
        {pulseMatrix && (
          <TabsContent value="pulse" className="mt-0">
            <PulsePermissionMatrix initialMatrix={pulseMatrix} />
          </TabsContent>
        )}
        {/* <TabsContent value="user" className="mt-0">
          <PermissionMatrix profileType="USER" modules={userModules} />
        </TabsContent> */}
        {/* <TabsContent value="client" className="mt-0">
          <PermissionMatrix profileType="CLIENT" modules={clientModules} />
        </TabsContent> */}
        {/* <TabsContent value="system" className="mt-0">
          <PermissionMatrix profileType="SYSTEM" modules={systemModules} />
        </TabsContent> */}
      </Tabs>
    </div>
  );
}
