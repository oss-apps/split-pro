import { expect, test } from './fixtures';

test('splits the remaining amount and persists exact shares', async ({
  page,
  scenario,
  uniqueName,
  db,
}) => {
  await page.goto(`/en/add?groupId=${scenario.group.id}`);
  await page.getByPlaceholder(/description/i).fill(`${uniqueName} delivery`);
  await page.getByPlaceholder(/amount/i).fill('36.01');
  await page.getByRole('button', { name: /split equally among/i }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[role="tab"][id$="-EXACT"]').click();
  const inputs = dialog.getByRole('textbox');
  await inputs.nth(0).fill('10');
  await inputs.nth(1).fill('20');
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Split remaining equally' }).click();
  await expect(inputs.nth(0)).toHaveValue('$13.01');
  await expect(inputs.nth(1)).toHaveValue('$23');
  await expect(dialog.getByText('Remaining $0', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Split remaining equally' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(page).toHaveURL(/\/groups\/\d+\/expenses\//);

  const expense = await db.expense.findFirstOrThrow({
    where: { groupId: scenario.group.id },
    include: { expenseParticipants: true },
  });
  expect(expense).toMatchObject({ amount: 3601n, splitType: 'EXACT' });
  expect(expense.expenseParticipants).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ userId: scenario.owner.id, amount: 2300n }),
      expect.objectContaining({ userId: scenario.member.id, amount: -2300n }),
    ]),
  );
});
