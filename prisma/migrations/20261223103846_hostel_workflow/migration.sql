-- CreateEnum
CREATE TYPE "GroupSettlementStatus" AS ENUM ('OPEN', 'SETTLING', 'CLOSED');

-- CreateEnum
CREATE TYPE "PendingSettlementStatus" AS ENUM ('PENDING_PAYEE', 'PENDING_TREASURER', 'CONFIRMED', 'REJECTED', 'CANCELED');

-- AlterTable
ALTER TABLE "Group" ADD COLUMN     "accentColor" TEXT NOT NULL DEFAULT '#38bdf8',
ADD COLUMN     "payToUserId" INTEGER,
ADD COLUMN     "settlementStatus" "GroupSettlementStatus" NOT NULL DEFAULT 'OPEN',
ADD COLUMN     "treasurerId" INTEGER;

-- Backfill existing groups so the group creator is the initial treasurer
UPDATE "Group" SET "treasurerId" = "userId" WHERE "treasurerId" IS NULL;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "accountNumber" TEXT,
ADD COLUMN     "accountTitle" TEXT,
ADD COLUMN     "bankName" TEXT;

-- CreateTable
CREATE TABLE "PendingSettlement" (
    "id" TEXT NOT NULL,
    "groupId" INTEGER NOT NULL,
    "payerId" INTEGER NOT NULL,
    "payeeId" INTEGER NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "status" "PendingSettlementStatus" NOT NULL DEFAULT 'PENDING_PAYEE',
    "proofFileKey" TEXT,
    "rejectionNote" TEXT,
    "payeeConfirmedAt" TIMESTAMP(3),
    "treasurerConfirmedAt" TIMESTAMP(3),
    "expenseId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PendingSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParticipantGroup" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ParticipantGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParticipantGroupMember" (
    "participantGroupId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,

    CONSTRAINT "ParticipantGroupMember_pkey" PRIMARY KEY ("participantGroupId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PendingSettlement_expenseId_key" ON "PendingSettlement"("expenseId");

-- CreateIndex
CREATE INDEX "PendingSettlement_groupId_status_idx" ON "PendingSettlement"("groupId", "status");

-- CreateIndex
CREATE INDEX "PendingSettlement_payerId_idx" ON "PendingSettlement"("payerId");

-- CreateIndex
CREATE INDEX "PendingSettlement_payeeId_idx" ON "PendingSettlement"("payeeId");

-- CreateIndex
CREATE INDEX "ParticipantGroup_createdById_idx" ON "ParticipantGroup"("createdById");

-- AddForeignKey
ALTER TABLE "Group" ADD CONSTRAINT "Group_treasurerId_fkey" FOREIGN KEY ("treasurerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Group" ADD CONSTRAINT "Group_payToUserId_fkey" FOREIGN KEY ("payToUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingSettlement" ADD CONSTRAINT "PendingSettlement_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingSettlement" ADD CONSTRAINT "PendingSettlement_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingSettlement" ADD CONSTRAINT "PendingSettlement_payeeId_fkey" FOREIGN KEY ("payeeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingSettlement" ADD CONSTRAINT "PendingSettlement_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParticipantGroup" ADD CONSTRAINT "ParticipantGroup_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParticipantGroupMember" ADD CONSTRAINT "ParticipantGroupMember_participantGroupId_fkey" FOREIGN KEY ("participantGroupId") REFERENCES "ParticipantGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParticipantGroupMember" ADD CONSTRAINT "ParticipantGroupMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
