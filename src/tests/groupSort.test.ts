import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { type SortableGroup, sortGroups } from '~/lib/groupSort';

interface Fixture extends SortableGroup {
  id: number;
}

const group = (
  id: number,
  name: string,
  createdAt: string,
  lastExpenseAt: string | null,
  balances: Record<string, bigint> = {},
): Fixture => ({
  id,
  name,
  createdAt: new Date(createdAt),
  expenses: lastExpenseAt ? [{ createdAt: new Date(lastExpenseAt) }] : [],
  balances,
});

/*
 * Listed in the order the server returns them today (latest expense first, groups without
 * expenses last in database order). Every expected order below was written by hand from
 * this table.
 *
 * id | name          | created    | last expense | balances
 * 1  | Climbing      | 2024-07-01 | 2026-11-02   | USD +45.50, EUR -10.00
 * 2  | 2026-01 Flat  | 2026-01-05 | 2026-10-01   | USD -120.00
 * 3  | Écoles        | 2025-09-10 | 2026-09-15   | USD +45.50
 * 4  | ski trip      | 2025-01-20 | 2026-08-01   | EUR +300.00
 * 5  | 10 Downing    | 2025-05-05 | 2026-07-01   | settled
 * 6  | Zoo           | 2025-03-01 | none         | none
 * 7  | 2025-03 Trip  | 2025-03-01 | none         | none
 */
const groups: Fixture[] = [
  group(1, 'Climbing', '2024-07-01', '2026-11-02', { USD: 4550n, EUR: -1000n }),
  group(2, '2026-01 Flat', '2026-01-05', '2026-10-01', { USD: -12000n }),
  group(3, 'Écoles', '2025-09-10', '2026-09-15', { USD: 4550n }),
  group(4, 'ski trip', '2025-01-20', '2026-08-01', { EUR: 30000n }),
  group(5, '10 Downing', '2025-05-05', '2026-07-01', { USD: 0n }),
  group(6, 'Zoo', '2025-03-01', null),
  group(7, '2025-03 Trip', '2025-03-01', null),
];

const ids = (sorted: Fixture[]) => sorted.map(({ id }) => id);

describe('sortGroups', () => {
  describe('last activity (default)', () => {
    it('should keep the order the server returns today', () => {
      expect(ids(sortGroups(groups, { key: 'last_activity' }))).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });

    it('should keep groups without expenses in incoming order, not by name', () => {
      // Zoo (6) stays before 2025-03 Trip (7): a name tie-break would swap them.
      const shuffled = [groups[5]!, groups[0]!, groups[6]!];
      expect(ids(sortGroups(shuffled, { key: 'last_activity' }))).toEqual([1, 6, 7]);
    });

    it('should put the least recently active first when reversed', () => {
      expect(ids(sortGroups(groups, { key: 'last_activity', reversed: true }))).toEqual([
        6, 7, 5, 4, 3, 2, 1,
      ]);
    });
  });

  describe('name', () => {
    it('should sort numerically, ignoring case and accents', () => {
      // 10 < 2025-03 < 2026-01 (numeric), then Climbing < Écoles < ski < Zoo (base letters)
      expect(ids(sortGroups(groups, { key: 'name', locale: 'en' }))).toEqual([5, 7, 2, 1, 3, 4, 6]);
    });

    it('should sort Z to A when reversed', () => {
      expect(ids(sortGroups(groups, { key: 'name', locale: 'en', reversed: true }))).toEqual([
        6, 4, 3, 1, 2, 7, 5,
      ]);
    });

    it('should keep incoming order for names that differ only in case', () => {
      const twins = [group(8, 'flat', '2025-01-01', null), group(9, 'Flat', '2025-01-01', null)];
      expect(ids(sortGroups(twins, { key: 'name', locale: 'en' }))).toEqual([8, 9]);
      expect(ids(sortGroups(twins, { key: 'name', locale: 'en', reversed: true }))).toEqual([8, 9]);
    });

    it.each(readdirSync(join(process.cwd(), 'public/locales')))(
      'should not throw for the app locale %s',
      (locale) => {
        expect(ids(sortGroups(groups, { key: 'name', locale }))).toHaveLength(groups.length);
      },
    );

    it('should not throw for the default locale code', () => {
      expect(ids(sortGroups(groups, { key: 'name', locale: 'default' }))).toHaveLength(
        groups.length,
      );
    });

    it('should collate the default locale code as English', () => {
      const collator = jest.spyOn(Intl, 'Collator');
      try {
        sortGroups(groups, { key: 'name', locale: 'default' });
        expect(collator).toHaveBeenCalledWith('en', expect.anything());
        expect(collator).not.toHaveBeenCalledWith('default', expect.anything());
      } finally {
        collator.mockRestore();
      }
    });
  });

  describe('created date', () => {
    it('should put the newest group first and keep ties in incoming order', () => {
      // Zoo (6) and 2025-03 Trip (7) were both created on 2025-03-01.
      expect(ids(sortGroups(groups, { key: 'created' }))).toEqual([2, 3, 5, 6, 7, 4, 1]);
    });

    it('should put the oldest group first when reversed, ties still in incoming order', () => {
      expect(ids(sortGroups(groups, { key: 'created', reversed: true }))).toEqual([
        1, 4, 6, 7, 5, 3, 2,
      ]);
    });
  });

  describe('balance', () => {
    it('should rank by the chosen currency only and put other-currency groups last', () => {
      // USD: 1 (+45.50), 3 (+45.50), settled 5/6/7 (0), 2 (-120.00); 4 has EUR only.
      expect(ids(sortGroups(groups, { key: 'balance', currency: 'USD' }))).toEqual([
        1, 3, 5, 6, 7, 2, 4,
      ]);
    });

    it('should keep other-currency groups last when reversed', () => {
      expect(ids(sortGroups(groups, { key: 'balance', currency: 'USD', reversed: true }))).toEqual([
        2, 5, 6, 7, 1, 3, 4,
      ]);
    });

    it('should not add currencies together', () => {
      // EUR: 4 (+300.00), settled 5/6/7, 1 (-10.00); 2 and 3 have USD only.
      expect(ids(sortGroups(groups, { key: 'balance', currency: 'EUR' }))).toEqual([
        4, 5, 6, 7, 1, 2, 3,
      ]);
    });

    it('should compare amounts beyond the safe integer range', () => {
      const large = [
        group(10, 'a', '2025-01-01', null, { USD: 9007199254740992n }),
        group(11, 'b', '2025-01-01', null, { USD: 9007199254740993n }),
      ];
      expect(ids(sortGroups(large, { key: 'balance', currency: 'USD' }))).toEqual([11, 10]);
    });

    it('should put every unsettled group last when no currency is given', () => {
      expect(ids(sortGroups(groups, { key: 'balance', currency: null }))).toEqual([
        5, 6, 7, 1, 2, 3, 4,
      ]);
    });
  });

  it('should not mutate its input', () => {
    const input = [...groups];
    sortGroups(input, { key: 'name', locale: 'en' });
    expect(ids(input)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
