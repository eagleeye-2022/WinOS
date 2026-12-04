-- Ledger: manager-only task boards, separate from Srijan (Project*) tables.
-- Additive only: creates 10 new Ledger* tables, their indexes and foreign keys. No existing table
-- or column is altered or dropped; existing data is untouched. Reuses the existing BillingType and
-- ApprovalStatus enums.

-- CreateTable
CREATE TABLE "Ledger" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "priority" TEXT DEFAULT 'None',
    "startDate" TEXT,
    "deadline" TEXT,
    "ownerId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerMember" (
    "id" TEXT NOT NULL,
    "ledgerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'Member',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerPhase" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isCompleted" BOOLEAN NOT NULL DEFAULT false,
    "order" INTEGER NOT NULL DEFAULT 0,
    "ledgerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerPhase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerTaskList" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "flag" TEXT NOT NULL DEFAULT 'external',
    "status" TEXT NOT NULL DEFAULT 'Active',
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "phaseCode" TEXT,
    "ledgerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerTaskList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerTask" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "phaseId" TEXT,
    "phaseCode" TEXT,
    "phaseName" TEXT,
    "taskListId" TEXT,
    "taskListName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "authorId" TEXT,
    "authorName" TEXT,
    "ownerId" TEXT,
    "owner" TEXT DEFAULT 'Unassigned',
    "workHours" TEXT DEFAULT '00:00',
    "startDate" TEXT DEFAULT '--',
    "dueDate" TEXT DEFAULT '--',
    "duration" TEXT DEFAULT '2 days/hrs',
    "completionPercentage" INTEGER NOT NULL DEFAULT 0,
    "priority" TEXT DEFAULT 'None',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "billingType" TEXT DEFAULT 'None',
    "description" TEXT,
    "lastActivityDate" TIMESTAMP(3),
    "hasAttachments" BOOLEAN NOT NULL DEFAULT false,
    "hasComments" BOOLEAN NOT NULL DEFAULT false,
    "ledgerId" TEXT NOT NULL,
    "parentTaskId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LedgerTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerTaskOwner" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assignedById" TEXT,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerTaskOwner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerTaskRemark" (
    "id" TEXT NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT NOT NULL,
    "authorInitials" TEXT NOT NULL,
    "authorAvatarColor" TEXT DEFAULT 'bg-blue-600 text-white',
    "content" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerTaskRemark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerTaskActivity" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT NOT NULL,
    "userInitials" TEXT NOT NULL,
    "actionText" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerTaskActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerTaskDocument" (
    "id" TEXT NOT NULL,
    "ledgerId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "uploadedById" TEXT,
    "fileName" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL DEFAULT 'application/octet-stream',
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerTaskDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerTimeLog" (
    "id" TEXT NOT NULL,
    "ledgerId" TEXT NOT NULL,
    "phaseId" TEXT,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "duration" INTEGER NOT NULL,
    "billingType" "BillingType" NOT NULL DEFAULT 'NON_BILLABLE',
    "approvalStatus" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LedgerTimeLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerActiveTimer" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ledgerId" TEXT NOT NULL,
    "phaseId" TEXT,
    "taskId" TEXT NOT NULL,
    "description" TEXT,
    "billingType" "BillingType" NOT NULL DEFAULT 'NON_BILLABLE',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LedgerActiveTimer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Ledger_code_key" ON "Ledger"("code");

-- CreateIndex
CREATE INDEX "Ledger_ownerId_idx" ON "Ledger"("ownerId");

-- CreateIndex
CREATE INDEX "Ledger_createdAt_idx" ON "Ledger"("createdAt");

-- CreateIndex
CREATE INDEX "LedgerMember_userId_idx" ON "LedgerMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerMember_ledgerId_userId_key" ON "LedgerMember"("ledgerId", "userId");

-- CreateIndex
CREATE INDEX "LedgerPhase_ledgerId_order_idx" ON "LedgerPhase"("ledgerId", "order");

-- CreateIndex
CREATE INDEX "LedgerTaskList_ledgerId_idx" ON "LedgerTaskList"("ledgerId");

-- CreateIndex
CREATE INDEX "LedgerTask_ledgerId_order_idx" ON "LedgerTask"("ledgerId", "order");

-- CreateIndex
CREATE INDEX "LedgerTask_parentTaskId_idx" ON "LedgerTask"("parentTaskId");

-- CreateIndex
CREATE INDEX "LedgerTask_ownerId_idx" ON "LedgerTask"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerTask_ledgerId_code_key" ON "LedgerTask"("ledgerId", "code");

-- CreateIndex
CREATE INDEX "LedgerTaskOwner_userId_idx" ON "LedgerTaskOwner"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerTaskOwner_taskId_userId_key" ON "LedgerTaskOwner"("taskId", "userId");

-- CreateIndex
CREATE INDEX "LedgerTaskRemark_taskId_idx" ON "LedgerTaskRemark"("taskId");

-- CreateIndex
CREATE INDEX "LedgerTaskActivity_taskId_idx" ON "LedgerTaskActivity"("taskId");

-- CreateIndex
CREATE INDEX "LedgerTaskDocument_taskId_idx" ON "LedgerTaskDocument"("taskId");

-- CreateIndex
CREATE INDEX "LedgerTimeLog_ledgerId_idx" ON "LedgerTimeLog"("ledgerId");

-- CreateIndex
CREATE INDEX "LedgerTimeLog_taskId_idx" ON "LedgerTimeLog"("taskId");

-- CreateIndex
CREATE INDEX "LedgerTimeLog_userId_idx" ON "LedgerTimeLog"("userId");

-- CreateIndex
CREATE INDEX "LedgerTimeLog_date_idx" ON "LedgerTimeLog"("date");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerActiveTimer_userId_key" ON "LedgerActiveTimer"("userId");

-- CreateIndex
CREATE INDEX "LedgerActiveTimer_ledgerId_idx" ON "LedgerActiveTimer"("ledgerId");

-- CreateIndex
CREATE INDEX "LedgerActiveTimer_taskId_idx" ON "LedgerActiveTimer"("taskId");

-- AddForeignKey
ALTER TABLE "Ledger" ADD CONSTRAINT "Ledger_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ledger" ADD CONSTRAINT "Ledger_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerMember" ADD CONSTRAINT "LedgerMember_ledgerId_fkey" FOREIGN KEY ("ledgerId") REFERENCES "Ledger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerMember" ADD CONSTRAINT "LedgerMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerPhase" ADD CONSTRAINT "LedgerPhase_ledgerId_fkey" FOREIGN KEY ("ledgerId") REFERENCES "Ledger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTaskList" ADD CONSTRAINT "LedgerTaskList_ledgerId_fkey" FOREIGN KEY ("ledgerId") REFERENCES "Ledger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTask" ADD CONSTRAINT "LedgerTask_ledgerId_fkey" FOREIGN KEY ("ledgerId") REFERENCES "Ledger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTask" ADD CONSTRAINT "LedgerTask_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "LedgerPhase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTask" ADD CONSTRAINT "LedgerTask_taskListId_fkey" FOREIGN KEY ("taskListId") REFERENCES "LedgerTaskList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTask" ADD CONSTRAINT "LedgerTask_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTask" ADD CONSTRAINT "LedgerTask_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTask" ADD CONSTRAINT "LedgerTask_parentTaskId_fkey" FOREIGN KEY ("parentTaskId") REFERENCES "LedgerTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTaskOwner" ADD CONSTRAINT "LedgerTaskOwner_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LedgerTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTaskOwner" ADD CONSTRAINT "LedgerTaskOwner_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTaskOwner" ADD CONSTRAINT "LedgerTaskOwner_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTaskRemark" ADD CONSTRAINT "LedgerTaskRemark_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LedgerTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTaskActivity" ADD CONSTRAINT "LedgerTaskActivity_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LedgerTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTaskDocument" ADD CONSTRAINT "LedgerTaskDocument_ledgerId_fkey" FOREIGN KEY ("ledgerId") REFERENCES "Ledger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTaskDocument" ADD CONSTRAINT "LedgerTaskDocument_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LedgerTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTaskDocument" ADD CONSTRAINT "LedgerTaskDocument_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTimeLog" ADD CONSTRAINT "LedgerTimeLog_ledgerId_fkey" FOREIGN KEY ("ledgerId") REFERENCES "Ledger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTimeLog" ADD CONSTRAINT "LedgerTimeLog_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "LedgerPhase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTimeLog" ADD CONSTRAINT "LedgerTimeLog_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LedgerTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTimeLog" ADD CONSTRAINT "LedgerTimeLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerActiveTimer" ADD CONSTRAINT "LedgerActiveTimer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerActiveTimer" ADD CONSTRAINT "LedgerActiveTimer_ledgerId_fkey" FOREIGN KEY ("ledgerId") REFERENCES "Ledger"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerActiveTimer" ADD CONSTRAINT "LedgerActiveTimer_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "LedgerPhase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerActiveTimer" ADD CONSTRAINT "LedgerActiveTimer_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LedgerTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

