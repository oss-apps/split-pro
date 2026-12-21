import { ChevronDown, Trash2, Users } from 'lucide-react';
import { useRef, useState } from 'react';

import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { allocateReceiptItems, formatReceiptAmount, parseReceiptAmount } from '~/lib/receiptSplit';
import { useAddExpenseStore } from '~/store/addStore';
import { MAX_RECEIPT_ITEMS, type ReceiptFields } from '~/types/receipt';

import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Input } from '../ui/input';

interface ReceiptRow {
  id: number;
  name: string;
  price: string;
  assignees: number[];
}

export const ReceiptReview = ({
  receipt,
  photoUrl,
  applying,
  onApply,
}: {
  receipt?: ReceiptFields | null;
  photoUrl: string;
  applying: boolean;
  onApply: (description: string, total: bigint | null, shares?: Record<number, bigint>) => void;
}) => {
  const { t, displayName, getCurrencyHelpersCached } = useTranslationWithUtils();
  const currency = useAddExpenseStore((s) => s.currency);
  const participants = useAddExpenseStore((s) => s.participants);
  const payerId = useAddExpenseStore((s) => s.paidBy?.id);
  const currentDescription = useAddExpenseStore((s) => s.description);
  const currentAmount = useAddExpenseStore((s) => s.amount);
  const isNegative = useAddExpenseStore((s) => s.isNegative);
  const { decimalDigits, decimalSeparator, toUIString } = getCurrencyHelpersCached(currency);
  const parse = (value: string) => parseReceiptAmount(value, decimalDigits, decimalSeparator);
  const localize = (value?: string | null) => value?.replace('.', decimalSeparator) ?? '';
  const [description, setDescription] = useState(receipt?.description ?? currentDescription);
  const [total, setTotal] = useState(
    localize(receipt?.total) ||
      (0n < currentAmount && !isNegative
        ? formatReceiptAmount(currentAmount, decimalDigits, decimalSeparator)
        : ''),
  );
  const [rows, setRows] = useState<ReceiptRow[]>(() =>
    (receipt?.items ?? []).map(({ name, amount }, id) => ({
      id,
      name,
      price: localize(amount),
      assignees: [],
    })),
  );
  const [showItems, setShowItems] = useState(false);
  const nextId = useRef(rows.length);

  const participantIds = participants.map(({ id }) => id);
  const totalAmount = parse(total);
  const validTotal = null !== totalAmount && 0n < totalAmount;
  const pricedRows = rows.flatMap(({ price, assignees, name }) => {
    const amount = parse(price);
    return null !== amount && name.trim() ? [{ amount, assignees }] : [];
  });
  const itemTotal = pricedRows.reduce((sum, { amount }) => sum + amount, 0n);
  const difference = null !== totalAmount ? totalAmount - itemTotal : null;
  const shares = allocateReceiptItems(pricedRows, participantIds);
  const sharesTotal = Object.values(shares).reduce((sum, amount) => sum + amount, 0n);
  const hasNegativeShare = Object.values(shares).some((amount) => 0n > amount);
  const hasOtherShare = participantIds.some((id) => id !== payerId && 0n < (shares[id] ?? 0n));
  const allRowsValid = rows.length > 0 && rows.length === pricedRows.length;
  const reconciled = validTotal && allRowsValid && 0n === difference && sharesTotal === totalAmount;
  const canApplySplit = reconciled && !hasNegativeShare && hasOtherShare && participants.length > 1;

  const updateRow = (id: number, patch: Partial<Omit<ReceiptRow, 'id'>>) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };
  const addRow = (name = '', price = '') => {
    const id = nextId.current++;
    setRows((current) => [...current, { id, name, price, assignees: [] }]);
  };

  return (
    <>
      <DialogHeader className="pr-7">
        <DialogTitle>
          {t(showItems ? 'receipt_import.items_title' : 'receipt_import.review_title')}
        </DialogTitle>
        <DialogDescription aria-live="polite">
          {t(
            applying
              ? 'receipt_import.attaching'
              : showItems
                ? 'receipt_import.items_hint'
                : receipt
                  ? 'receipt_import.review_hint'
                  : 'receipt_import.manual_hint',
          )}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-1" inert={applying}>
        <details className="group text-sm">
          <summary className="focus-visible:ring-ring flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-sm focus-visible:ring-2 focus-visible:outline-hidden [&::-webkit-details-marker]:hidden">
            {t('receipt_import.view_photo')}
            <ChevronDown
              aria-hidden="true"
              className="text-muted-foreground size-4 shrink-0 group-open:rotate-180"
            />
          </summary>
          {/* oxlint-disable-next-line next/no-img-element -- Local object URL. */}
          <img
            src={photoUrl}
            alt={t('receipt_import.photo')}
            className="mx-auto mt-2 max-h-64 max-w-full object-contain"
          />
        </details>
        {!showItems ? (
          <>
            <label className="flex flex-col gap-1 text-sm">
              {t('receipt_import.merchant')}
              <Input
                value={description}
                maxLength={160}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {t('receipt_import.total', { currency })}
              <Input
                value={total}
                inputMode="decimal"
                maxLength={18}
                aria-invalid={Boolean(total) && !validTotal}
                onChange={(e) => setTotal(e.target.value)}
              />
            </label>
          </>
        ) : (
          <>
            {rows.map(({ id, name, price, assignees }, index) => (
              <div key={id} className="flex flex-col gap-2 rounded-md border p-2">
                <div className="grid grid-cols-[minmax(0,1fr)_6rem_auto] items-center gap-2">
                  <Input
                    aria-label={t('receipt_import.item_name', { number: index + 1 })}
                    placeholder={t('receipt_import.item_placeholder')}
                    value={name}
                    maxLength={160}
                    onChange={(e) => updateRow(id, { name: e.target.value })}
                  />
                  <Input
                    aria-label={t('receipt_import.item_amount', { number: index + 1 })}
                    placeholder={currency}
                    inputMode="decimal"
                    value={price}
                    maxLength={18}
                    aria-invalid={null === parse(price)}
                    onChange={(e) => updateRow(id, { price: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-9"
                    aria-label={t('receipt_import.remove_item', { number: index + 1 })}
                    onClick={() => setRows((current) => current.filter((row) => row.id !== id))}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </div>
                <details className="group min-w-0 text-sm">
                  <summary className="focus-visible:ring-ring flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-sm focus-visible:ring-2 focus-visible:outline-hidden [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 wrap-anywhere">
                      {t('receipt_import.assigned_to', {
                        names: assignees.length
                          ? participants
                              .filter((p) => assignees.includes(p.id))
                              .map(displayName)
                              .join(', ')
                          : t('receipt_import.everyone'),
                      })}
                    </span>
                    <span className="text-muted-foreground flex shrink-0 items-center gap-1">
                      <span className="group-open:hidden">
                        {t('receipt_import.edit_assignment')}
                      </span>
                      <span className="hidden group-open:inline">{t('actions.close')}</span>
                      <Users aria-hidden="true" className="size-4" />
                    </span>
                  </summary>
                  <div className="mt-2 flex flex-wrap gap-3">
                    {participants.map((participant) => (
                      <label key={participant.id} className="flex items-center gap-2 py-1">
                        <Checkbox
                          checked={assignees.includes(participant.id)}
                          onCheckedChange={(checked) =>
                            updateRow(id, {
                              assignees:
                                true === checked
                                  ? [...assignees, participant.id]
                                  : assignees.filter((otherId) => otherId !== participant.id),
                            })
                          }
                        />
                        {displayName(participant)}
                      </label>
                    ))}
                  </div>
                </details>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              disabled={rows.length >= MAX_RECEIPT_ITEMS}
              onClick={() => addRow()}
            >
              {t('receipt_import.add_item')}
            </Button>
          </>
        )}
      </div>
      {showItems && (
        <div className="flex flex-col gap-2 border-t pt-3 text-sm" role="status">
          {null === difference || !validTotal
            ? t('receipt_import.enter_total')
            : t('receipt_import.difference', {
                items: toUIString(itemTotal, true),
                total: toUIString(totalAmount),
                difference: toUIString(difference, true),
              })}
          {hasNegativeShare && <p>{t('receipt_import.negative_share')}</p>}
          {reconciled && !hasNegativeShare && !hasOtherShare && (
            <p>{t('receipt_import.payer_only')}</p>
          )}
          {validTotal && allRowsValid && null !== difference && 0n !== difference && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={applying || rows.length >= MAX_RECEIPT_ITEMS}
              onClick={() =>
                addRow(
                  t('receipt_import.adjustment'),
                  formatReceiptAmount(difference, decimalDigits, decimalSeparator),
                )
              }
            >
              {t('receipt_import.add_adjustment')}
            </Button>
          )}
        </div>
      )}
      <DialogFooter>
        {showItems ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={applying}
              onClick={() => setShowItems(false)}
            >
              {t('actions.back')}
            </Button>
            <Button
              type="button"
              disabled={applying || !canApplySplit}
              loading={applying}
              aria-label={t('receipt_import.apply_split')}
              onClick={() => onApply(description, totalAmount, shares)}
            >
              {t('receipt_import.apply_split')}
            </Button>
          </>
        ) : (
          <>
            {participants.length > 1 && (
              <Button
                type="button"
                variant="outline"
                disabled={applying}
                onClick={() => setShowItems(true)}
              >
                {t('receipt_import.split_items')}
              </Button>
            )}
            <Button
              type="button"
              disabled={applying || (Boolean(total.trim()) && !validTotal)}
              loading={applying}
              aria-label={t('receipt_import.apply_receipt')}
              onClick={() => onApply(description, totalAmount)}
            >
              {t('receipt_import.apply_receipt')}
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
};
