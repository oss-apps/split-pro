import { Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'next-i18next';
import React from 'react';

import { useSettledVisibilityStore } from '~/store/settledVisibilityStore';

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '../ui/accordion';
import { Button } from '../ui/button';

export const HideSettledToggle: React.FC = () => {
  const { t } = useTranslation();
  const hideSettled = useSettledVisibilityStore((s) => s.hideSettled);
  const toggleHideSettled = useSettledVisibilityStore((s) => s.toggleHideSettled);
  const label = hideSettled ? t('ui.show_settled') : t('ui.hide_settled');

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-pressed={hideSettled}
      title={label}
      onClick={toggleHideSettled}
    >
      {hideSettled ? <EyeOff /> : <Eye />}
    </Button>
  );
};

export const SettledAccordion: React.FC<React.PropsWithChildren<{ count: number }>> = ({
  count,
  children,
}) => {
  const { t } = useTranslation();

  if (0 === count) {
    return null;
  }

  return (
    <Accordion type="single" collapsible className="w-full">
      <AccordionItem value="settled">
        <AccordionTrigger className="text-left text-sm text-gray-400">
          {t('ui.settled_up')} ({count})
        </AccordionTrigger>
        <AccordionContent>
          <div className="mt-7 flex flex-col gap-8">{children}</div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};
