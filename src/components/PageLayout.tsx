import type { HTMLAttributes } from 'react';
import { cn } from '../lib/utils';

/** Shared primary-page grid: one measure, one gutter system, one section rhythm. */
export default function PageLayout({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="page-layout"
      className={cn('mx-auto w-full max-w-7xl space-y-6 p-3 sm:p-6 lg:p-8', className)}
      {...props}
    />
  );
}
