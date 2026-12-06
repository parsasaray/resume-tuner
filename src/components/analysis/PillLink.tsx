'use client';

/** A Next.js link that looks like a pill button, for "go to the next screen" actions. */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cx } from '@/components/ui';

export function PillLink({
  href,
  children,
  variant = 'primary',
}: {
  href: string;
  children: ReactNode;
  variant?: 'primary' | 'secondary';
}) {
  return (
    <Link
      href={href}
      className={cx(
        'inline-flex items-center justify-center rounded-full px-4 py-2 text-sm font-semibold transition-colors',
        variant === 'primary'
          ? 'bg-teal-700 text-white hover:bg-teal-800'
          : 'border border-line-strong bg-white text-ink hover:bg-paper',
      )}
    >
      {children}
    </Link>
  );
}
