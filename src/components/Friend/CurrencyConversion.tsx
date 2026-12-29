import React, { type ReactNode, useCallback, useMemo, useState } from 'react';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { api } from '~/utils/api';
import { MAX_RATE_PRECISION, currencyConversion, getRatePrecision } from '~/utils/numbers';

import { toast } from 'sonner';
import { type CurrencyCode, isCurrencyCode } from '~/lib/currency';
import { useAddExpenseStore } from '~/store/addStore';
import { CurrencyPicker } from '../AddExpense/CurrencyPicker';
import { DateSelector } from '../AddExpense/DateSelector';
import { Button } from '../ui/button';
import { CurrencyInput } from '../ui/currency-input';
import { AppDrawer } from '../ui/drawer';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

export interface CurrencyConversionData {
  from: CurrencyCode;
  to: CurrencyCode;
  amount: bigint;
  rate: number;
}

interface CurrencyConversionInputs {
  amount: bigint;
  currency: string;
  editingRate?: number;
  editingTargetCurrency?: string;
  /** Skips the rate lookup while the form is not shown. */
  enabled?: boolean;
  /** Resets the form when it changes, even if the other inputs stay the same. */
  resetKey?: string;
}

/** State and handlers for a currency conversion form, independent of where it is rendered. */
export const useCurrencyConversionForm = ({
  amount,
  currency,
  editingRate,
  editingTargetCurrency,
  enabled = true,
  resetKey,
}: CurrencyConversionInputs) => {
  const { getCurrencyHelpersCached } = useTranslationWithUtils();

  const { toUIString, toSafeBigInt } = getCurrencyHelpersCached(currency);

  const [amountStr, setAmountStr] = useState(() => toUIString(amount, false, true));
  const [rate, setRate] = useState(() =>
    editingRate ? editingRate.toFixed(getRatePrecision(editingRate)) : '',
  );
  const preferredCurrency = useAddExpenseStore((state) => state.currency);
  const { setCurrency } = useAddExpenseStore((state) => state.actions);
  const [targetCurrency, setTargetCurrency] = useState<CurrencyCode>(() =>
    editingTargetCurrency && isCurrencyCode(editingTargetCurrency)
      ? editingTargetCurrency
      : preferredCurrency,
  );
  const [rateDate, setRateDate] = useState<Date>(() => new Date());
  const [dateDisabledAfter] = useState<Date>(() => new Date());
  const getCurrencyRate = api.expense.getCurrencyRate.useQuery(
    { from: currency, to: targetCurrency, date: rateDate },
    { enabled: enabled && currency !== targetCurrency },
  );

  const { toUIString: toUITargetString } = getCurrencyHelpersCached(targetCurrency);
  const [isTypingTarget, setIsTypingTarget] = useState(false);

  const [previousInputs, setPreviousInputs] = useState({
    amount,
    editingRate,
    editingTargetCurrency,
    currency,
    toUIString,
    resetKey,
  });
  if (
    previousInputs.amount !== amount ||
    previousInputs.editingRate !== editingRate ||
    previousInputs.editingTargetCurrency !== editingTargetCurrency ||
    previousInputs.currency !== currency ||
    previousInputs.toUIString !== toUIString ||
    previousInputs.resetKey !== resetKey
  ) {
    setPreviousInputs({
      amount,
      editingRate,
      editingTargetCurrency,
      currency,
      toUIString,
      resetKey,
    });
    setAmountStr(toUIString(amount, false, true));
    setIsTypingTarget(false);
    if (editingRate) {
      const precision = getRatePrecision(editingRate);
      setRate(editingRate.toFixed(precision));
    } else if (getCurrencyRate.data?.rate) {
      // The rate query may already be cached for this pair, so its data will not change again.
      setRate(getCurrencyRate.data.rate.toFixed(getRatePrecision(getCurrencyRate.data.rate)));
    } else {
      setRate('');
    }
    if (editingTargetCurrency && isCurrencyCode(editingTargetCurrency)) {
      setTargetCurrency(editingTargetCurrency);
    }
  }

  const [previousPending, setPreviousPending] = useState(getCurrencyRate.isPending);
  if (previousPending !== getCurrencyRate.isPending) {
    setPreviousPending(getCurrencyRate.isPending);
    if (getCurrencyRate.isPending) {
      setRate('');
    }
  }

  const [previousRateData, setPreviousRateData] = useState<typeof getCurrencyRate.data>(undefined);
  if (previousRateData !== getCurrencyRate.data) {
    setPreviousRateData(getCurrencyRate.data);
    if (getCurrencyRate.data?.rate) {
      const precision = getRatePrecision(getCurrencyRate.data.rate);
      setRate(getCurrencyRate.data.rate.toFixed(precision));
    }
  }

  const dateDisabled = useMemo(() => ({ after: dateDisabledAfter }), [dateDisabledAfter]);

  const targetAmountStr = useMemo(() => {
    if (!isCurrencyCode(currency) || !isCurrencyCode(targetCurrency)) {
      return '';
    }
    const targetAmount = currencyConversion({
      from: currency,
      to: targetCurrency,
      amount: toSafeBigInt(amountStr),
      rate: Number(rate),
    });
    // The target field is recomputed from the source on every keystroke typed into it.
    return toUITargetString(targetAmount, false, true, { trimTrailingZeros: isTypingTarget });
  }, [currency, targetCurrency, toSafeBigInt, amountStr, rate, toUITargetString, isTypingTarget]);

  const onUpdateAmount = useCallback(
    ({ strValue }: { strValue?: string; bigIntValue?: bigint }) => {
      if (strValue !== undefined) {
        setAmountStr(strValue);
      }
    },
    [setAmountStr],
  );

  const onChangeRate = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(',', '.');
    // Allow empty while typing
    if (raw === '') {
      setRate('');
      return;
    }
    // Only digits and optional dot
    if (!/^[0-9]*\.?[0-9]*$/.test(raw)) {
      return;
    }
    const [int = '', dec = ''] = raw.split('.');
    const trimmedDec = dec.slice(0, 10);
    const normalized = raw.includes('.') ? `${int}.${trimmedDec}` : int;
    setRate(normalized);
  }, []);

  const onChangeTargetCurrency = useCallback(
    (nextCurrency: CurrencyCode | null) => {
      if (!nextCurrency) {
        return;
      }

      setRate('');
      setTargetCurrency(nextCurrency);
      setCurrency(nextCurrency);
    },
    [setCurrency],
  );

  const onChangeTargetAmount = useCallback(
    ({ bigIntValue }: { strValue?: string; bigIntValue?: bigint }) => {
      // Only typing reports a value; focus and blur report the string alone.
      setIsTypingTarget(bigIntValue !== undefined);
      if (bigIntValue !== undefined && isCurrencyCode(currency)) {
        const convertedAmount = currencyConversion({
          amount: bigIntValue ?? 0n,
          rate: 1 / Number(rate),
          from: targetCurrency,
          to: currency,
        });
        setAmountStr(toUIString(convertedAmount, false, true));
      }
    },
    [rate, toUIString, targetCurrency, currency],
  );

  const ratePrecision = useMemo(() => {
    if (!rate) {
      return 0;
    }
    return getRatePrecision(Number(rate));
  }, [rate]);

  const isValid =
    isCurrencyCode(targetCurrency) &&
    Boolean(amountStr) &&
    Boolean(rate) &&
    Number(rate) > 0 &&
    toSafeBigInt(amountStr) > 0n &&
    getCurrencyHelpersCached(targetCurrency).toSafeBigInt(targetAmountStr) > 0n;

  /** The values to save, or null when the source currency is not a known code. */
  const getSubmitData = useCallback(
    (): CurrencyConversionData | null =>
      isCurrencyCode(currency)
        ? {
            amount: getCurrencyHelpersCached(currency).toSafeBigInt(amountStr),
            rate: Number(rate),
            from: currency,
            to: targetCurrency,
          }
        : null,
    [currency, getCurrencyHelpersCached, amountStr, rate, targetCurrency],
  );

  return {
    currency,
    editingTargetCurrency,
    amountStr,
    rate,
    ratePrecision,
    targetCurrency,
    targetAmountStr,
    rateDate,
    dateDisabled,
    isRatePending: getCurrencyRate.isPending,
    isValid,
    getSubmitData,
    onUpdateAmount,
    onChangeRate,
    onChangeTargetCurrency,
    onChangeTargetAmount,
    setRateDate,
  };
};

export type CurrencyConversionFormState = ReturnType<typeof useCurrencyConversionForm>;

/** The amount, target currency, rate and rate date fields of a conversion. */
export const CurrencyConversionFields: React.FC<{ form: CurrencyConversionFormState }> = ({
  form,
}) => {
  const { t } = useTranslationWithUtils();
  const {
    currency,
    editingTargetCurrency,
    amountStr,
    rate,
    ratePrecision,
    targetCurrency,
    targetAmountStr,
    rateDate,
    dateDisabled,
    isRatePending,
    onUpdateAmount,
    onChangeRate,
    onChangeTargetCurrency,
    onChangeTargetAmount,
    setRateDate,
  } = form;

  return (
    <div className="flex flex-col items-center gap-2 sm:mt-6">
      <div className="w-full">
        <div className="mx-auto grid w-full max-w-3xl grid-cols-1 place-items-center gap-x-4 gap-y-4 sm:grid-cols-3 sm:gap-y-16">
          {/* From amount */}
          <div className="flex w-full max-w-60 items-end gap-2 sm:col-span-2">
            <div className="flex flex-col gap-2">
              <Label className="capitalize">{t('ui.expense.from')}</Label>
              <Button variant="outline" className="text-base" disabled>
                {currency}
              </Button>
            </div>
            <CurrencyInput
              aria-label={t('currency_conversion.amount_aria_label')}
              currency={currency}
              strValue={amountStr}
              hideSymbol
              onValueChange={onUpdateAmount}
            />
          </div>

          <div className="flex w-full max-w-60 items-end gap-2 sm:col-span-2">
            <div className="flex flex-col gap-2">
              <Label className="capitalize">{t('ui.expense.to')}</Label>
              {editingTargetCurrency ? (
                <Button variant="outline" className="text-base" disabled>
                  {editingTargetCurrency}
                </Button>
              ) : (
                <CurrencyPicker
                  className="mx-auto"
                  currentCurrency={targetCurrency}
                  onCurrencyPick={onChangeTargetCurrency}
                />
              )}
            </div>
            <CurrencyInput
              aria-label={t('currency_conversion.converted_amount_aria_label')}
              currency={targetCurrency}
              strValue={targetAmountStr}
              onValueChange={onChangeTargetAmount}
              hideSymbol
              disabled={isRatePending || currency === targetCurrency}
            />
          </div>

          {/* Rate */}
          <div className="flex w-full max-w-60 items-start sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:h-full sm:flex-col sm:justify-between">
            <div className="flex w-1/2 flex-col gap-2 sm:w-full">
              <Label className="capitalize">{t('currency_conversion.rate')}</Label>
              <div className="flex flex-col">
                <Input
                  aria-label={t('currency_conversion.rate')}
                  type="number"
                  step={`0.${'0'.repeat(MAX_RATE_PRECISION - 1)}1`}
                  min={0}
                  value={rate}
                  inputMode="numeric"
                  onChange={onChangeRate}
                  disabled={isRatePending || currency === targetCurrency}
                />
                {currency !== targetCurrency && isRatePending && (
                  <span className="pointer-events-none text-xs text-gray-500">
                    {t('currency_conversion.fetching_rate')}
                  </span>
                )}
                {Boolean(rate) && (
                  <>
                    <span className="pointer-events-none text-xs text-gray-500">
                      1 {currency} = {Number(rate).toFixed(ratePrecision)} {targetCurrency}
                    </span>
                    <span className="pointer-events-none text-xs text-gray-500">
                      1 {targetCurrency} = {(1 / Number(rate)).toFixed(ratePrecision)} {currency}
                    </span>
                  </>
                )}
              </div>
            </div>
            <div className="flex w-1/2 flex-col items-end gap-2 sm:w-full sm:items-start">
              <Label className="capitalize">{t('ui.expense.fetch_rate_date')}</Label>
              <div className="flex h-11 items-center justify-center">
                <DateSelector
                  mode="single"
                  required
                  disabled={dateDisabled}
                  selected={rateDate}
                  onSelect={setRateDate}
                  popoverPortalled={false}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const CurrencyConversion: React.FC<{
  amount: bigint;
  editingRate?: number;
  editingTargetCurrency?: string;
  currency: string;
  children: ReactNode;
  onSubmit: (data: CurrencyConversionData) => Promise<void> | void;
}> = ({ amount, editingRate, editingTargetCurrency, currency, children, onSubmit }) => {
  const { t } = useTranslationWithUtils();
  const form = useCurrencyConversionForm({
    amount,
    currency,
    editingRate,
    editingTargetCurrency,
  });
  const { getSubmitData } = form;

  const onSave = useCallback(async () => {
    try {
      const data = getSubmitData();
      if (!data) {
        toast.error(t('errors.invalid_currency_code', { code: currency }));
        return;
      }

      await onSubmit(data);
      toast.success(t('currency_conversion.success_toast'));
    } catch (error) {
      console.error(error);
      toast.error(t('errors.currency_conversion_error'));
    }
  }, [onSubmit, getSubmitData, currency, t]);

  return (
    <AppDrawer
      trigger={children}
      leftAction={t('actions.back')}
      title={t('currency_conversion.title')}
      className="h-[70vh]"
      actionTitle={t('actions.save')}
      shouldCloseOnAction
      actionOnClick={onSave}
      actionDisabled={!form.isValid}
    >
      <CurrencyConversionFields form={form} />
    </AppDrawer>
  );
};
