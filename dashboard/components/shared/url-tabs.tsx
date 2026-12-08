"use client";

import * as Tabs from '@radix-ui/react-tabs';
import type { ReactNode } from 'react';

export function UrlTabs({ value, onChange, items, manual = false, children }: {
  value: string;
  onChange: (value: string) => void;
  items: { value: string; label: string }[];
  /** Focus alone does not switch, so an onChange that asks a question asks it once. */
  manual?: boolean;
  children?: ReactNode;
}) {
  return (
    <Tabs.Root value={value} onValueChange={onChange} activationMode={manual ? 'manual' : 'automatic'} className="grid min-w-0 gap-6">
      <Tabs.List aria-label="Sections" className="flex flex-wrap gap-6 border-b border-border">
        {items.map(item => (
          <Tabs.Trigger
            key={item.value}
            value={item.value}
            className="-mb-px border-b-2 border-transparent py-3 text-[13px] text-muted-foreground transition-colors hover:text-foreground data-[state=active]:border-[var(--console-accent)] data-[state=active]:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            {item.label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <Tabs.Content value={value} className="grid min-w-0 gap-6 outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {children}
      </Tabs.Content>
    </Tabs.Root>
  );
}
