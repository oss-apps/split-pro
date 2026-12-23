import { createDatabaseGroup, createDatabaseUser } from '~/tests/helpers/databaseFactories';
import { createDatabaseExpense, expect, expenseInput, test } from './fixtures';

test('moves settled groups and friends into a collapsed section when hidden', async ({
  page,
  scenario,
  db,
  uniqueName,
}) => {
  // The scenario group keeps an open debt; the second group has no balance at all.
  await createDatabaseExpense(
    db,
    expenseInput(scenario.member.id, scenario.owner.id, { groupId: scenario.group.id }),
  );
  const settledGroup = await createDatabaseGroup(db, scenario.owner.id, [scenario.member.id], {
    name: `Settled ${uniqueName}`,
  });
  // A friend whose past expenses cancel out: listed on Balances, but nothing is owed.
  const settledFriend = await createDatabaseUser(db, { name: 'E2E Settled Friend' });
  try {
    await createDatabaseExpense(db, expenseInput(scenario.owner.id, settledFriend.id));
    await createDatabaseExpense(db, expenseInput(settledFriend.id, scenario.owner.id));

    await page.goto('/en/groups');
    const openGroup = page.getByRole('link', { name: new RegExp(`^${scenario.group.name}`) });
    const closedGroup = page.getByRole('link', { name: new RegExp(`^${settledGroup.name}`) });
    await expect(openGroup).toBeVisible();
    await expect(closedGroup).toBeVisible();

    await page.getByRole('button', { name: 'Hide settled' }).click();
    await expect(openGroup).toBeVisible();
    await expect(closedGroup).not.toBeVisible();
    await page.getByRole('button', { name: 'Settled up (1)' }).click();
    await expect(closedGroup).toBeVisible();

    // The choice survives a reload and applies to the Balances page as well.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Show settled' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(closedGroup).not.toBeVisible();

    await page.goto('/en/balances');
    const openFriend = page.getByRole('link', { name: /^E2E Member/ });
    const closedFriend = page.getByRole('link', { name: /^E2E Settled Friend/ });
    await expect(openFriend).toBeVisible();
    await expect(closedFriend).not.toBeVisible();
    await page.getByRole('button', { name: 'Settled up (1)' }).click();
    await expect(closedFriend).toBeVisible();

    await page.getByRole('button', { name: 'Show settled' }).click();
    await expect(page.getByRole('button', { name: /Settled up \(/ })).not.toBeVisible();
    await expect(openFriend).toBeVisible();
    await expect(closedFriend).toBeVisible();
  } finally {
    await db.expense.deleteMany({
      where: { expenseParticipants: { some: { userId: settledFriend.id } } },
    });
    await db.user.delete({ where: { id: settledFriend.id } });
  }
});
