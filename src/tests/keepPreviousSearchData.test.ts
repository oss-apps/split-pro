import { keepPreviousSearchData } from '~/hooks/useSearch';

// Same shape tRPC uses for infinite query keys.
const queryFor = (input: Record<string, unknown>) => ({
  queryKey: [['expense', 'getGroupExpenses'], { input, type: 'infinite' }] as const,
});
const previousPages = { pages: [], pageParams: [] };

describe('keepPreviousSearchData', () => {
  it('keeps the previous results while a new search loads for the same list', () => {
    const placeholder = keepPreviousSearchData({ groupId: 1 });
    expect(placeholder(previousPages, queryFor({ groupId: 1, search: 'pizza' }))).toBe(
      previousPages,
    );
    expect(placeholder(previousPages, queryFor({ groupId: 1 }))).toBe(previousPages);
  });

  it('drops the previous results when the list itself changes', () => {
    const placeholder = keepPreviousSearchData({ groupId: 2 });
    expect(placeholder(previousPages, queryFor({ groupId: 1 }))).toBeUndefined();
    expect(placeholder(previousPages, queryFor({ groupId: 1, search: 'pizza' }))).toBeUndefined();
  });

  it('has nothing to keep without a previous query', () => {
    expect(keepPreviousSearchData({})(undefined, undefined)).toBeUndefined();
  });
});
