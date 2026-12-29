import { CURRENCIES, type CurrencyCode, isCurrencyCode } from '~/lib/currency';
import {
  type ExpressionResult,
  MAX_EXPRESSION_LENGTH,
  hasDuplicateDecimalSeparator,
  removeValidGroupingSeparators,
  safeEvaluateExpression,
  sanitizeExpressionInput,
} from '~/utils/expression';

export const getCurrencyHelpers = ({
  locale = 'en-US',
  currency = 'USD',
}: {
  locale?: string;
  currency?: string;
}) => {
  const normalizedCurrency = isCurrencyCode(currency) ? currency : 'USD';
  const { decimalDigits } = CURRENCIES[normalizedCurrency];

  const createFormatter = (minimumFractionDigits: number) =>
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: normalizedCurrency,
      minimumFractionDigits,
      maximumFractionDigits: decimalDigits,
    });
  // Amounts always show the currency's decimal places: 40.50 rather than 40.5.
  const formatter = createFormatter(decimalDigits);
  let trimmingFormatter: Intl.NumberFormat | null = null;

  const currencySymbol =
    formatter.formatToParts(4).find(({ type }) => type === 'currency')?.value ?? '';
  const thousandSeparator =
    formatter.formatToParts(11111111).find(({ type }) => type === 'group')?.value ?? '';
  // Read the separator from the locale, not the currency formatter: a zero-decimal currency such as
  // JPY never prints one, and falling back to '.' made '1.235 ¥' (de) parse as 1.235 yen.
  const decimalSeparator =
    new Intl.NumberFormat(locale, { minimumFractionDigits: 1 })
      .formatToParts(1.1)
      .find(({ type }) => type === 'decimal')?.value ?? '.';
  const alternativeDecimalSeparator = decimalSeparator === '.' ? ',' : '.';
  const literalSeparator =
    formatter.formatToParts(1.1).find(({ type }) => type === 'literal')?.value ?? '';
  const decimalMultiplier = parseInt(`1${'0'.repeat(decimalDigits)}`, 10);
  const decimalMultiplierN = BigInt(decimalMultiplier);

  const toSafeBigInt = (stringNumber: string | number | bigint, signed = false): bigint => {
    if (typeof stringNumber === 'string') {
      return parseToBigIntBeforeSubmit(sanitizeInput(stringNumber, signed));
    }

    return parseToBigIntBeforeSubmit(stringNumber);
  };

  const expressionResultToBigInt = ({ numerator, denominator }: ExpressionResult): bigint =>
    BigMath.roundDiv(numerator * decimalMultiplierN, denominator);

  /* Parse sanitized string to number before submit */
  const parseToBigIntBeforeSubmit = (stringNumber: string | number | bigint): bigint => {
    if (typeof stringNumber === 'number') {
      if (Number.isNaN(stringNumber)) {
        return 0n;
      } else {
        const integerPart = BigInt(Math.floor(Math.abs(stringNumber)) * decimalMultiplier);
        const fractionPart = BigInt(Math.round((Math.abs(stringNumber) % 1) * decimalMultiplier));
        const sign = BigInt(Math.sign(stringNumber));
        return (integerPart + fractionPart) * sign;
      }
    }
    if (typeof stringNumber === 'bigint') {
      return stringNumber;
    }

    if (stringNumber === '') {
      return 0n;
    }

    const cleanStr = stringNumber
      .replace(currencySymbol, '')
      .replace(literalSeparator, '')
      .replace(new RegExp(`\\${thousandSeparator}`, 'g'), '')
      .replace(new RegExp(`\\${decimalSeparator}`), '.');

    const [integerPart = '0', decimalPart = ''] = cleanStr.split('.');

    return (
      BigInt(integerPart === '-' ? '0' : integerPart) * decimalMultiplierN +
      BigInt(Math.round(parseFloat(`0.${decimalPart || '0'}`) * decimalMultiplier)) *
        (integerPart.startsWith('-') ? -1n : 1n)
    );
  };

  const trimExceedingDecimals = (inputString: string) => {
    const [integer, decimals = ''] = inputString.split(decimalSeparator);
    const trimmedDecimals = decimals.slice(0, decimalDigits);
    return [integer, trimmedDecimals].join(decimalSeparator);
  };

  /* Sanitize input by allowing only digits, negative sign, and one decimal separator */
  const sanitizeInput = (input: string, signed = false, alternativeDecimal = false) => {
    let cleaned = '';
    let hasDecimalSeparator = false;
    let hasNegativeSign = false;

    input.split('').forEach((letter) => {
      //Allowing only one separator
      if (letter === decimalSeparator && !hasDecimalSeparator) {
        cleaned += letter;
        hasDecimalSeparator = true;
        return;
      }
      if (
        alternativeDecimal &&
        letter === alternativeDecimalSeparator &&
        !hasDecimalSeparator &&
        !input.includes(decimalSeparator)
      ) {
        cleaned += decimalSeparator;
        hasDecimalSeparator = true;
        return;
      }
      // When a user presses '-' sign, switch the sign of the number
      if (letter === '-' && !hasNegativeSign) {
        hasNegativeSign = true;
      }

      if (['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(letter)) {
        cleaned += letter;
      }
    });
    if (
      signed &&
      hasNegativeSign &&
      cleaned !== '' &&
      parseFloat(cleaned) !== 0 &&
      !Number.isNaN(parseFloat(cleaned))
    ) {
      cleaned = `-${cleaned}`;
    }
    if (signed && hasNegativeSign && cleaned === '') {
      cleaned = '-';
    }

    if (hasDecimalSeparator) {
      return trimExceedingDecimals(cleaned);
    }

    return cleaned;
  };

  const normalizeToMaxLength = (inputString: string, signed = false) => {
    const sanitized = sanitizeInput(inputString, signed);
    const trimmedExceedingDecimals = trimExceedingDecimals(sanitized);
    return trimmedExceedingDecimals.endsWith(decimalSeparator)
      ? trimmedExceedingDecimals.slice(0, -1)
      : trimmedExceedingDecimals;
  };

  /* Parse various input types to clean string number */
  const parseToCleanString = (value: unknown, signed = false) => {
    if (value === formatter.format(0)) {
      return '';
    }

    if (typeof value === 'number') {
      return `${value}`.replace('.', decimalSeparator);
    }

    if (typeof value === 'bigint') {
      const sign = value < 0n && signed ? '-' : '';
      const absValue = BigMath.abs(value);
      const integer = `${absValue / decimalMultiplierN}`;
      const fraction = `${absValue % decimalMultiplierN}`
        .slice(-decimalDigits)
        .padStart(decimalDigits, '0');
      return (
        sign +
        normalizeToMaxLength(
          decimalDigits > 0 ? `${integer}${decimalSeparator}${fraction}` : integer,
        )
      );
    }

    if (value === '') {
      return '';
    }

    if (value === currencySymbol) {
      return '';
    }

    if (typeof value === 'undefined' || value === null) {
      return '';
    }

    if (typeof value === 'string') {
      return normalizeToMaxLength(value, signed);
    }

    return '';
  };

  /* Format a string number to localized, beautified currency string */
  const format = (
    value: string,
    {
      signed = false,
      hideSymbol = false,
      trimTrailingZeros = false,
    }: { signed?: boolean; hideSymbol?: boolean; trimTrailingZeros?: boolean },
  ) => {
    /* Only for a field that is reformatted while the user types in it, where padded zeros would
       swallow the next digit. */
    const activeFormatter = trimTrailingZeros
      ? (trimmingFormatter ??= createFormatter(0))
      : formatter;
    if (value === '') {
      return activeFormatter.format(0);
    }

    const sign = value.startsWith('-') && signed ? '-' : '';
    const normalizedToMaxLength = normalizeToMaxLength(value);
    const bigintValue = parseToBigIntBeforeSubmit(normalizedToMaxLength);
    const parts = activeFormatter.formatToParts(BigMath.abs(bigintValue) / decimalMultiplierN);
    const auxParts = activeFormatter.formatToParts(
      (Number(BigMath.abs(bigintValue) % decimalMultiplierN) / decimalMultiplier) *
        Number(BigMath.sign(bigintValue)),
    );
    const fractionPart = auxParts.find(({ type }) => type === 'fraction');
    const decimalPart = auxParts.find(({ type }) => type === 'decimal');

    const hasFraction = parts.some(({ type }) => type === 'fraction');

    if (fractionPart && decimalPart) {
      if (!hasFraction) {
        const lastIntegerIndex = parts.findLastIndex(({ type }) => type === 'integer');
        parts.splice(lastIntegerIndex + 1, 0, decimalPart, fractionPart);
      } else {
        parts.forEach((part) => {
          if (part.type === 'fraction') {
            part.value = fractionPart.value;
          } else if (part.type === 'decimal') {
            part.value = decimalPart.value;
          }
        });
      }
    }

    return (
      sign +
      parts
        .filter(({ type }) => !hideSymbol || type !== 'currency')
        .map(({ value: partValue }) => partValue)
        .join('')
    );
  };

  const toUIString = (
    value: unknown,
    signed = false,
    hideSymbol = false,
    { trimTrailingZeros = false }: { trimTrailingZeros?: boolean } = {},
  ) => {
    const cleanString = parseToCleanString(value, signed);
    return format(cleanString, { signed, hideSymbol, trimTrailingZeros });
  };

  const evaluateExpressionInput = (input: string) => {
    const normalized = removeValidGroupingSeparators(input, decimalSeparator, thousandSeparator);
    if (
      MAX_EXPRESSION_LENGTH < input.length ||
      hasDuplicateDecimalSeparator(
        normalized,
        decimalSeparator,
        alternativeDecimalSeparator,
        thousandSeparator,
      )
    ) {
      return { strValue: input, bigIntValue: 0n };
    }
    const strValue = sanitizeExpressionInput(
      normalized,
      decimalDigits,
      decimalSeparator,
      alternativeDecimalSeparator,
    );
    const evaluated = safeEvaluateExpression(strValue);
    return { strValue, bigIntValue: null === evaluated ? 0n : expressionResultToBigInt(evaluated) };
  };

  return {
    decimalDigits,
    decimalSeparator,
    alternativeDecimalSeparator,
    thousandSeparator,
    parseToCleanString,
    toUIString,
    format,
    formatter,
    sanitizeInput,
    toSafeBigInt,
    expressionResultToBigInt,
    evaluateExpressionInput,
    hasDuplicateDecimalSeparator: (input: string) =>
      hasDuplicateDecimalSeparator(
        input,
        decimalSeparator,
        alternativeDecimalSeparator,
        thousandSeparator,
      ),
    removeValidGroupingSeparators: (input: string) =>
      removeValidGroupingSeparators(input, decimalSeparator, thousandSeparator),
    sanitizeExpressionInput: (input: string) =>
      sanitizeExpressionInput(input, decimalDigits, decimalSeparator, alternativeDecimalSeparator),
  };
};

export function removeTrailingZeros(num: string) {
  if (num.includes('.')) {
    return num.replace(/\.?0+$/, '');
  }
  return num;
}

export function currencyConversion({
  from,
  to,
  amount,
  rate,
}: {
  from: CurrencyCode;
  to: CurrencyCode;
  amount: bigint;
  rate: number;
}) {
  const fromDecimalDigits = CURRENCIES[from].decimalDigits;
  const toDecimalDigits = CURRENCIES[to].decimalDigits;
  const preMultiplier = BigInt(10 ** Math.max(toDecimalDigits - fromDecimalDigits, 0));
  const postMultiplier = BigInt(10 ** Math.max(fromDecimalDigits - toDecimalDigits, 0));
  const precision = getRatePrecision(rate);
  const ratePrecisionFactor = 10 ** precision;
  return BigMath.roundDiv(
    amount * preMultiplier * BigInt(Math.round(rate * ratePrecisionFactor)),
    postMultiplier * BigInt(ratePrecisionFactor),
  );
}

const NUMBER_PART_TYPES = new Set([
  'integer',
  'group',
  'decimal',
  'fraction',
  'minusSign',
  'plusSign',
]);

/**
 * Format a value with the formatter's locale-specific approximately sign
 * (en `~25%`, de `≈25 %`, fr `≃25 %`, ja `約25%`).
 *
 * Intl has no direct option for this. ECMA-402 applies the approximately sign when both ends
 * of `formatRange` format to the same string, so a range of equal values always gets it.
 * Only the sign and its position are taken from the range: some engines (Node 22.22, V8 12.4)
 * apply percent scaling twice inside range formatting and print `~2,500%` for 0.25, so the number
 * itself always comes from `formatToParts`.
 * Browsers without `formatRange` (e.g. Firefox before 116) get CLDR's default sign, `~`.
 */
export const formatApproximately = (formatter: Intl.NumberFormat, value: number) => {
  const fallback = `~${formatter.format(value)}`;
  if (
    'function' !== typeof formatter.formatRange ||
    'function' !== typeof formatter.formatRangeToParts
  ) {
    return fallback;
  }

  const rangeParts = formatter.formatRangeToParts(value, value);
  // TypeScript's Intl lib does not list the approximatelySign part type yet.
  const signIndex = rangeParts.findIndex(({ type }) => 'approximatelySign' === (type as string));
  if (-1 === signIndex) {
    return fallback;
  }

  const parts = formatter.formatToParts(value).map(({ value: partValue }) => partValue);
  /* A wrongly scaled range may have extra digit groups, so the sign's offset is counted from the
     end it sits at. Everything outside the number (currency, %, spaces) matches on both sides. */
  const isNumberPart = ({ type }: { type: string }) => NUMBER_PART_TYPES.has(type);
  const signIsPrefix = signIndex < rangeParts.findIndex(isNumberPart);
  const anchor = signIsPrefix ? signIndex : parts.length - (rangeParts.length - 1 - signIndex);
  parts.splice(Math.min(Math.max(anchor, 0), parts.length), 0, rangeParts[signIndex]!.value);
  return parts.join('');
};

/* Format a fraction (0.25) as a localized percentage string (25%) */
export const toUIPercentage = (
  locale: string,
  value: number,
  { approximate = false }: { approximate?: boolean } = {},
) => {
  const formatter = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  return approximate ? formatApproximately(formatter, value) : formatter.format(value);
};

export const MAX_RATE_PRECISION = 10;

export const getRatePrecision = (value: number, maxPrecision = MAX_RATE_PRECISION) => {
  const normalized = value.toString().trim();
  if ('' === normalized) {
    return 0;
  }
  const decimalIndex = normalized.indexOf('.');
  if (-1 === decimalIndex) {
    return 0;
  }
  return Math.min(Math.max(normalized.length - decimalIndex - 1, 0), maxPrecision);
};

export const BigMath = {
  abs(x: bigint) {
    return 0n > x ? -x : x;
  },
  sign(x: bigint) {
    if (0n === x) {
      return 0n;
    }
    return 0n > x ? -1n : 1n;
  },
  pow(base: bigint, exponent: bigint) {
    return base ** exponent;
  },
  min(...values: bigint[]) {
    if (0 === values.length) {
      return 0n;
    } else {
      let value = values[0]!;
      for (const v of values) {
        if (v < value) {
          value = v;
        }
      }
      return value;
    }
  },
  max(...values: bigint[]) {
    if (0 === values.length) {
      return 0n;
    } else {
      let value = values[0]!;
      for (const v of values) {
        if (v > value) {
          value = v;
        }
      }
      return value;
    }
  },
  gcd(a: bigint, b: bigint): bigint {
    if (b === 0n) {
      return BigMath.abs(a);
    }
    return BigMath.gcd(b, a % b);
  },
  roundDiv(x: bigint, y: bigint) {
    if (0n === y) {
      throw new Error('Division by zero');
    }
    const absRemainderDoubled = (BigMath.abs(x) % BigMath.abs(y)) * 2n;
    const q = x / y;
    return (
      q +
      (absRemainderDoubled < BigMath.abs(y) ||
      (absRemainderDoubled === BigMath.abs(y) && q % 2n === 0n)
        ? 0n
        : x > 0n === y > 0n
          ? 1n
          : -1n)
    );
  },
};

export const bigIntReplacer = (key: string, value: any): any =>
  typeof value === 'bigint' ? value.toString() : value;
