import { useEffect, useState } from 'react';

/** Tailwind's `md` breakpoint. Used to mount exactly ONE of two presentations
 *  (desktop vs phone) instead of rendering both and hiding one with CSS. */
export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    setIsDesktop(mq.matches);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isDesktop;
}
