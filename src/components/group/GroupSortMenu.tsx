import { ArrowDownUp } from 'lucide-react';
import { useTranslation } from 'next-i18next';
import { useId } from 'react';

import { GROUP_SORT_KEYS } from '~/lib/groupSort';
import { useGroupSortStore } from '~/store/groupSortStore';

import { Button } from '../ui/button';
import { Label } from '../ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { Switch } from '../ui/switch';

export const GroupSortMenu: React.FC<{ currency: string }> = ({ currency }) => {
  const { t } = useTranslation();
  const key = useGroupSortStore((s) => s.key);
  const reversed = useGroupSortStore((s) => s.reversed);
  const setKey = useGroupSortStore((s) => s.setKey);
  const setReversed = useGroupSortStore((s) => s.setReversed);
  const titleId = useId();

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t('group_details.sort.title')}>
          <ArrowDownUp className="h-6 w-6" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64" aria-labelledby={titleId}>
        <div className="space-y-3">
          <h4 id={titleId} className="text-sm font-medium">
            {t('group_details.sort.title')}
          </h4>
          <RadioGroup value={key} onValueChange={setKey} aria-labelledby={titleId}>
            {GROUP_SORT_KEYS.map((sortKey) => (
              <div key={sortKey} className="flex items-center space-x-2">
                <RadioGroupItem value={sortKey} id={`group-sort-${sortKey}`} />
                <Label htmlFor={`group-sort-${sortKey}`} className="cursor-pointer">
                  {t(`group_details.sort.${sortKey}`, { currency })}
                </Label>
              </div>
            ))}
          </RadioGroup>
          <Label className="flex cursor-pointer items-center justify-between">
            {t('group_details.sort.reverse')}
            <Switch checked={reversed} onCheckedChange={setReversed} />
          </Label>
        </div>
      </PopoverContent>
    </Popover>
  );
};
