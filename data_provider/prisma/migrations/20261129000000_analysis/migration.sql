-- A call's status is no longer a processing stage (tasks keep that), but whether an admin has reviewed it.
-- Every existing call starts as UNREVIEWED: the old stages can't be cast to the new values.
BEGIN;
CREATE TYPE "CallStatus_new" AS ENUM ('UNREVIEWED', 'REVIEWED');
ALTER TABLE "status" ALTER COLUMN "value" DROP DEFAULT;
ALTER TABLE "status" ALTER COLUMN "value" TYPE "CallStatus_new" USING ('UNREVIEWED'::"CallStatus_new");
ALTER TYPE "CallStatus" RENAME TO "CallStatus_old";
ALTER TYPE "CallStatus_new" RENAME TO "CallStatus";
DROP TYPE "CallStatus_old";
ALTER TABLE "status" ALTER COLUMN "value" SET DEFAULT 'UNREVIEWED';
COMMIT;

-- AlterTable
ALTER TABLE "status" DROP COLUMN "error",
ADD COLUMN     "reviewed_at" TIMESTAMP(3),
ADD COLUMN     "reviewer_id" TEXT;

-- CreateTable
CREATE TABLE "analysis" (
    "id" TEXT NOT NULL,
    "call_id" TEXT NOT NULL,
    "transcription_id" TEXT NOT NULL,
    "prompt_id" TEXT,
    "scores" JSONB NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL,
    "summary" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "analysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prompt" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prompt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prompt_category" (
    "id" TEXT NOT NULL,
    "prompt_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prompt_category_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "analysis_call_id_key" ON "analysis"("call_id");

-- CreateIndex
CREATE UNIQUE INDEX "analysis_transcription_id_key" ON "analysis"("transcription_id");

-- CreateIndex
CREATE UNIQUE INDEX "prompt_name_key" ON "prompt"("name");

-- CreateIndex
CREATE UNIQUE INDEX "prompt_category_prompt_id_name_key" ON "prompt_category"("prompt_id", "name");

-- AddForeignKey
ALTER TABLE "analysis" ADD CONSTRAINT "analysis_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "call"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis" ADD CONSTRAINT "analysis_transcription_id_fkey" FOREIGN KEY ("transcription_id") REFERENCES "transcription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis" ADD CONSTRAINT "analysis_prompt_id_fkey" FOREIGN KEY ("prompt_id") REFERENCES "prompt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prompt_category" ADD CONSTRAINT "prompt_category_prompt_id_fkey" FOREIGN KEY ("prompt_id") REFERENCES "prompt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status" ADD CONSTRAINT "status_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
