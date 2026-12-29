/** @jest-environment jsdom */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import { CurrencyInput } from '~/components/ui/currency-input';

jest.mock('~/hooks/useTranslationWithUtils', () => {
  const { getCurrencyHelpers } = jest.requireActual('~/utils/numbers');

  return {
    useTranslationWithUtils: () => ({
      t: (key: string) => key,
      getCurrencyHelpersCached: (currency: string) => getCurrencyHelpers({ currency }),
    }),
  };
});

const TOGGLE_NAME = 'expense_details.add_expense_details.expression_keyboard';

type Props = Partial<React.ComponentProps<typeof CurrencyInput>>;

const onValueChange = jest.fn();

const ControlledInput: React.FC<Props> = ({ strValue: initialValue = '', ...props }) => {
  const [strValue, setStrValue] = React.useState(initialValue);

  return (
    <>
      <CurrencyInput
        currency="USD"
        placeholder="amount"
        {...props}
        strValue={strValue}
        onValueChange={(value) => {
          onValueChange(value);
          if (undefined !== value.strValue) {
            setStrValue(value.strValue);
          }
        }}
      />
      <button type="button">elsewhere</button>
    </>
  );
};

const setup = (props: Props = {}) => {
  const user = userEvent.setup();
  render(<ControlledInput {...props} />);
  return { user, input: screen.getByPlaceholderText<HTMLInputElement>('amount') };
};

const queryToggle = () => screen.queryByRole('button', { name: TOGGLE_NAME });
const getToggle = () => screen.getByRole('button', { name: TOGGLE_NAME });

describe('CurrencyInput', () => {
  beforeEach(() => onValueChange.mockClear());

  describe('expression keyboard toggle', () => {
    it('defaults to the numeric keypad', () => {
      const { input } = setup({ allowExpressions: true });

      expect(input).toHaveAttribute('inputmode', 'decimal');
    });

    it('is only shown while the field is focused', async () => {
      const { user, input } = setup({ allowExpressions: true });
      expect(queryToggle()).not.toBeInTheDocument();

      await user.click(input);
      expect(getToggle()).toHaveAttribute('aria-pressed', 'false');

      await user.click(screen.getByRole('button', { name: 'elsewhere' }));
      await waitFor(() => expect(queryToggle()).not.toBeInTheDocument());
    });

    it('switches the keyboard back and forth, keeping focus', async () => {
      const { user, input } = setup({ allowExpressions: true, strValue: '12' });
      await user.click(input);

      await user.click(getToggle());
      expect(input).toHaveAttribute('inputmode', 'text');
      expect(input).toHaveFocus();
      expect(getToggle()).toHaveAttribute('aria-pressed', 'true');

      await user.click(getToggle());
      expect(input).toHaveAttribute('inputmode', 'decimal');
      expect(input).toHaveFocus();
      expect(getToggle()).toHaveAttribute('aria-pressed', 'false');
    });

    it('refocuses the field with the new inputMode, without reformatting the value', async () => {
      const { user, input } = setup({ allowExpressions: true, strValue: '12' });
      await user.click(input);
      onValueChange.mockClear();
      const modesOnFocus: string[] = [];
      input.addEventListener('focus', () => modesOnFocus.push(input.inputMode));
      // The inputMode property is not implemented by jsdom
      Object.defineProperty(input, 'inputMode', {
        get: () => input.getAttribute('inputmode'),
        set: (value: string) => input.setAttribute('inputmode', value),
      });

      await user.click(getToggle());

      expect(modesOnFocus).toEqual(['text']);
      expect(onValueChange).not.toHaveBeenCalled();
      expect(input).toHaveValue('12');
    });

    it('still works when the tap blurs the field first, without a relatedTarget', async () => {
      const { user, input } = setup({ allowExpressions: true, strValue: '1234' });
      await user.click(input);

      // What iOS can do: a blur to nowhere, followed by the click in the same task
      act(() => input.blur());
      expect(input).toHaveValue('$1,234.00');
      fireEvent.click(getToggle());

      expect(input).toHaveFocus();
      expect(input).toHaveAttribute('inputmode', 'text');
      expect(input).toHaveValue('1234.00');
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      expect(getToggle()).toHaveAttribute('aria-pressed', 'true');
    });

    it('stays visible when tabbing onto it', async () => {
      const { user, input } = setup({ allowExpressions: true });
      await user.click(input);

      await user.tab();
      expect(getToggle()).toHaveFocus();

      await user.tab();
      await waitFor(() => expect(queryToggle()).not.toBeInTheDocument());
    });

    it('stays on the text keyboard while the value is an expression', async () => {
      const { user, input } = setup({ allowExpressions: true });
      await user.click(input);

      fireEvent.change(input, { target: { value: '12+3' } });
      expect(input).toHaveAttribute('inputmode', 'text');
      expect(getToggle()).toHaveAttribute('aria-disabled', 'true');

      await user.click(getToggle());
      expect(input).toHaveAttribute('inputmode', 'text');
      expect(input).toHaveFocus();

      fireEvent.change(input, { target: { value: '15' } });
      expect(input).toHaveAttribute('inputmode', 'decimal');
    });

    it('is absent when expressions are not allowed', async () => {
      const { user, input } = setup();

      await user.click(input);

      expect(queryToggle()).not.toBeInTheDocument();
      expect(input).toHaveAttribute('inputmode', 'decimal');
    });

    it('does not remount the right icon when focus changes', async () => {
      const { user, input } = setup({
        allowExpressions: true,
        rightIcon: <button>convert</button>,
      });
      const convert = screen.getByRole('button', { name: 'convert' });

      await user.click(input);
      expect(getToggle()).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'convert' })).toBe(convert);

      await user.click(convert);
      await waitFor(() => expect(queryToggle()).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'convert' })).toBe(convert);
    });
  });

  it('still evaluates expressions', () => {
    const { input } = setup({ allowExpressions: true });

    fireEvent.change(input, { target: { value: '12+3' } });

    expect(onValueChange).toHaveBeenCalledWith({ strValue: '12+3', bigIntValue: 1500n });
  });
});
