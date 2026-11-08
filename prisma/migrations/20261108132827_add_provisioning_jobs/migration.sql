-- CreateEnum
CREATE TYPE "public"."ProvisioningJobStatus" AS ENUM ('PENDING', 'LEASED', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "public"."provisioning_jobs" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "password" VARCHAR(128) NOT NULL,
    "profile" VARCHAR(64) NOT NULL,
    "status" "public"."ProvisioningJobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseUntil" TIMESTAMP(3),
    "result" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provisioning_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "provisioning_jobs_status_leaseUntil_idx" ON "public"."provisioning_jobs"("status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "provisioning_jobs_orderId_type_key" ON "public"."provisioning_jobs"("orderId", "type");

-- AddForeignKey
ALTER TABLE "public"."provisioning_jobs" ADD CONSTRAINT "provisioning_jobs_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "public"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

