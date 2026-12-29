// Filepath: /home/wiktor/kod/split-pro/src/utils/number.test.ts
import {
  currencyConversion,
  formatApproximately,
  getCurrencyHelpers,
  toUIPercentage,
} from '../utils/numbers';

describe('getCurrencyHelpers', () => {
  describe('expression input normalization', () => {
    const { hasDuplicateDecimalSeparator, removeValidGroupingSeparators, sanitizeExpressionInput } =
      getCurrencyHelpers({ locale: 'en-US', currency: 'USD' });

    it('uses locale separators when normalizing grouped expression input', () => {
      const normalized = removeValidGroupingSeparators('1,000,000+1');

      expect(normalized).toBe('1000000+1');
      expect(sanitizeExpressionInput(normalized)).toBe('1000000+1');
      expect(sanitizeExpressionInput('1,5+2')).toBe('1.5+2');
      expect(hasDuplicateDecimalSeparator('1.2.3+4')).toBe(true);
    });
  });

  describe('expressionResultToBigInt', () => {
    it('converts exact expression results to minor currency units', () => {
      const { expressionResultToBigInt } = getCurrencyHelpers({ currency: 'USD' });

      expect(expressionResultToBigInt({ numerator: 2739n, denominator: 100n })).toBe(2739n);
      expect(expressionResultToBigInt({ numerator: 1n, denominator: 3n })).toBe(33n);
    });

    it('rounds results using the currency precision', () => {
      const { expressionResultToBigInt } = getCurrencyHelpers({ currency: 'JPY' });

      expect(expressionResultToBigInt({ numerator: 7n, denominator: 2n })).toBe(4n);
    });
  });

  describe('toUIString', () => {
    describe('en-US locale', () => {
      const locale = 'en-US';

      describe('USD', () => {
        const currency = 'USD';
        const { toUIString } = getCurrencyHelpers({ locale, currency });

        it.each([
          [12345n, '$123.45'],
          [-12345n, '$123.45'],
          [-50n, '$0.50'],
          [-0n, '$0.00'],
          [99999999999999999999999999999n, '$999,999,999,999,999,999,999,999,999.99'],
          [-99999999999999999999999999999n, '$999,999,999,999,999,999,999,999,999.99'],
        ])('should format %p as %p ', (value, expected) => {
          expect(toUIString(value)).toBe(expected);
        });

        it('should format with thousands separators for large numbers', () => {
          const value = 12345678900n;
          expect(toUIString(value)).toBe('$123,456,789.00');
        });

        it('should insert thousands separators for single ~1k values', () => {
          const value = 123400n;
          expect(toUIString(value)).toBe('$1,234.00');
        });

        it('Should correctly format single digit cent amounts', () => {
          const value = 7n;
          expect(toUIString(value)).toBe('$0.07');
        });

        it.each([
          [12345n, '$123.45'],
          [-12345n, '-$123.45'],
          [-50n, '-$0.50'],
          [-0n, '$0.00'],
          [99999999999999999999999999999n, '$999,999,999,999,999,999,999,999,999.99'],
          [-99999999999999999999999999999n, '-$999,999,999,999,999,999,999,999,999.99'],
        ])('should format %p as %p with signed flag', (value, expected) => {
          expect(toUIString(value, true)).toBe(expected);
        });

        it.each([
          [12345n, '123.45'],
          [-12345n, '-123.45'],
          [-50n, '-0.50'],
          [-0n, '0.00'],
        ])('should format %p as %p with signed flag and hideSymbol', (value, expected) => {
          expect(toUIString(value, true, true)).toBe(expected);
        });
      });
      describe('JPY (no decimals)', () => {
        const currency = 'JPY';

        const { toUIString } = getCurrencyHelpers({ locale, currency });

        it.each([
          [12345n, '¥12,345'],
          [-12345n, '¥12,345'],
          [-50n, '¥50'],
          [-0n, '¥0'],
        ])('should format %p as %p ', (value, expected) => {
          expect(toUIString(value)).toBe(expected);
        });
      });

      describe('NZD', () => {
        const { toSafeBigInt, toUIString } = getCurrencyHelpers({
          locale: 'en-NZ',
          currency: 'NZD',
        });

        it('preserves one cent when parsing and displaying an amount', () => {
          expect(toSafeBigInt('0.01')).toBe(1n);
          expect(toUIString(1n, false, true)).toBe('0.01');
        });
      });
    });

    describe('bg-BG locale', () => {
      const locale = 'bg-BG';

      describe('EUR', () => {
        const currency = 'EUR';

        const { toUIString } = getCurrencyHelpers({ locale, currency });

        it.each([
          [12345n, '123,45 €'],
          [-12345n, '123,45 €'],
          [-50n, '0,50 €'],
          [-0n, '0,00 €'],
        ])('should format %p as %p ', (value, expected) => {
          expect(toUIString(value)).toBe(expected);
        });

        it('should format with thousands separators for large numbers', () => {
          expect(toUIString(12345678900n)).toBe('123 456 789,00 €');
          expect(toUIString(5678900n)).toBe('56 789,00 €');
        });

        it('should not insert thousands separators for single ~1k values', () => {
          const value = 123400n;
          expect(toUIString(value)).toBe('1234,00 €');
        });
      });
    });

    describe('standard decimal places (#856)', () => {
      it.each([
        ['en-NZ', 'NZD', 4050n, '$40.50'],
        ['en-NZ', 'NZD', 2100n, '$21.00'],
        ['en-NZ', 'NZD', 2249n, '$22.49'],
        ['en-US', 'JPY', 21n, '¥21'],
        ['en-US', 'KWD', 40500n, 'KWD 40.500'],
        ['en-US', 'KWD', 21000n, 'KWD 21.000'],
        ['de-DE', 'EUR', 4050n, '40,50 €'],
        ['de-DE', 'EUR', 123456700n, '1.234.567,00 €'],
        ['de-DE', 'JPY', 1235n, '1.235 ¥'],
      ])('should format %s %s %p as %p', (locale, currency, value, expected) => {
        const { toUIString, toSafeBigInt } = getCurrencyHelpers({ locale, currency });
        // Intl separates symbols and groups with non-breaking spaces.
        const formatted = toUIString(value);

        expect(formatted.replace(/\s/g, ' ')).toBe(expected);
        expect(toSafeBigInt(formatted)).toBe(value);
      });

      it.each([
        ['en-US', 'USD', 4050n, '40.50', '40.5'],
        ['en-US', 'USD', 2100n, '21.00', '21'],
        ['de-DE', 'EUR', 4050n, '40,50', '40,5'],
        ['en-US', 'KWD', 40500n, '40.500', '40.5'],
        ['en-US', 'USD', 0n, '0.00', '0'],
      ])(
        'should prefill %s %s %p as %p, or %p while being typed',
        (locale, currency, value, padded, trimmed) => {
          const { toUIString, parseToCleanString } = getCurrencyHelpers({ locale, currency });

          // Hiding the symbol can leave the space that separated it from the number.
          expect(toUIString(value, false, true).trim()).toBe(padded);
          expect(parseToCleanString(padded)).toBe(padded);
          expect(toUIString(value, false, true, { trimTrailingZeros: true }).trim()).toBe(trimmed);
        },
      );

      it('should treat a formatted zero as an empty input again', () => {
        const { format, parseToCleanString } = getCurrencyHelpers({ currency: 'USD' });

        expect(parseToCleanString(format('', {}))).toBe('');
      });
    });
  });

  describe('toSafeBigInt', () => {
    const { toSafeBigInt } = getCurrencyHelpers({
      locale: 'en-US',
      currency: 'USD',
    });

    it.each([
      ['123.45', 12345n],
      ['0.99', 99n],
      ['1000', 100000n],
      ['1000.5', 100050n],
      ['0', 0n],
      ['', 0n],
      ['invalid', 0n],
      [123.45, 12345n],
      [0.99, 99n],
      [1000, 100000n],
      [1000.5, 100050n],
      [NaN, 0n],
      [0, 0n],
      [12345n, 12345n],
      [0n, 0n],
    ])('should parse %p to %p ', (input, expected) => {
      expect(toSafeBigInt(input)).toBe(expected);
    });

    it.each([
      ['-123.45', -12345n],
      ['-0.99', -99n],
      ['-100.01', -10001n],
      ['-1000', -100000n],
      ['-1000.5', -100050n],

      [-123.45, -12345n],
      [-0.99, -99n],
      [-1000, -100000n],
      [-1000.5, -100050n],
    ])('should parse %p to %p with signed flag', (input, expected) => {
      expect(toSafeBigInt(input, true)).toBe(expected);
    });

    it.each([
      ['123456789012345678901234567890.12', 12345678901234567890123456789012n],
      ['0.000000000000000000000000000001', 0n],
      ['-123456789012345678901234567890.12', -12345678901234567890123456789012n],
    ])('should parse big numbers %p to %p ', (input, expected) => {
      expect(toSafeBigInt(input, true)).toBe(expected);
    });
  });

  describe('sanitizeInput', () => {
    const { sanitizeInput } = getCurrencyHelpers({
      locale: 'en-US',
      currency: 'USD',
    });

    it.each([
      ['123.45', '123.45'],
      ['1,234.56', '1234.56'],
      ['1,234.56789', '1234.56'],
      ['$1,234.56', '1234.56'],
      ['$1,234.56789', '1234.56'],
      ['-123.45', '123.45'],
      ['abc123.45xyz', '123.45'],
      ['..123..45..', '.12'],
      ['', ''],
    ])('should sanitize %p to %p', (input, expected) => {
      expect(sanitizeInput(input, false)).toBe(expected);
    });

    it.each([
      ['-123.45', '-123.45'],
      ['(-123.45)', '-123.45'],
      ['-$1,234.56', '-1234.56'],
      ['abc-123.45xyz', '-123.45'],
      ['--123.45', '-123.45'],
    ])('should sanitize %p to %p with signed flag', (input, expected) => {
      expect(sanitizeInput(input, true)).toBe(expected);
    });
  });

  describe('parseToCleanString', () => {
    const { parseToCleanString } = getCurrencyHelpers({
      locale: 'en-US',
      currency: 'USD',
    });

    it.each([
      ['-200', '-200'],
      ['-200.01', '-200.01'],
      ['--200', '-200'],
      ['-$200.00', '-200.00'],
    ])('should keep the minus sign for %p with signed flag', (input, expected) => {
      expect(parseToCleanString(input, true)).toBe(expected);
    });

    it.each([
      [-20000n, '-200.00'],
      [-12345n, '-123.45'],
      [-50n, '-0.50'],
      [-0n, '0.00'],
    ])('should keep the minus sign for bigint %p with signed flag', (value, expected) => {
      expect(parseToCleanString(value, true)).toBe(expected);
    });

    it.each([
      ['-200', '200'],
      ['-123.45', '123.45'],
    ])('should drop the minus sign for %p without signed flag', (input, expected) => {
      expect(parseToCleanString(input)).toBe(expected);
    });
  });
});

describe('currencyConversion', () => {
  it('handles increasing decimal digit conversions', () => {
    const from = 'JPY'; // 0 decimal digits
    const to = 'USD';
    const amount = 12345n; // 12345 JPY
    const rate = 0.0073; // 1 JPY = 0.0073 USD

    const res = currencyConversion({ from, to, amount, rate });

    // 12345 JPY * 0.0073 = 90.1185 USD -> rounded to 90.12 USD -> 9012 in bigint
    expect(res).toBe(9012n);
  });

  it('handles decreasing decimal digit conversions', () => {
    const from = 'USD'; // 2 decimal digits
    const to = 'JPY';
    const amount = 9012n;
    const rate = 1 / 0.0073;

    const res = currencyConversion({ from, to, amount, rate });

    expect(res).toBe(12345n);
  });
});

describe('currency-aware expression evaluation', () => {
  it('normalizes operands when changing from USD to JPY', () => {
    const usd = getCurrencyHelpers({ currency: 'USD' });
    const jpy = getCurrencyHelpers({ currency: 'JPY' });
    const original = usd.evaluateExpressionInput('1.99+1.99');
    expect(original.bigIntValue).toBe(398n);
    expect(jpy.evaluateExpressionInput(original.strValue)).toEqual({
      strValue: '1+1',
      bigIntValue: 2n,
    });
  });
  it('preserves invalid decimal input instead of evaluating a different amount', () => {
    expect(getCurrencyHelpers({ currency: 'USD' }).evaluateExpressionInput('1.2.3+4')).toEqual({
      strValue: '1.2.3+4',
      bigIntValue: 0n,
    });
  });
  it('evaluates grouped and alternate-decimal expressions', () => {
    const helpers = getCurrencyHelpers({ currency: 'USD', locale: 'en-US' });
    expect(helpers.evaluateExpressionInput('1,000+1').bigIntValue).toBe(100100n);
    expect(helpers.evaluateExpressionInput('1,5+2').bigIntValue).toBe(350n);
  });
});

describe('formatApproximately', () => {
  it('should prefix the approximately sign for any formatter', () => {
    const formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
    expect(formatApproximately(formatter, 12.5)).toBe('~$12.50');
  });

  it('should fall back to ~ when formatRange is unavailable', () => {
    const formatter = new Intl.NumberFormat('de', { style: 'percent' });
    // Shadow the prototype method, as in browsers without Intl.NumberFormat v3.
    Object.defineProperty(formatter, 'formatRange', { value: undefined });

    expect(formatApproximately(formatter, 0.25)).toBe(`~${formatter.format(0.25)}`);
  });
});

describe('toUIPercentage', () => {
  describe('exact', () => {
    it.each([
      [0.25, '25%'],
      [0, '0%'],
      [1, '100%'],
      [0.3333, '33%'],
    ])('should format %p as %p in en-US', (value, expected) => {
      expect(toUIPercentage('en-US', value)).toBe(expected);
    });

    it('should follow the locale percent pattern', () => {
      expect(toUIPercentage('de', 0.25)).toBe(
        new Intl.NumberFormat('de', { style: 'percent' }).format(0.25),
      );
      expect(toUIPercentage('tr', 0.25)).toBe('%25');
    });
  });

  describe('approximate', () => {
    it('should prefix the en-US approximately sign', () => {
      expect(toUIPercentage('en-US', 0.25, { approximate: true })).toBe('~25%');
    });

    it.each(['de', 'fr', 'ja'])('should use the %s approximately sign', (locale) => {
      const sign = new Intl.NumberFormat(locale, { style: 'percent' })
        .formatRangeToParts(0.25, 0.25)
        // TypeScript's Intl lib does not list the approximatelySign part type yet.
        .find(({ type }) => 'approximatelySign' === (type as string))?.value;

      expect(sign).toBeDefined();
      expect(toUIPercentage(locale, 0.25, { approximate: true })).toContain(sign);
      expect(toUIPercentage(locale, 0.25, { approximate: true })).not.toBe(
        toUIPercentage(locale, 0.25),
      );
    });
  });
});
