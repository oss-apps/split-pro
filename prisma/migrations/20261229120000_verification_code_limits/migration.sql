-- AlterTable
ALTER TABLE "VerificationToken" ADD COLUMN     "failedAttempts" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "VerificationRequestLimit" (
    "identifier" TEXT NOT NULL,
    "windowStart" TIMESTAMPTZ(3) NOT NULL,
    "requestCount" INTEGER NOT NULL,
    "dayStart" TIMESTAMPTZ(3) NOT NULL,
    "dayCount" INTEGER NOT NULL,
    "lastRequestAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "VerificationRequestLimit_pkey" PRIMARY KEY ("identifier")
);
