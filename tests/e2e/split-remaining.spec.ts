import { expect, test } from './fixtures';

const cases = [
  {
    splitType: 'EXACT',
    amount: '36.01',
    amountInCents: 3601n,
    inputRole: 'textbox',
    expectedValues: ['$13.01', '$23.00'],
    remainingLabel: 'Remaining $0.00',
    memberDebt: 2300n,
  },
  {
    splitType: 'PERCENTAGE',
    amount: '36',
    amountInCents: 3600n,
    inputRole: 'spinbutton',
    expectedValues: ['45', '55'],
    remainingLabel: 'Remaining 0%',
    memberDebt: 1980n,
  },
] as const;

for (const {
  splitType,
  amount,
  amountInCents,
  inputRole,
  expectedValues,
  remainingLabel,
  memberDebt,
} of cases) {
  test(`splits the remainder and persists ${splitType} shares`, async ({
    page,
    scenario,
    uniqueName,
    db,
  }) => {
    await page.goto(`/en/add?groupId=${scenario.group.id}`);
    await page.getByPlaceholder(/description/i).fill(`${uniqueName} delivery`);
    await page.getByPlaceholder(/amount/i).fill(amount);
    await page.getByRole('button', { name: /split equally among/i }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator(`[role="tab"][id$="-${splitType}"]`).click();
    const inputs = dialog.getByRole(inputRole);
    await inputs.nth(0).fill('10');
    await inputs.nth(1).fill('20');
    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeDisabled();
    const splitRemaining = dialog.getByRole('button', { name: 'Split remaining equally' });
    await splitRemaining.click();
    await expect(inputs.nth(0)).toHaveValue(expectedValues[0]);
    await expect(inputs.nth(1)).toHaveValue(expectedValues[1]);
    await expect(dialog.getByText(remainingLabel, { exact: true })).toBeVisible();
    await expect(splitRemaining).toBeDisabled();
    await save.click();
    await page.getByRole('button', { name: 'Save', exact: true }).last().click();
    await expect(page).toHaveURL(/\/groups\/\d+\/expenses\//);

    const expense = await db.expense.findFirstOrThrow({
      where: { groupId: scenario.group.id },
      include: { expenseParticipants: true },
    });
    expect(expense).toMatchObject({ amount: amountInCents, splitType });
    expect(expense.expenseParticipants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: scenario.owner.id, amount: memberDebt }),
        expect.objectContaining({ userId: scenario.member.id, amount: -memberDebt }),
      ]),
    );
  });
}
