import { Calculator } from 'lucide-react';
import React from 'react';

import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { cn } from '~/lib/utils';
import { isExpression } from '~/utils/expression';

import { Button } from './button';
import { Input, type InputProps } from './input';

const CurrencyInput: React.FC<
  Omit<InputProps, 'type' | 'inputMode' | 'ref'> & {
    currency: string;
    strValue: string;
    onValueChange: (v: { strValue?: string; bigIntValue?: bigint }) => void;
    allowExpressions?: boolean;
    allowNegative?: boolean;
    hideSymbol?: boolean;
  }
> = ({
  className,
  currency,
  allowExpressions = false,
  allowNegative,
  strValue,
  onValueChange,
  hideSymbol,
  rightIcon,
  ...props
}) => {
  const { t, getCurrencyHelpersCached } = useTranslationWithUtils(undefined);
  const {
    format,
    parseToCleanString,
    toSafeBigInt,
    evaluateExpressionInput,
    hasDuplicateDecimalSeparator,
    removeValidGroupingSeparators,
    sanitizeInput,
  } = getCurrencyHelpersCached(currency);
  const hasDuplicateDecimal = hasDuplicateDecimalSeparator(strValue);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const isSwitchingKeyboard = React.useRef(false);
  const hideTimer = React.useRef<number>(undefined);
  const [isFocused, setIsFocused] = React.useState(false);
  const [expressionKeyboard, setExpressionKeyboard] = React.useState(false);

  // Plain amounts are the common case, so default to the numeric keypad. Operators need the
  // text keyboard, which the toggle enables (and which stays on while the value is an expression).
  const hasExpression = allowExpressions && isExpression(strValue);
  const useTextKeyboard = hasExpression || (allowExpressions && expressionKeyboard);
  const showToggle = allowExpressions && isFocused;

  const cancelHide = () => window.clearTimeout(hideTimer.current);

  // Hiding right away on blur would unmount the toggle before its click: iOS can blur the input on
  // a tap and often reports no relatedTarget. A timeout runs after the events of that tap, and unlike
  // an animation frame it does not depend on rendering.
  const scheduleHide = () => {
    cancelHide();
    hideTimer.current = window.setTimeout(() => {
      const { activeElement } = document;
      if (activeElement !== inputRef.current && activeElement !== toggleRef.current) {
        setIsFocused(false);
      }
    }, 0);
  };

  React.useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  const toggleExpressionKeyboard = () => {
    const input = inputRef.current;
    if (!input || hasExpression) {
      return;
    }

    const next = !expressionKeyboard;
    // An open keyboard only picks up a new inputMode when the field is focused again, and it only
    // reopens for a focus inside the tap, so update the DOM directly instead of after a re-render.
    input.inputMode = next ? 'text' : 'decimal';
    // If the tap already blurred the field, let onFocus run as usual to undo the blur formatting
    isSwitchingKeyboard.current = document.activeElement === input;
    input.blur();
    input.focus();
    isSwitchingKeyboard.current = false;
    setExpressionKeyboard(next);
  };

  // The wrapper stays around `rightIcon` even without the toggle, so that focus changes never
  // remount the caller's element (which would swallow a tap on it).
  const adornment =
    allowExpressions && (showToggle || rightIcon) ? (
      <span className="flex items-center gap-1">
        {showToggle && (
          <Button
            ref={toggleRef}
            type="button"
            size="icon"
            variant="secondary"
            className={cn('hidden size-8 pointer-coarse:inline-flex', {
              'text-primary': useTextKeyboard,
            })}
            aria-label={t('expense_details.add_expense_details.expression_keyboard')}
            title={t('expense_details.add_expense_details.expression_keyboard')}
            aria-pressed={useTextKeyboard}
            aria-disabled={hasExpression}
            // Keeps focus (and the open keyboard) in the input while tapping the button
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleExpressionKeyboard}
            onFocus={cancelHide}
            onBlur={scheduleHide}
          >
            <Calculator className="size-4" />
          </Button>
        )}
        {rightIcon}
      </span>
    ) : (
      rightIcon
    );

  return (
    <Input
      ref={inputRef}
      className={cn(
        'text-lg placeholder:text-sm',
        allowExpressions && {
          'pr-12': rightIcon,
          'pointer-coarse:pr-12': showToggle && !rightIcon,
          'pointer-coarse:pr-22': showToggle && rightIcon,
        },
        className,
      )}
      inputMode={useTextKeyboard ? 'text' : 'decimal'}
      rightIcon={adornment}
      value={strValue}
      onFocus={() => {
        cancelHide();
        if (isSwitchingKeyboard.current) {
          return;
        }

        setIsFocused(true);
        if (!allowExpressions || (!isExpression(strValue) && !hasDuplicateDecimal)) {
          onValueChange({ strValue: parseToCleanString(strValue, allowNegative) });
        }
      }}
      onBlur={() => {
        if (isSwitchingKeyboard.current) {
          return;
        }

        scheduleHide();
        if (allowExpressions && (isExpression(strValue) || hasDuplicateDecimal)) {
          return;
        }

        const formattedValue = format(strValue, { signed: allowNegative, hideSymbol });
        return onValueChange({ strValue: formattedValue });
      }}
      onChange={(e) => {
        const rawValue = e.target.value;
        const normalizedValue = allowExpressions
          ? removeValidGroupingSeparators(rawValue)
          : rawValue;
        if (allowExpressions && hasDuplicateDecimalSeparator(normalizedValue)) {
          return onValueChange({ strValue: normalizedValue, bigIntValue: 0n });
        }
        if (allowExpressions && isExpression(normalizedValue)) {
          return onValueChange(evaluateExpressionInput(normalizedValue));
        }

        const strValue = sanitizeInput(normalizedValue, allowNegative, true);
        const bigIntValue = toSafeBigInt(strValue, allowNegative);
        onValueChange({ strValue, bigIntValue });
      }}
      {...props}
    />
  );
};

CurrencyInput.displayName = 'CurrencyInput';

export { CurrencyInput };
