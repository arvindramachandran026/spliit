-- Nearly every screen looks up the expenses of a group.
-- CreateIndex
CREATE INDEX "Expense_groupId_idx" ON "Expense"("groupId");
