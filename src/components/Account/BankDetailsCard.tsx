import { Check, Copy, Landmark } from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '~/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { api } from '~/utils/api';

interface BankDetailsCardProps {
  initialBankName?: string | null;
  initialAccountTitle?: string | null;
  initialAccountNumber?: string | null;
}

export const BankDetailsCard: React.FC<BankDetailsCardProps> = ({
  initialBankName,
  initialAccountTitle,
  initialAccountNumber,
}) => {
  const utils = api.useUtils();
  const updateBankDetails = api.user.updateBankDetails.useMutation();

  const [bankNameDraft, setBankNameDraft] = useState<string | null>(null);
  const [accountTitleDraft, setAccountTitleDraft] = useState<string | null>(null);
  const [accountNumberDraft, setAccountNumberDraft] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [copied, setCopied] = useState(false);

  const bankName = bankNameDraft ?? initialBankName ?? '';
  const accountTitle = accountTitleDraft ?? initialAccountTitle ?? '';
  const accountNumber = accountNumberDraft ?? initialAccountNumber ?? '';

  const trimmedBankName = bankName.trim();
  const trimmedAccountTitle = accountTitle.trim();
  const trimmedAccountNumber = accountNumber.trim();

  const hasChanges =
    trimmedBankName !== (initialBankName ?? '').trim() ||
    trimmedAccountTitle !== (initialAccountTitle ?? '').trim() ||
    trimmedAccountNumber !== (initialAccountNumber ?? '').trim();

  const hasPreview =
    '' !== trimmedBankName || '' !== trimmedAccountTitle || '' !== trimmedAccountNumber;

  const formattedCopyText = [
    trimmedBankName ? `Bank: ${trimmedBankName}` : null,
    trimmedAccountTitle ? `Account Title: ${trimmedAccountTitle}` : null,
    trimmedAccountNumber ? `Account / IBAN: ${trimmedAccountNumber}` : null,
  ]
    .filter((line): line is string => null !== line)
    .join('\n');

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      await updateBankDetails.mutateAsync({
        bankName: trimmedBankName || null,
        accountTitle: trimmedAccountTitle || null,
        accountNumber: trimmedAccountNumber || null,
      });
      setBankNameDraft(null);
      setAccountTitleDraft(null);
      setAccountNumberDraft(null);
      setSavedFeedback(true);
      toast.success('Bank details saved');
      utils.user.me.invalidate().catch(console.error);
      window.setTimeout(() => setSavedFeedback(false), 2000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save bank details');
    }
  };

  const handleCopy = async () => {
    if (!formattedCopyText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(formattedCopyText);
      setCopied(true);
      toast.success('Bank details copied');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Could not copy to clipboard');
    }
  };

  return (
    <Card className="mt-6">
      <CardHeader className="pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-sky-400/25 bg-sky-400/15 text-sky-300">
            <Landmark className="h-5 w-5" />
          </div>
          <div>
            <CardTitle>Payment / Bank Details</CardTitle>
            <CardDescription className="mt-1 text-xs">
              Shared with group members during settlement when you receive payments.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="bank-name" className="text-xs font-medium text-slate-300">
              Bank or Wallet Name
            </Label>
            <Input
              id="bank-name"
              value={bankName}
              onChange={(e) => setBankNameDraft(e.target.value)}
              placeholder="e.g. Meezan Bank, SadaPay, JazzCash"
              maxLength={120}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="account-title" className="text-xs font-medium text-slate-300">
                Account Title
              </Label>
              <Input
                id="account-title"
                value={accountTitle}
                onChange={(e) => setAccountTitleDraft(e.target.value)}
                placeholder="Full name on account"
                maxLength={120}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="account-number" className="text-xs font-medium text-slate-300">
                Account Number / IBAN
              </Label>
              <Input
                id="account-number"
                value={accountNumber}
                onChange={(e) => setAccountNumberDraft(e.target.value)}
                placeholder="PK00 MEZN 0000 ... or 03XX-XXXXXXX"
                maxLength={64}
              />
            </div>
          </div>

          {hasPreview ? (
            <div className="liquid-row flex items-center justify-between gap-3 rounded-2xl px-4 py-3">
              <div className="min-w-0 space-y-0.5 text-xs">
                <div className="font-medium text-slate-200">
                  {trimmedBankName || 'Bank / Wallet'}
                  {trimmedAccountTitle ? (
                    <span className="text-slate-400"> · {trimmedAccountTitle}</span>
                  ) : null}
                </div>
                {trimmedAccountNumber ? (
                  <div className="truncate font-mono text-sm text-sky-300">
                    {trimmedAccountNumber}
                  </div>
                ) : null}
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCopy}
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
          ) : null}

          <div className="flex items-center justify-end gap-3 pt-1">
            {savedFeedback ? (
              <span className="flex items-center gap-1 text-xs font-medium text-emerald-400">
                <Check className="h-3.5 w-3.5" />
                Saved
              </span>
            ) : null}
            <Button
              type="submit"
              disabled={!hasChanges || updateBankDetails.isPending}
              loading={updateBankDetails.isPending}
            >
              Save Bank Details
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
};
