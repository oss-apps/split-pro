import { useDeferredValue, useEffect, useState } from 'react';

/**
 * State for a search box that drives a backend query.
 * @param delay Debounce delay in milliseconds before the typed text is used as the query.
 * @returns The raw input `value` and its setter, plus the debounced, trimmed `search`
 * (undefined when empty) to pass to the query input.
 */
export const useSearch = (delay = 300) => {
  const [value, setValue] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  // Clearing the box restores the full list right away, without waiting for the debounce.
  const search = value.trim() && debounced ? debounced : undefined;
  // Keep edits (including clearing) responsive while the list catches up to its query input.
  const deferredSearch = useDeferredValue(search);
  const isDebouncing = '' !== value.trim() && value.trim() !== debounced;
  const isDeferred = search !== deferredSearch;
  const isSearchPending = isDebouncing || isDeferred;

  return { value, setValue, search: deferredSearch, isDebouncing, isDeferred, isSearchPending };
};

/**
 * `placeholderData` for a searchable list: keeps the previous results on screen while a new
 * search loads, but only for the same list. When any other input changes (e.g. navigating to
 * another group), the previous rows are dropped so they never show under the wrong header.
 * @param input The query input without `search`, e.g. `{ groupId }`.
 */
export const keepPreviousSearchData =
  (input: Record<string, unknown>) =>
  <TData>(previousData: TData | undefined, previousQuery?: { queryKey: readonly unknown[] }) => {
    // Infinite query keys from tRPC look like [path, { input, type }].
    const keyParams: unknown = previousQuery?.queryKey[1];
    const previousInput: unknown =
      isRecord(keyParams) && isRecord(keyParams.input) ? keyParams.input : undefined;
    const sameList =
      isRecord(previousInput) &&
      Object.keys({ ...input, ...previousInput }).every(
        (key) => 'search' === key || previousInput[key] === input[key],
      );
    return sameList ? previousData : undefined;
  };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  'object' === typeof value && null !== value;
