-- Categories a group adds for itself. Null for the built-in ones, which stay
-- as they are.
-- AlterTable
ALTER TABLE "Category" ADD COLUMN "groupId" TEXT;

-- Also serves as the index to find the categories of a group. Null values are
-- distinct, so it says nothing about the built-in ones.
-- CreateIndex
CREATE UNIQUE INDEX "Category_groupId_name_key" ON "Category"("groupId", "name");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The built-in categories were inserted with explicit ids, which left the
-- sequence behind. Start at 1000, to leave room for more of them.
SELECT setval(pg_get_serial_sequence('"Category"', 'id'), GREATEST(999, (SELECT MAX("id") FROM "Category")), true);
