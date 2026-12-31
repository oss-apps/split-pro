import { SplitType } from '@prisma/client';
import { ScanLine } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { useAddExpenseStore } from '~/store/addStore';
import { useAppStore } from '~/store/appStore';
import { type ReceiptFields } from '~/types/receipt';
import {
  importReceipt,
  prepareImageForUpload,
  uploadImage,
  validateUploadSize,
} from '~/utils/imageUpload';

import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { ReceiptReview } from './ReceiptReview';

type ScanState = 'confirm' | 'scanning' | 'busy' | 'failed' | { receipt: ReceiptFields | null };

const scanMessages = {
  confirm: { title: 'receipt_import.action', hint: 'receipt_import.scan_disclosure' },
  scanning: { title: 'receipt_import.scanning', hint: 'receipt_import.scan_hint' },
  busy: { title: 'receipt_import.scanner_busy', hint: 'receipt_import.busy_hint' },
  failed: { title: 'receipt_import.scan_failed', hint: 'receipt_import.failure_hint' },
} as const;

export const ImportReceipt = ({
  onAmount,
}: {
  onAmount: (value: { strValue: string; bigIntValue: bigint }) => void;
}) => {
  const { t, getCurrencyHelpersCached } = useTranslationWithUtils();
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const activeUpload = useRef<AbortController>(null);
  const photoUrl = useRef<string>(null);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [scanState, setScanState] = useState<ScanState>('confirm');
  const [applying, setApplying] = useState(false);
  const busy = useAddExpenseStore((s) => Boolean(s.fileUpload));
  const { startFileUpload, finishFileUpload } = useAddExpenseStore((s) => s.actions);
  const maxSize = useAppStore((s) => s.maxUploadFileSizeMB);

  const releasePhoto = useCallback(() => {
    if (activeUpload.current) {
      activeUpload.current.abort();
      finishFileUpload(activeUpload.current);
      activeUpload.current = null;
    }
    if (photoUrl.current) {
      URL.revokeObjectURL(photoUrl.current);
      photoUrl.current = null;
    }
  }, [finishFileUpload]);

  useEffect(() => releasePhoto, [releasePhoto]);

  const closeReview = () => {
    releasePhoto();
    setPhoto(null);
    setScanState('confirm');
  };

  const handleFile = async (input: HTMLInputElement) => {
    let file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }

    const upload = startFileUpload();
    if (!upload) {
      return;
    }
    activeUpload.current = upload;

    try {
      if (!validateUploadSize(file, maxSize)) {
        file = await prepareImageForUpload(file, maxSize);
      }
      if (upload.signal.aborted) {
        return;
      }
      if (!validateUploadSize(file, maxSize)) {
        toast.error(t('errors.less_than', { size: maxSize }));
        closeReview();
        return;
      }

      photoUrl.current = URL.createObjectURL(file);
      setPhoto({ file, url: photoUrl.current });
    } catch {
      if (!upload.signal.aborted) {
        toast.error(t('errors.uploading_error'));
        closeReview();
      }
    }
  };

  const scanPhoto = async () => {
    const upload = activeUpload.current;
    if (!photo || !upload || upload.signal.aborted || 'scanning' === scanState) {
      return;
    }

    setScanState('scanning');
    try {
      const signal = AbortSignal.any([upload.signal, AbortSignal.timeout(90_000)]);
      const receipt = await importReceipt(photo.file, signal);
      if (upload.signal.aborted) {
        return;
      }
      if ('busy' === receipt) {
        setScanState('busy');
        return;
      }
      setScanState(
        receipt && (receipt.description || receipt.total || receipt.items?.length)
          ? { receipt }
          : 'failed',
      );
    } catch {
      if (!upload.signal.aborted) {
        setScanState('failed');
      }
    }
  };

  const applyReceipt = async (
    description: string,
    total: bigint | null,
    shares?: Record<number, bigint>,
  ) => {
    const upload = activeUpload.current;
    if (!photo || !upload || upload.signal.aborted || applying) {
      return;
    }

    setApplying(true);
    try {
      const signal = AbortSignal.any([upload.signal, AbortSignal.timeout(90_000)]);
      const key = await uploadImage(photo.file, signal);
      if (upload.signal.aborted) {
        return;
      }

      const { actions, currency } = useAddExpenseStore.getState();
      actions.setFileKey(key);
      actions.setDescription(description.trim());
      if (null !== total) {
        const { toUIString } = getCurrencyHelpersCached(currency);
        onAmount({ strValue: toUIString(total, false, true), bigIntValue: total });
      }
      if (shares) {
        actions.applySplitPreset(SplitType.EXACT, shares);
      }
      closeReview();
    } catch {
      if (!upload.signal.aborted) {
        toast.error(t('errors.uploading_error'));
      }
    } finally {
      setApplying(false);
    }
  };

  const scanning = 'scanning' === scanState;

  return (
    <>
      {!photo && (
        <Button
          ref={buttonRef}
          type="button"
          size="icon"
          variant="ghost"
          className="text-muted-foreground"
          aria-label={t('receipt_import.action')}
          title={t('receipt_import.action')}
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          <ScanLine aria-hidden="true" className="size-6" />
        </Button>
      )}
      <input
        ref={inputRef}
        aria-label={t('receipt_import.action')}
        type="file"
        accept="image/*"
        hidden
        disabled={busy}
        onChange={(event) => void handleFile(event.currentTarget)}
      />
      <Dialog open={Boolean(photo)} onOpenChange={(open) => !open && !applying && closeReview()}>
        <DialogContent
          className="flex max-h-[calc(100dvh-2rem)] flex-col"
          showCloseButton={!applying}
          onEscapeKeyDown={(event) => {
            if (applying) {
              event.preventDefault();
            }
          }}
          onInteractOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            buttonRef.current?.focus();
          }}
        >
          {photo &&
            ('object' === typeof scanState ? (
              <ReceiptReview
                receipt={scanState.receipt}
                photoUrl={photo.url}
                applying={applying}
                onApply={(description, total, shares) =>
                  void applyReceipt(description, total, shares)
                }
              />
            ) : (
              <>
                <DialogHeader className="pr-7">
                  <DialogTitle>
                    <span role="status">{t(scanMessages[scanState].title)}</span>
                  </DialogTitle>
                  <DialogDescription>{t(scanMessages[scanState].hint)}</DialogDescription>
                </DialogHeader>
                <div
                  aria-hidden="true"
                  className="border-border bg-muted relative mx-auto min-h-0 w-fit max-w-full overflow-hidden rounded-md border"
                >
                  {/* oxlint-disable-next-line next/no-img-element -- Local object URL. */}
                  <img
                    src={photo.url}
                    alt=""
                    className="block max-h-[55dvh] max-w-full object-contain"
                  />
                  {scanning && (
                    <div className="border-primary bg-primary/10 motion-safe:animate-receipt-scan pointer-events-none absolute inset-0 border-b-2 motion-reduce:hidden" />
                  )}
                </div>
                {!scanning && (
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setScanState({ receipt: null })}
                    >
                      {t('receipt_import.skip_scan')}
                    </Button>
                    <Button type="button" onClick={() => void scanPhoto()}>
                      {t(
                        'confirm' === scanState
                          ? 'receipt_import.action'
                          : 'receipt_import.retry_scan',
                      )}
                    </Button>
                  </DialogFooter>
                )}
              </>
            ))}
        </DialogContent>
      </Dialog>
    </>
  );
};
