import { expect, test } from './fixtures';

test('keeps duplicate decimal input invalid until corrected', async ({
  page,
  scenario,
  uniqueName,
  db,
}) => {
  await page.goto(`/en/add?groupId=${scenario.group.id}`);
  await page.getByPlaceholder(/description/i).fill(`${uniqueName} expression validation`);

  const amountInput = page.getByPlaceholder(/amount/i);
  const saveButton = page.getByRole('button', { name: 'Save', exact: true }).last();
  await amountInput.focus();
  await page.keyboard.type('1.2.3');
  await expect(amountInput).toHaveValue('1.2.3');
  await expect(saveButton).toBeDisabled();

  await page.keyboard.type('+4');
  await expect(amountInput).toHaveValue('1.2.3+4');
  await expect(saveButton).toBeDisabled();

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText('1.2.3+4'));
  await amountInput.fill('');
  await amountInput.focus();
  await page.keyboard.press('Control+V');
  await expect(amountInput).toHaveValue('1.2.3+4');
  await expect(saveButton).toBeDisabled();

  await amountInput.fill('1.23+4');
  await expect(saveButton).toBeEnabled();
  await saveButton.click();
  await expect(page).toHaveURL(/\/groups\/\d+\/expenses\//);

  const expense = await db.expense.findFirstOrThrow({ where: { groupId: scenario.group.id } });
  expect(expense.amount).toBe(523n);
});

test('recalculates participant splits when changing currency on an expression', async ({
  page,
  scenario,
  uniqueName,
  db,
}) => {
  await page.goto(`/en/add?groupId=${scenario.group.id}`);
  await page.getByPlaceholder(/description/i).fill(`${uniqueName} expression currency`);
  await page.getByPlaceholder(/amount/i).fill('1.99+1.99');

  await page.getByRole('button', { name: 'USD', exact: true }).click();
  await page.getByPlaceholder('Select currency').fill('JPY');
  await page.getByText('JPY', { exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(page).toHaveURL(/\/groups\/\d+\/expenses\//);

  const expense = await db.expense.findFirstOrThrow({
    where: { groupId: scenario.group.id },
    include: { expenseParticipants: true },
  });
  expect(expense.currency).toBe('JPY');
  expect(expense.amount).toBe(2n);
  expect(expense.expenseParticipants).toHaveLength(2);
  expect(expense.expenseParticipants).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ amount: 1n }),
      expect.objectContaining({ amount: -1n }),
    ]),
  );
});

test('keeps grouped amounts editable in the expression-enabled input', async ({
  page,
  scenario,
  uniqueName,
  db,
}) => {
  await page.goto(`/en/add?groupId=${scenario.group.id}`);
  await page.getByPlaceholder(/description/i).fill(`${uniqueName} grouped amount`);

  const amountInput = page.getByPlaceholder(/amount/i);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText('1,000,000'));
  await amountInput.focus();
  await page.keyboard.press('Control+V');
  await expect(amountInput).toHaveValue('1000000');
  await page.getByPlaceholder(/description/i).focus();
  await expect(amountInput).toHaveValue('1,000,000.00');
  await amountInput.focus();
  await expect(amountInput).toHaveValue('1000000.00');

  await page.evaluate(() => navigator.clipboard.writeText('1,000,000+1'));
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+V');
  await expect(amountInput).toHaveValue('1000000+1');
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(page).toHaveURL(/\/groups\/\d+\/expenses\//);

  const expense = await db.expense.findFirstOrThrow({ where: { groupId: scenario.group.id } });
  expect(expense.amount).toBe(100_000_100n);
});

test('offers no expression keyboard toggle with a mouse', async ({ page, scenario }) => {
  await page.goto(`/en/add?groupId=${scenario.group.id}`);
  await page.getByPlaceholder(/amount/i).focus();
  await expect(page.getByRole('button', { name: 'Type a calculation' })).toBeHidden();
});

test.describe('on a touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('switches the amount field between numeric and text keyboards', async ({
    page,
    scenario,
  }) => {
    await page.goto(`/en/add?groupId=${scenario.group.id}`);
    const amountInput = page.getByPlaceholder(/amount/i);
    const toggle = page.getByRole('button', { name: 'Type a calculation' });
    await expect(amountInput).toHaveAttribute('inputmode', 'decimal');
    await expect(toggle).toBeHidden();

    await amountInput.tap();
    await amountInput.fill('12');
    const blurs = await amountInput.evaluateHandle((element) => {
      const counter = { count: 0 };
      element.addEventListener('blur', () => counter.count++);
      return counter;
    });
    await toggle.tap();
    await expect(amountInput).toHaveAttribute('inputmode', 'text');
    await expect(amountInput).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(amountInput).toHaveValue('12');
    // Only the deliberate blur that reopens the keyboard, none from the tap itself
    expect(await blurs.evaluate(({ count }) => count)).toBe(1);

    await toggle.tap();
    await expect(amountInput).toHaveAttribute('inputmode', 'decimal');
    await expect(amountInput).toBeFocused();

    await page.getByPlaceholder(/description/i).tap();
    await expect(toggle).toBeHidden();
  });
});
