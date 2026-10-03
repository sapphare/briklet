import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * Standard in-page header: orange icon chip + uppercase display title + mono
 * subtitle, closed by a hairline rule. Hidden on mobile — the app shell top
 * bar already shows the page name there.
 */
export default function PageHeader({ icon: Icon, title, subtitle, actions }: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="hidden items-end justify-between gap-6 md:flex">
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control bg-primary/10">
          <Icon className="h-5 w-5 text-primary" strokeWidth={1.8} />
        </div>
        <div className="min-w-0">
          <h1 className="font-heading text-3xl font-bold uppercase leading-none tracking-tight lg:text-4xl">
            {title}
          </h1>
          {subtitle && <p className="mt-1.5 font-mono text-xs text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
