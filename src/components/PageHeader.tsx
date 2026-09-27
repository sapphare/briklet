import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * Standard in-page page header: orange icon circle + title + subtitle.
 * Hidden on mobile — the app shell top bar already shows the page name there.
 */
export default function PageHeader({ icon: Icon, title, subtitle, actions }: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="hidden min-h-10 items-start justify-between gap-6 md:flex">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <Icon className="h-5 w-5 text-primary" strokeWidth={1.8} />
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold leading-7 tracking-tight-apple">{title}</h1>
          {subtitle && <p className="mt-1 text-sm leading-5 text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
