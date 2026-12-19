import * as React from 'react';
import { Search } from 'lucide-react';
import { Input } from './ui/input';

export interface SearchFieldProps {
  value: string;
  onValueChange: (value: string) => void;
  placeholder: string;
  'aria-label'?: string;
}

/**
 * The one page-level search field (Library + Vocabulary): identical sticky
 * wrapper sitting directly above each page's filter panel, Input treatment
 * (h-12 sm:h-10 via the Input primitive — responsive for every platform, no
 * Android-only override), left icon at left-3 with pl-10. Dialog/reader
 * compact searches keep their own fields; this component is only for the
 * two page-level searches so they cannot drift apart again.
 */
export default function SearchField({ value, onValueChange, placeholder, ...rest }: SearchFieldProps) {
  return (
    <div data-slot="page-search" className="sticky top-2 z-30 bg-background/95 py-1 backdrop-blur-sm">
      <div data-slot="search-field" className="relative min-w-0">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          placeholder={placeholder}
          className="pl-10"
          value={value}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => onValueChange(e.target.value)}
          {...rest}
        />
      </div>
    </div>
  );
}
