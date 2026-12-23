import { PendingSettlementStatus } from '@prisma/client';
import { clsx } from 'clsx';
import {
  Clock,
  ListChecks,
  type LucideIcon,
  PieChart,
  PlusCircle,
  UserCircle2,
  Users,
  UsersRound,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'next-i18next';
import Link from 'next/link';
import { useRouter } from 'next/router';
import React from 'react';

import { api } from '~/utils/api';

import { LoadingSpinner } from '../ui/spinner';

interface MainLayoutProps {
  title?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  header?: React.ReactNode;
  loading?: boolean;
  hideAppBar?: boolean;
}

interface PrimaryNavConfig {
  id: string;
  title: string;
  href: string;
  Icon: LucideIcon;
  badgeCount?: number;
}

const isRouteActive = (currentPath: string | undefined, href: string): boolean => {
  if (!currentPath) {
    return false;
  }
  return currentPath === href || currentPath.startsWith(`${href}/`);
};

const MainLayout: React.FC<MainLayoutProps> = ({
  children,
  actions,
  hideAppBar,
  title,
  loading,
}) => {
  const { t } = useTranslation();
  const router = useRouter();
  const currentPath = router.pathname;
  const { data: session, status } = useSession();
  const currentUserId = session?.user?.id;

  const queueQuery = api.settlement.listMyQueue.useQuery(undefined, {
    enabled: 'authenticated' === status && undefined !== currentUserId,
    staleTime: 15_000,
  });

  const pendingActionCount = (queueQuery.data ?? []).filter(
    (item) =>
      (PendingSettlementStatus.PENDING_PAYEE === item.status && item.payeeId === currentUserId) ||
      (PendingSettlementStatus.PENDING_TREASURER === item.status &&
        item.treasurerId === currentUserId),
  ).length;

  const primaryNavItems: PrimaryNavConfig[] = [
    {
      id: 'groups',
      title: t?.('navigation.groups') ?? 'Groups',
      href: '/groups',
      Icon: UsersRound,
    },
    {
      id: 'pending',
      title: 'Pending',
      href: '/pending',
      Icon: Clock,
      badgeCount: pendingActionCount,
    },
    {
      id: 'rosters',
      title: 'Rosters',
      href: '/rosters',
      Icon: Users,
    },
    {
      id: 'account',
      title: t?.('navigation.account') ?? 'Account',
      href: '/account',
      Icon: UserCircle2,
    },
  ];

  const secondaryDesktopItems: PrimaryNavConfig[] = [
    {
      id: 'balances',
      title: t?.('navigation.balances') ?? 'Balances',
      href: '/balances',
      Icon: PieChart,
    },
    {
      id: 'add',
      title: t?.('navigation.add_expense') ?? 'Add Expense',
      href: '/add',
      Icon: PlusCircle,
    },
    {
      id: 'activity',
      title: t?.('navigation.activity') ?? 'Activity',
      href: '/activity',
      Icon: ListChecks,
    },
  ];

  return (
    <div className="h-full w-full bg-transparent">
      <div
        vaul-drawer-wrapper=""
        className={clsx(
          'mx-auto flex h-full w-full flex-col bg-transparent lg:ml-[max(220px,calc((100%_-_48rem)/2))] lg:max-w-3xl lg:flex-row',
          hideAppBar ? '' : '',
        )}
      >
        <aside className="-ml-[220px] hidden w-[212px] shrink-0 px-3 py-5 lg:flex lg:flex-col">
          <div className="liquid-surface sticky top-5 flex flex-col gap-1.5 rounded-3xl p-3">
            <Link href="/groups" className="mb-3 flex items-center gap-2.5 px-3 py-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.85)]" />
              <span className="text-lg font-semibold tracking-tight text-slate-100">
                {t?.('meta.application_name') ?? 'SplitPro'}
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="flex flex-col gap-1">
              {primaryNavItems.map((item) => (
                <DesktopNavItem key={item.id} item={item} currentPath={currentPath} />
              ))}
            </nav>

            <div className="my-2 h-px bg-white/[0.08]" />

            <nav aria-label="Quick links" className="flex flex-col gap-1">
              {secondaryDesktopItems.map((item) => (
                <DesktopNavItem key={item.id} item={item} currentPath={currentPath} compact />
              ))}
            </nav>
          </div>
        </aside>

        <div className="w-full overflow-auto lg:px-6" id="mainlayout">
          {title ? (
            <header className="sticky top-0 z-20 mb-2 px-4 pt-3 pb-2">
              <div className="liquid-surface flex items-center justify-between gap-3 rounded-2xl px-4 py-3">
                <div className="truncate text-2xl font-bold tracking-tight text-slate-100 sm:text-3xl">
                  {title}
                </div>
                {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
              </div>
            </header>
          ) : null}
          <div className="px-4">
            {loading ? (
              <div className="mt-10 flex justify-center">
                <LoadingSpinner className="text-primary" />
              </div>
            ) : (
              children
            )}
          </div>
          <div className="h-32 lg:h-12" />
        </div>
      </div>

      {!hideAppBar ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(0.85rem,env(safe-area-inset-bottom))] lg:hidden">
          <nav
            aria-label="Mobile navigation"
            className="liquid-surface-elevated pointer-events-auto grid w-full max-w-md grid-cols-4 items-center gap-1 rounded-full p-1.5"
          >
            {primaryNavItems.map((item) => (
              <MobileNavItem key={item.id} item={item} currentPath={currentPath} />
            ))}
          </nav>
        </div>
      ) : null}
    </div>
  );
};

interface NavItemProps {
  item: PrimaryNavConfig;
  currentPath?: string;
  compact?: boolean;
}

const formatBadge = (count: number) => (99 < count ? '99+' : String(count));

const MobileNavItem: React.FC<NavItemProps> = ({ item, currentPath }) => {
  const { Icon, href, title, badgeCount = 0 } = item;
  const isActive = isRouteActive(currentPath, href);

  return (
    <Link
      href={href}
      aria-current={isActive ? 'page' : undefined}
      className="relative flex flex-col items-center justify-center gap-0.5 rounded-full px-2 py-2 text-center transition-colors"
    >
      {isActive ? (
        <motion.span
          layoutId="floating-nav-pill"
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          className="absolute inset-0 rounded-full border border-white/[0.16] bg-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]"
        />
      ) : null}
      <span className="relative z-10 flex items-center justify-center">
        <Icon className={clsx('h-5 w-5', isActive ? 'text-sky-300' : 'text-slate-400')} />
        {0 < badgeCount ? (
          <span
            data-testid="pending-nav-badge"
            className="absolute -top-1.5 -right-3 flex min-w-[18px] items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] leading-4 font-bold text-slate-950 shadow-[0_0_10px_rgba(251,191,36,0.65)]"
          >
            {formatBadge(badgeCount)}
          </span>
        ) : null}
      </span>
      <span
        className={clsx(
          'relative z-10 text-[11px] leading-tight',
          isActive ? 'font-semibold text-sky-300' : 'font-medium text-slate-400',
        )}
      >
        {title}
      </span>
    </Link>
  );
};

const DesktopNavItem: React.FC<NavItemProps> = ({ item, currentPath, compact = false }) => {
  const { Icon, href, title, badgeCount = 0 } = item;
  const isActive = isRouteActive(currentPath, href);

  return (
    <Link
      href={href}
      aria-current={isActive ? 'page' : undefined}
      className={clsx(
        'relative flex items-center justify-between gap-2.5 rounded-2xl px-3 transition-colors',
        compact ? 'py-2 text-sm' : 'py-2.5 text-sm',
        isActive ? 'text-sky-300' : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200',
      )}
    >
      {isActive ? (
        <motion.span
          layoutId="desktop-nav-pill"
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          className="absolute inset-0 rounded-2xl border border-white/[0.14] bg-white/[0.1] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
        />
      ) : null}
      <span className="relative z-10 flex items-center gap-2.5">
        <Icon className={clsx('h-5 w-5', isActive ? 'text-sky-300' : 'text-slate-400')} />
        <span
          className={clsx('capitalize', isActive ? 'font-semibold text-sky-300' : 'font-medium')}
        >
          {title}
        </span>
      </span>
      {0 < badgeCount ? (
        <span
          data-testid="pending-nav-badge-desktop"
          className="relative z-10 flex min-w-[20px] items-center justify-center rounded-full bg-amber-400 px-1.5 text-[11px] leading-5 font-bold text-slate-950 shadow-[0_0_10px_rgba(251,191,36,0.55)]"
        >
          {formatBadge(badgeCount)}
        </span>
      ) : null}
    </Link>
  );
};

export default MainLayout;
