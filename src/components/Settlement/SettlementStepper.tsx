import { PendingSettlementStatus } from '@prisma/client';
import { Check, Clock, X } from 'lucide-react';
import React from 'react';

import { cn } from '~/lib/utils';

interface SettlementStepperProps {
  status?: PendingSettlementStatus;
  payeeConfirmed?: boolean;
  compact?: boolean;
}

type NodeState = 'done' | 'active' | 'pending' | 'rejected' | 'canceled';

const resolveStepStates = (
  status?: PendingSettlementStatus,
  payeeConfirmed = false,
): [NodeState, NodeState, NodeState] => {
  if (!status) {
    return ['active', 'pending', 'pending'];
  }
  switch (status) {
    case PendingSettlementStatus.PENDING_PAYEE:
      return ['done', 'active', 'pending'];
    case PendingSettlementStatus.PENDING_TREASURER:
      return ['done', 'done', 'active'];
    case PendingSettlementStatus.CONFIRMED:
      return ['done', 'done', 'done'];
    case PendingSettlementStatus.REJECTED:
      return payeeConfirmed ? ['done', 'done', 'rejected'] : ['done', 'rejected', 'pending'];
    case PendingSettlementStatus.CANCELED:
      return ['canceled', 'pending', 'pending'];
    default:
      return ['pending', 'pending', 'pending'];
  }
};

const STEPS = [
  { label: 'Member Paid', shortLabel: '1. Paid' },
  { label: 'Pay-To Confirmed', shortLabel: '2. Pay-To' },
  { label: 'Treasurer Closed', shortLabel: '3. Closed' },
] as const;

export const SettlementStepper: React.FC<SettlementStepperProps> = ({
  status,
  payeeConfirmed = false,
  compact = false,
}) => {
  const states = resolveStepStates(status, payeeConfirmed);

  return (
    <div className="flex items-center gap-1.5" aria-label="Settlement 3-step progress">
      {STEPS.map((step, index) => {
        const state = states[index] ?? 'pending';
        const isLast = index === STEPS.length - 1;

        return (
          <React.Fragment key={step.label}>
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={cn(
                  'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold',
                  'done' === state && 'border-emerald-400/40 bg-emerald-400/20 text-emerald-300',
                  'active' === state && 'border-amber-400/50 bg-amber-400/20 text-amber-300',
                  'pending' === state && 'border-white/[0.14] bg-white/[0.04] text-slate-500',
                  'rejected' === state && 'border-rose-400/50 bg-rose-400/20 text-rose-300',
                  'canceled' === state && 'border-slate-500/40 bg-slate-500/15 text-slate-400',
                )}
              >
                {'done' === state ? (
                  <Check className="h-3 w-3" />
                ) : 'rejected' === state || 'canceled' === state ? (
                  <X className="h-3 w-3" />
                ) : 'active' === state ? (
                  <Clock className="h-3 w-3" />
                ) : (
                  index + 1
                )}
              </span>
              <span
                className={cn(
                  'truncate text-[11px] font-medium',
                  'done' === state && 'text-emerald-300',
                  'active' === state && 'text-amber-200',
                  'pending' === state && 'text-slate-500',
                  'rejected' === state && 'text-rose-300',
                  'canceled' === state && 'text-slate-400',
                )}
              >
                {compact ? step.shortLabel : step.label}
              </span>
            </div>
            {!isLast ? (
              <div
                className={cn(
                  'h-px min-w-3 flex-1',
                  'done' === state ? 'bg-emerald-400/40' : 'bg-white/[0.12]',
                )}
              />
            ) : null}
          </React.Fragment>
        );
      })}
    </div>
  );
};
