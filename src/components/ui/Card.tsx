import React from 'react';

export type CardVariant = 'default' | 'tonal' | 'flat' | 'dark';
export type CardPad = 'none' | 'sm' | 'md' | 'lg';

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
  variant?: CardVariant;
  pad?: CardPad;
  /** Adds a subtle hover state — no shadow, just a background shift. */
  interactive?: boolean;
  as?: React.ElementType;
}

const PAD_CLASS: Record<CardPad, string> = {
  none: '',
  sm: 'ui-card-pad-sm',
  md: 'ui-card-pad-md',
  lg: 'ui-card-pad-lg',
};

/**
 * Rounded container (18px radius) that carries content on a #F5F5F7 page.
 * Cards never use drop shadows — elevation comes from surface contrast.
 */
export function Card({
  variant = 'default',
  pad = 'md',
  interactive = false,
  as,
  className = '',
  children,
  ...rest
}: CardProps) {
  const Tag = (as ?? 'div') as React.ElementType;
  const variantClass = variant === 'default' ? 'ui-card' : `ui-card-${variant}`;

  const classes = [
    variantClass,
    PAD_CLASS[pad],
    interactive ? 'ui-card-interactive' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Tag className={classes} {...(rest as React.HTMLAttributes<HTMLElement>)}>
      {children}
    </Tag>
  );
}
