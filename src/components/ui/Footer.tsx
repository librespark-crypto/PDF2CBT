import React from 'react';
import Link from 'next/link';
import { withBasePath } from '@/lib/basePath';

interface FooterLink {
  label: string;
  href: string;
  external?: boolean;
}

const COLUMNS: { heading: string; links: FooterLink[] }[] = [
  {
    heading: 'Product',
    links: [
      { label: 'Dashboard', href: '/dashboard' },
      { label: 'Create CBT', href: '/create' },
      { label: 'Studio', href: '/studio' },
      { label: 'My Tests', href: '/tests' },
    ],
  },
  {
    heading: 'Insights',
    links: [
      { label: 'Analytics', href: '/analysis' },
      { label: 'Settings', href: '/settings' },
    ],
  },
  {
    heading: 'Project',
    links: [
      {
        label: 'Source on GitHub',
        href: 'https://github.com/librespark-crypto/PDF2CBT',
        external: true,
      },
      {
        label: 'Deployment',
        href: 'https://github.com/librespark-crypto/PDF2CBT/actions',
        external: true,
      },
    ],
  },
];

function FooterLinkItem({ link }: { link: FooterLink }) {
  const className = 'ui-footer-link';

  if (link.external) {
    return (
      <a
        href={link.href}
        className={className}
        target="_blank"
        rel="noreferrer noopener"
      >
        {link.label}
      </a>
    );
  }

  return (
    <Link href={link.href} className={className}>
      {link.label}
    </Link>
  );
}

/** Column footer: small gray links, one hairline, no shadow. */
export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="ui-footer">
      <div className="ui-container">
        <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:gap-12">
          {COLUMNS.map((column) => (
            <div key={column.heading}>
              <h2 className="ui-footer-heading">{column.heading}</h2>
              <ul className="mt-3 space-y-2.5">
                {column.links.map((link) => (
                  <li key={link.label}>
                    <FooterLinkItem link={link} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-10 flex flex-col gap-4 border-t border-[var(--hairline)] pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={withBasePath('/icons/icon-192.png')}
              alt=""
              width={20}
              height={20}
              className="h-5 w-5 rounded-[6px]"
            />
            <span className="text-[13px] font-medium text-[var(--ink)]">
              pdf2cbt
            </span>
            <span className="text-[13px] text-[var(--ink-secondary)]">
              © {year}
            </span>
          </div>

          <p className="text-[12px] leading-relaxed text-[var(--ink-tertiary)]">
            Works fully offline. Your papers never leave this device.
          </p>
        </div>
      </div>
    </footer>
  );
}
