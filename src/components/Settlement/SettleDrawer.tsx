import { AlertCircle, Check, Copy, ImagePlus, Landmark, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '~/components/ui/button';
import { CurrencyInput } from '~/components/ui/currency-input';
import { AppDrawer } from '~/components/ui/drawer';
import { Label } from '~/components/ui/label';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { parseCurrencyCode } from '~/lib/currency';
import { useAppStore } from '~/store/appStore';
import { api } from '~/utils/api';
import {
  prepareImageForUpload,
  toImageSrc,
  uploadImage,
  validateUploadSize,
} from '~/utils/imageUpload';

import { SettlementStepper } from './SettlementStepper';

export interface SettleTransferTarget {
  fromUserId: number;
  toUserId: number;
  currency: string;
  owedAmount: bigint;
  pendingAmount: bigint;
  remainingAmount: bigint;
  toUser: {
    id: number;
    name: string | null;
    email: string | null;
    image: string | null;
    bankName: string | null;
    accountTitle: string | null;
    accountNumber: string | null;
  } | null;
}

interface SettleDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId: number;
  transfer: SettleTransferTarget | null;
  isPayeeAlsoTreasurer?: boolean;
}

export const SettleDrawer: React.FC<SettleDrawerProps> = ({
  open,
  onOpenChange,
  groupId,
  transfer,
  isPayeeAlsoTreasurer = false,
}) => {
  const { getCurrencyHelpersCached } = useTranslationWithUtils();
  const maxUploadFileSizeMB = useAppStore((s) => s.maxUploadFileSizeMB);
  const utils = api.useUtils();
  const initiateMutation = api.settlement.initiate.useMutation();

  const currencyCode = parseCurrencyCode(transfer?.currency ?? 'USD');
  const currencyHelper = getCurrencyHelpersCached(currencyCode);
  const maxRemaining = transfer?.remainingAmount ?? 0n;

  const [amountBigInt, setAmountBigInt] = useState<bigint>(maxRemaining);
  const [amountStr, setAmountStr] = useState<string>(
    0n < maxRemaining ? currencyHelper.toUIString(maxRemaining, false, true) : '',
  );
  const [proofFileKey, setProofFileKey] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!transfer) {
    return null;
  }

  const payee = transfer.toUser;
  const payeeName = payee?.name ?? payee?.email ?? `User #${transfer.toUserId}`;
  const hasBankDetails = Boolean(payee?.bankName || payee?.accountTitle || payee?.accountNumber);

  const bankCopyText = [
    payee?.bankName ? `Bank: ${payee.bankName}` : null,
    payee?.accountTitle ? `Account Title: ${payee.accountTitle}` : null,
    payee?.accountNumber ? `Account / IBAN: ${payee.accountNumber}` : null,
  ]
    .filter((line): line is string => null !== line)
    .join('\n');

  const isAmountValid = 0n < amountBigInt && amountBigInt <= maxRemaining;

  const handleCopyBank = async () => {
    if (!bankCopyText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(bankCopyText);
      setCopied(true);
      toast.success('Payee bank details copied');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Could not copy bank details');
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (!selected) {
      return;
    }
    setUploading(true);
    try {
      let prepared = selected;
      try {
        prepared = await prepareImageForUpload(selected, maxUploadFileSizeMB);
      } catch (compressionErr) {
        console.error('Proof image compression failed:', compressionErr);
      }

      if (!validateUploadSize(prepared, maxUploadFileSizeMB)) {
        toast.error(`File must be smaller than ${maxUploadFileSizeMB}MB`);
        return;
      }

      const key = await uploadImage(prepared);
      setProofFileKey(key);
      toast.success('Transfer proof uploaded');
    } catch (error) {
      console.error('Transfer proof upload failed:', error);
      toast.error('Failed to upload transfer proof');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isAmountValid) {
      toast.error('Enter an amount up to the remaining balance');
      return;
    }

    try {
      await initiateMutation.mutateAsync({
        groupId,
        payeeId: transfer.toUserId,
        amount: amountBigInt,
        currency: transfer.currency,
        proofFileKey,
      });
      toast.success('Payment submitted for confirmation');
      await Promise.all([
        utils.settlement.getGroupSettlementPlan.invalidate({ groupId }),
        utils.settlement.listMyQueue.invalidate(),
        utils.group.getGroupDetails.invalidate({ groupId }),
      ]);
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to initiate settlement');
    }
  };

  const handleSetFullRemaining = () => {
    setAmountBigInt(maxRemaining);
    setAmountStr(currencyHelper.toUIString(maxRemaining, false, true));
  };

  return (
    <AppDrawer
      open={open}
      onOpenChange={onOpenChange}
      trigger={<span className="hidden" />}
      title={`Settle with ${payeeName}`}
      dialogClassName="sm:max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-5 pb-4">
        {/* 3-step visual workflow */}
        <div className="liquid-row space-y-2 rounded-2xl p-3.5">
          <SettlementStepper compact />
          <p className="text-[11px] text-slate-400">
            {isPayeeAlsoTreasurer
              ? 'Payee is also the treasurer — once they confirm receipt, this settlement closes automatically.'
              : 'Balances update only after the Pay-To recipient confirms receipt and the treasurer gives final approval.'}
          </p>
        </div>

        {/* Payee Bank Details */}
        <div className="space-y-2">
          <Label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
            <Landmark className="h-3.5 w-3.5 text-sky-400" />
            Payee Bank / Wallet Details
          </Label>
          {hasBankDetails ? (
            <div className="liquid-row flex items-center justify-between gap-3 rounded-2xl p-3.5">
              <div className="min-w-0 space-y-0.5 text-xs">
                <div className="font-semibold text-slate-100">
                  {payee?.bankName ?? 'Bank / Wallet'}
                  {payee?.accountTitle ? (
                    <span className="font-normal text-slate-400"> · {payee.accountTitle}</span>
                  ) : null}
                </div>
                {payee?.accountNumber ? (
                  <div className="truncate font-mono text-sm text-sky-300">
                    {payee.accountNumber}
                  </div>
                ) : null}
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCopyBank}
                className="shrink-0 gap-1.5"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          ) : (
            <div className="liquid-row flex items-start gap-2.5 rounded-2xl p-3.5 text-xs text-slate-400">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>
                {payeeName} hasn&apos;t added bank details yet. You can still pay them in cash or
                ask them to add payout details on their Account page.
              </span>
            </div>
          )}
        </div>

        {/* Amount (strict BigInt minor units) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <Label htmlFor="settle-amount" className="font-medium text-slate-300">
              Amount ({transfer.currency})
            </Label>
            <button
              type="button"
              onClick={handleSetFullRemaining}
              className="font-medium text-sky-300 hover:underline"
            >
              Remaining: {currencyHelper.toUIString(maxRemaining)}
            </button>
          </div>
          <CurrencyInput
            id="settle-amount"
            currency={currencyCode}
            strValue={amountStr}
            onValueChange={({ strValue, bigIntValue }) => {
              if (undefined !== strValue) {
                setAmountStr(strValue);
              }
              if (undefined !== bigIntValue) {
                setAmountBigInt(bigIntValue);
              }
            }}
            placeholder="0.00"
          />
          {!isAmountValid && 0n < amountBigInt ? (
            <p className="text-xs text-rose-400">
              Amount cannot exceed remaining balance ({currencyHelper.toUIString(maxRemaining)}).
            </p>
          ) : null}
        </div>

        {/* Optional Transfer Proof Upload */}
        <div className="space-y-2">
          <Label className="text-xs font-medium text-slate-300">
            Transfer Proof Screenshot (Optional)
          </Label>
          {proofFileKey ? (
            <div className="liquid-row flex items-center justify-between gap-3 rounded-2xl p-3">
              <div className="flex items-center gap-3">
                {/* oxlint-disable-next-line next/no-img-element */}
                <img
                  src={toImageSrc(proofFileKey)}
                  alt="Transfer proof preview"
                  className="h-12 w-12 rounded-xl object-cover"
                />
                <span className="text-xs font-medium text-emerald-300">Proof attached</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-slate-400 hover:text-rose-400"
                onClick={() => setProofFileKey(null)}
                aria-label="Remove proof"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <label
              htmlFor="settlement-proof-upload"
              className="liquid-row flex cursor-pointer items-center justify-center gap-2 rounded-2xl border-dashed px-4 py-4 text-xs font-medium text-slate-300"
            >
              <ImagePlus className="h-4 w-4 text-sky-400" />
              {uploading ? 'Uploading screenshot...' : 'Upload transfer screenshot (optional)'}
              <input
                id="settlement-proof-upload"
                type="file"
                accept="image/*"
                className="hidden"
                disabled={uploading}
                onChange={handleFileChange}
              />
            </label>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!isAmountValid || uploading || initiateMutation.isPending}
            loading={initiateMutation.isPending || uploading}
          >
            Submit Payment
          </Button>
        </div>
      </form>
    </AppDrawer>
  );
};
