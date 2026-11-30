/** @jest-environment jsdom */

import { fireEvent, screen, waitFor } from '@testing-library/react';

import { VERIFICATION_CODE_LENGTH } from '~/lib/verificationCode';
import VerificationStep from '~/pages/auth/VerificationStep';
import { renderWithProviders } from '~/tests/helpers/render';

const getCodeInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[data-input-otp]');
  if (!input) {
    throw new Error('OTP input not rendered');
  }
  return input;
};

// JSDOM has no ResizeObserver, which `input-otp` uses to size its caret overlay.
class ResizeObserverStub {
  observe = jest.fn();
  unobserve = jest.fn();
  disconnect = jest.fn();
}

describe('VerificationStep', () => {
  beforeAll(() => {
    window.ResizeObserver = ResizeObserverStub;
    // Also used by `input-otp` to detect password manager badges.
    document.elementFromPoint = jest.fn(() => null);
  });

  beforeEach(() => {
    renderWithProviders(<VerificationStep email="friend@example.com" />);
  });

  describe('code input attributes (needed for iOS/Safari AutoFill)', () => {
    it('declares itself a one-time-code field', () => {
      expect(getCodeInput()).toHaveAttribute('autocomplete', 'one-time-code');
    });

    it('opens the numeric keypad', () => {
      expect(getCodeInput()).toHaveAttribute('inputmode', 'numeric');
    });

    it('limits the input to the configured number of digits', () => {
      expect(getCodeInput()).toHaveAttribute('maxlength', String(VERIFICATION_CODE_LENGTH));
    });
  });

  describe('typing', () => {
    it('accepts a full numeric code, including leading zeros', () => {
      const input = getCodeInput();

      fireEvent.change(input, { target: { value: '040046' } });

      expect(input).toHaveValue('040046');
    });

    it('ignores letters', () => {
      const input = getCodeInput();

      fireEvent.change(input, { target: { value: 'abcdef' } });

      expect(input).toHaveValue('');
    });

    it('truncates input longer than the code', () => {
      const input = getCodeInput();

      fireEvent.change(input, { target: { value: '12345678' } });

      expect(input).toHaveValue('123456');
    });
  });

  describe('validation', () => {
    it('rejects an incomplete code', async () => {
      fireEvent.change(getCodeInput(), { target: { value: '12345' } });
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => expect(screen.getByText('Invalid OTP')).toBeInTheDocument());
    });

    it('does not show an error before submitting', () => {
      expect(screen.queryByText('Invalid OTP')).not.toBeInTheDocument();
    });
  });
});
