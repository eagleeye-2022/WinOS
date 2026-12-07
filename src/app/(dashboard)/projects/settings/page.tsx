import { Shield } from "lucide-react";
import { auth } from "@/lib/auth";
import { AdminSettingsView } from "@/features/projects/components/views/admin-settings-view";
import { srijanCan } from "@/features/projects/permissions/server";

export default async function SettingsPage() {
  const session = await auth();
  // Srijan "Settings & project templates" (managers by default).
  const allowed = session?.user?.id ? await srijanCan(session.user.id, "workspace.settings") : false;

  if (!allowed) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-2 bg-background p-8 text-center text-muted-foreground">
        <Shield size={32} className="text-primary" />
        <h3 className="text-lg font-bold text-foreground">No access</h3>
        <p className="max-w-sm text-xs">
          You don&apos;t have permission to view or edit workspace settings and project templates.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 w-full bg-background overflow-hidden">
      <AdminSettingsView />
    </div>
  );
}
