import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../lib/utils';

/**
 * Standard in-page header: one title, an optional subtitle and the screen
 * actions. It is the only visible page title on every width, so it is never
 * hidden below `md` (the app shell has no page name).
 */
export default function PageHeader({ icon: Icon, title, subtitle, actions, className }: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-6', className)}>
      <div className="flex min-w-0 items-center gap-3">
        <div className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-control bg-primary/10 sm:flex">
          <Icon className="h-5 w-5 text-primary" strokeWidth={1.8} />
        </div>
        <div className="min-w-0">
          <h1 className="font-heading text-2xl font-bold uppercase leading-tight tracking-tight text-foreground sm:text-3xl">
            {title}
          </h1>
          {subtitle && <p className="mt-1 text-sm leading-5 text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">{actions}</div>}
    </div>
  );
}
