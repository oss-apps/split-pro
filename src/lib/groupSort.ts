export const GROUP_SORT_KEYS = ['last_activity', 'name', 'created', 'balance'] as const;

export type GroupSortKey = (typeof GROUP_SORT_KEYS)[number];

export const DEFAULT_GROUP_SORT_KEY: GroupSortKey = 'last_activity';

export const isGroupSortKey = (value: unknown): value is GroupSortKey =>
  GROUP_SORT_KEYS.some((key) => key === value);

export interface SortableGroup {
  name: string;
  createdAt: Date;
  /** The latest expense first, as returned by `group.getAllGroupsWithBalances`. */
  expenses: { createdAt: Date }[];
  /** The current user's balance in the group, per currency. */
  balances: Record<string, bigint>;
}

export interface GroupSortOptions {
  key: GroupSortKey;
  /** Flip the natural order of the key. */
  reversed?: boolean;
  /** Locale used to compare names. */
  locale?: string;
  /** Currency compared by the balance sort. Balances in other currencies are never converted. */
  currency?: string | null;
}

/** Groups without expenses count as last active at the epoch, matching the server's order. */
const lastActivity = (group: SortableGroup) => group.expenses[0]?.createdAt.getTime() ?? 0;

/**
 * The balance a group contributes to the balance sort, or null when it has none to compare:
 * a group with a balance only in other currencies cannot be ranked without converting it.
 * A fully settled group is 0 in every currency.
 */
const balanceIn = (group: SortableGroup, currency: string | null | undefined) => {
  const amounts = Object.entries(group.balances).filter(([, amount]) => 0n !== amount);

  if (0 === amounts.length) {
    return 0n;
  }

  return amounts.find(([code]) => code === currency)?.[1] ?? null;
};

const compareBigInt = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);

const createCollator = (locale?: string) => {
  try {
    // The app's default route uses the code `default` for English, as in next-i18next.config.js.
    return new Intl.Collator('default' === locale ? 'en' : locale, {
      numeric: true,
      sensitivity: 'base',
    });
  } catch {
    // Not every app locale code is a valid BCP 47 tag (for example `ca@valencia`).
    return new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  }
};

/**
 * Sorts the groups list without mutating it.
 *
 * Natural orders: last activity and created date newest first, name A to Z, balance from the
 * largest amount owed to you to the largest amount you owe. `reversed` flips the comparison,
 * so ties keep their incoming order in both directions. In the balance sort, groups without a
 * balance in `currency` stay at the end in both directions.
 */
export const sortGroups = <T extends SortableGroup>(
  groups: readonly T[],
  { key, reversed = false, locale, currency }: GroupSortOptions,
): T[] => {
  const sign = reversed ? -1 : 1;

  if ('name' === key) {
    const collator = createCollator(locale);
    return [...groups].sort((a, b) => sign * collator.compare(a.name, b.name));
  }

  if ('created' === key) {
    return [...groups].sort((a, b) => sign * (b.createdAt.getTime() - a.createdAt.getTime()));
  }

  if ('balance' === key) {
    return [...groups].sort((a, b) => {
      const aBalance = balanceIn(a, currency);
      const bBalance = balanceIn(b, currency);

      if (null === aBalance || null === bBalance) {
        return (null === aBalance ? 1 : 0) - (null === bBalance ? 1 : 0);
      }

      return sign * compareBigInt(bBalance, aBalance);
    });
  }

  return [...groups].sort((a, b) => sign * (lastActivity(b) - lastActivity(a)));
};
