import { randomInt } from 'node:crypto';

import { VERIFICATION_CODE_LENGTH } from '~/lib/verificationCode';
import { generateVerificationCode } from '~/server/verificationCode';

jest.mock('node:crypto', () => {
  const actual = jest.requireActual<{ randomInt: (min: number, max: number) => number }>(
    'node:crypto',
  );
  return { ...actual, randomInt: jest.fn(actual.randomInt) };
});

// `randomInt` is overloaded (sync/callback); only the sync (min, max) form is used here.
const mockRandomInt = randomInt as unknown as jest.Mock<number, [number, number]>;

describe('generateVerificationCode', () => {
  afterEach(() => {
    mockRandomInt.mockClear();
  });

  describe('format', () => {
    it('produces exactly the configured number of digits', () => {
      Array.from({ length: 500 }).forEach(() => {
        expect(generateVerificationCode()).toMatch(
          new RegExp(`^\\d{${VERIFICATION_CODE_LENGTH}}$`),
        );
      });
    });

    it.each([
      [0, '000000'],
      [46, '000046'],
      [40_046, '040046'],
      [909_928, '909928'],
      [999_999, '999999'],
    ])('zero-pads %d to %s', (value, expected) => {
      mockRandomInt.mockReturnValueOnce(value);

      expect(generateVerificationCode()).toBe(expected);
    });
  });
});
