"use client";

import React, { use } from "react";
import { SingleTaskWorkspaceView } from "@/features/ledger/components/views/single-task-workspace-view";

export default function LedgerTaskPage({
  params,
}: {
  params: Promise<{ ledgerId: string; taskId: string }>;
}) {
  const { ledgerId, taskId } = use(params);
  return <SingleTaskWorkspaceView projectId={decodeURIComponent(ledgerId)} taskId={decodeURIComponent(taskId)} />;
}
