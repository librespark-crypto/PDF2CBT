'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight, Menu, X } from 'lucide-react';
import { Button } from './Button';
import { withBasePath } from '@/lib/basePath';

const LINKS = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/tests', label: 'Tests' },
  { href: '/analysis', label: 'Analytics' },
  { href: '/settings', label: 'Settings' },
];

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Sticky 48px navigation with a translucent blur backdrop.
 * Text links from 768px up; below that they collapse into a menu
 * (the app routes keep their own bottom tab bar).
 */
export function Nav() {
  const pathname = usePathname() || '/';
  // The menu is open only for the route it was opened on, so navigating
  // closes it without an effect.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const open = menuFor === pathname;
  const [scrolled, setScrolled] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Subscribe only — setState lives inside the callback so React does not
    // cascade a render from the effect body.
    const onScroll = () => setScrolled(window.scrollY > 6);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuFor(null);
    };
    const onPointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setMenuFor(null);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  return (
    <header
      ref={wrapRef}
      className={`ui-nav ${scrolled ? 'is-scrolled' : ''}`.trim()}
    >
      <div className="ui-nav-inner">
        <Link
          href="/"
          className="group inline-flex shrink-0 items-center gap-2 rounded-full"
          aria-label="pdf2cbt — home"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={withBasePath('/icons/icon-192.png')}
            alt=""
            width={24}
            height={24}
            className="h-6 w-6 rounded-[7px]"
          />
          <span className="text-[15px] font-semibold tracking-tight text-[var(--ink)]">
            pdf2cbt
          </span>
        </Link>

        <nav
          aria-label="Primary"
          className="hidden items-center gap-0.5 md:flex"
        >
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="ui-nav-link"
              aria-current={isActive(pathname, link.href) ? 'page' : undefined}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            href="/create"
            size="sm"
            variant="primary"
            className="hidden sm:inline-flex"
          >
            New CBT
          </Button>

          <button
            type="button"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink)] transition-colors duration-200 hover:bg-[color-mix(in_srgb,var(--on-surface)_6%,transparent)] md:hidden"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            aria-controls="nav-menu"
            onClick={() => setMenuFor(open ? null : pathname)}
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {open && (
        <div id="nav-menu" className="ui-nav-menu md:hidden" role="menu">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              role="menuitem"
              className="ui-nav-menu-link"
              aria-current={isActive(pathname, link.href) ? 'page' : undefined}
            >
              {link.label}
              <ChevronRight className="h-4 w-4 opacity-40" />
            </Link>
          ))}

          <div className="mt-4 px-[var(--gutter)]">
            <Button href="/create" block variant="primary" size="md">
              New CBT
            </Button>
          </div>
        </div>
      )}
    </header>
  );
}
