'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  FileText,
  Home,
  PlusSquare,
  Settings,
  WifiOff,
} from 'lucide-react';
import { useApp } from './AppProvider';

const NAV_ITEMS = [
  { href: '/', label: 'Home', icon: Home, match: (p: string) => p === '/' },
  { href: '/create', label: 'Create CBT', icon: PlusSquare, match: (p: string) => p.startsWith('/create') },
  { href: '/tests', label: 'My Tests', icon: FileText, match: (p: string) => p.startsWith('/tests') },
  { href: '/analysis', label: 'Analytics', icon: BarChart3, match: (p: string) => p.startsWith('/analysis') },
  { href: '/settings', label: 'Settings', icon: Settings, match: (p: string) => p.startsWith('/settings') },
];

interface MobileShellProps {
  title: string;
  subtitle?: string;
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;
  showBrandMark?: boolean;
  hideBottomNav?: boolean;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export function MobileShell({
  title,
  subtitle,
  leftSlot,
  rightSlot,
  showBrandMark = false,
  hideBottomNav = false,
  maxWidthClass = 'max-w-lg',
  children,
}: MobileShellProps) {
  const pathname = usePathname() || '/';
  const { isOnline } = useApp();

  return (
    <div
      className={`mx-auto flex min-h-[100dvh] w-full flex-col bg-[var(--surface)] sm:border-x sm:border-[var(--outline-variant)] ${maxWidthClass}`}
    >
      {/* Top Material 3 Small App Bar */}
      <header className="sticky top-0 z-30 flex min-h-[58px] items-center justify-between gap-2 border-b border-[var(--outline-variant)] bg-[var(--surface)] px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {leftSlot}
          {showBrandMark && (
            <div className="h-9 w-9 shrink-0 overflow-hidden rounded-xl border border-[var(--outline-variant)] bg-[var(--primary)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icons/icon-192.png"
                alt="pdf2cbt"
                className="h-full w-full object-cover"
              />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-[18px] font-bold tracking-tight text-[var(--on-surface)]">
              {title}
            </h1>
            {subtitle && (
              <p className="truncate text-[11.5px] font-medium text-[var(--on-surface-muted)]">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!isOnline && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-[var(--secondary-container)] px-2.5 py-1 text-[11px] font-semibold text-[var(--on-secondary-container)]"
              title="Working locally offline"
            >
              <WifiOff className="h-3 w-3" />
              Offline
            </span>
          )}
          {rightSlot}
        </div>
      </header>

      {/* Main Content */}
      <main className={`flex-1 px-3.5 pt-3.5 ${hideBottomNav ? 'pb-6' : 'pb-24'}`}>
        {children}
      </main>

      {/* Persistent Material 3 Expressive Bottom Navigation Bar */}
      {!hideBottomNav && (
        <nav
          aria-label="Primary navigation"
          className={`safe-pb fixed inset-x-0 bottom-0 z-40 mx-auto w-full border-t border-[var(--outline-variant)] bg-[var(--surface-container-low)] sm:border-x ${maxWidthClass}`}
        >
          <div className="grid grid-cols-5 items-center px-1 pt-1.5 pb-1">
            {NAV_ITEMS.map((item) => {
              const active = item.match(pathname);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex min-h-[54px] flex-col items-center justify-center gap-1 px-0.5 text-center"
                  aria-current={active ? 'page' : undefined}
                >
                  <span
                    className={`flex h-7 w-13 items-center justify-center rounded-full transition-colors duration-150 ${
                      active
                        ? 'bg-[var(--primary-container)] text-[var(--on-primary-container)]'
                        : 'text-[var(--on-surface-variant)] group-hover:bg-[var(--surface-container)]'
                    }`}
                  >
                    <Icon className="h-[19px] w-[19px]" strokeWidth={active ? 2.3 : 1.9} />
                  </span>
                  <span
                    className={`whitespace-nowrap text-[10.5px] leading-none tracking-[0.01em] ${
                      active
                        ? 'font-bold text-[var(--on-surface)]'
                        : 'font-medium text-[var(--on-surface-variant)]'
                    }`}
                  >
                    {item.label}
                  </span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
