import React from "react";
import { ProjectWorkspaceProvider } from "@/features/ledger/context/project-workspace-context";

export default async function LedgerDetailLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ ledgerId: string }>;
}) {
  const { ledgerId } = await params;
  return (
    <div className="h-full w-full">
      <ProjectWorkspaceProvider projectId={decodeURIComponent(ledgerId)}>{children}</ProjectWorkspaceProvider>
    </div>
  );
}
