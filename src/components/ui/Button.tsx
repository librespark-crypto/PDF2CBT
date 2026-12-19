import Link from 'next/link';
import React from 'react';

export type ButtonVariant =
  | 'primary'
  | 'tonal'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'danger';

export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.HTMLAttributes<HTMLElement> {
  /** Blue pill by default — the single accent of the system. */
  variant?: ButtonVariant;
  /** Omit for the default 44px pill. */
  size?: ButtonSize;
  /** Internal route or absolute URL; renders a link instead of a button. */
  href?: string;
  block?: boolean;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  disabled?: boolean;
  type?: 'button' | 'submit' | 'reset';
}

/**
 * Pill-shaped action. Hover/focus transitions run at 250ms ease;
 * pressing scales to 0.97. Focus rings come from the global
 * `:focus-visible` rule in theme.css.
 */
export function Button({
  variant = 'primary',
  size,
  href,
  block = false,
  leadingIcon,
  trailingIcon,
  className = '',
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  const classes = [
    'ui-btn',
    `ui-btn-${variant}`,
    size ? `ui-btn-${size}` : '',
    block ? 'ui-btn-block' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <>
      {leadingIcon}
      {children}
      {trailingIcon}
    </>
  );

  if (href) {
    const isExternal = /^(https?:|mailto:|tel:)/.test(href);
    const linkProps = {
      className: classes,
      'aria-disabled': disabled ? ('true' as const) : undefined,
      ...rest,
    };

    if (isExternal) {
      return (
        <a
          href={href}
          {...(linkProps as React.AnchorHTMLAttributes<HTMLAnchorElement>)}
        >
          {content}
        </a>
      );
    }

    return (
      <Link href={href} {...(linkProps as React.AnchorHTMLAttributes<HTMLAnchorElement>)}>
        {content}
      </Link>
    );
  }

  return (
    <button
      type={type}
      disabled={disabled}
      className={classes}
      {...(rest as React.ButtonHTMLAttributes<HTMLButtonElement>)}
    >
      {content}
    </button>
  );
}
