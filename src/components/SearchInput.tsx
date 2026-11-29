import { Search, X } from 'lucide-react';
import { useTranslation } from 'next-i18next';
import React from 'react';

import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { LoadingSpinner } from '~/components/ui/spinner';
import { cn } from '~/lib/utils';

/**
 * Search box with a clear button, meant to be paired with the `useSearch` hook.
 */
export const SearchInput: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  isLoading?: boolean;
}> = ({ value, onChange, placeholder, className, isLoading = false }) => {
  const { t } = useTranslation();
  const inputRef = React.useRef<HTMLInputElement>(null);

  return (
    <Input
      ref={inputRef}
      aria-label={placeholder ?? t('ui.search_expenses_placeholder')}
      type="text"
      enterKeyHint="search"
      maxLength={100}
      value={value}
      onChange={(ev) => onChange(ev.target.value)}
      placeholder={placeholder ?? t('ui.search_expenses_placeholder')}
      // Keeps long text and the caret clear of the icon/button on the right.
      className={cn('pr-10', isLoading && value && 'pr-16', className)}
      rightIcon={
        <span className="flex items-center gap-2">
          {isLoading && (
            <LoadingSpinner
              className="text-muted-foreground size-4"
              role="status"
              aria-label={t('pagination.loading')}
            />
          )}
          {value ? (
            <Button
              type="button"
              variant="ghost"
              className="h-auto p-0"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                inputRef.current?.focus();
                onChange('');
              }}
              aria-label={t('ui.clear_search')}
            >
              <X className="text-muted-foreground size-4" />
            </Button>
          ) : !isLoading ? (
            <Search className="text-muted-foreground size-4" />
          ) : null}
        </span>
      }
    />
  );
};
