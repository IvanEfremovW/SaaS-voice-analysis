-- Who has taken a call to review (an admin), and the admins' own score of it (0-10). Both optional.

-- AlterTable
ALTER TABLE "call" ADD COLUMN     "review_score" INTEGER,
ADD COLUMN     "reviewer_id" TEXT;

-- CreateIndex
CREATE INDEX "call_reviewer_id_idx" ON "call"("reviewer_id");

-- AddForeignKey
ALTER TABLE "call" ADD CONSTRAINT "call_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

