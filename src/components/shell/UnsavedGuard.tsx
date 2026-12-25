'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '../ui/overlay';

/** Asks before a link or a tab close throws away unsaved settings. */
export function UnsavedGuard({ when }: { when: boolean }) {
  const [target, setTarget] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    if (!when) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || link.target === '_blank' || e.metaKey || e.ctrlKey || link.origin !== location.origin) return;
      if (link.pathname === location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(link.pathname + link.search);
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [when]);

  return (
    <ConfirmDialog
      isOpen={target !== null}
      onClose={() => setTarget(null)}
      onConfirm={() => {
        router.push(target as string);
        setTarget(null);
      }}
      title="Leave without saving?"
      message="Your changes on this page have not been saved."
      confirmLabel="Leave page"
      isDestructive
    />
  );
}
