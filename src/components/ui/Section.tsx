import React from 'react';

export type SectionTone = 'white' | 'subtle' | 'dark';

export interface SectionProps extends React.HTMLAttributes<HTMLElement> {
  /** Full-width colour band: white, #F5F5F7, or true black. */
  tone?: SectionTone;
  /** Anchor id, e.g. for "Learn more" jumps on the landing page. */
  id?: string;
  /** Set false for full-bleed content (bento grids still stay inside). */
  contained?: boolean;
  containerClassName?: string;
}

/**
 * One alternating band of the page. Bands touch edge to edge — the colour
 * change is the divider, exactly like apple.com's product tiles. Vertical
 * rhythm is `--section-y` (96–160px).
 */
export function Section({
  tone = 'white',
  id,
  contained = true,
  className = '',
  containerClassName = '',
  children,
  ...rest
}: SectionProps) {
  const classes = [`ui-section`, `ui-section-${tone}`, className]
    .filter(Boolean)
    .join(' ');

  return (
    <section id={id} className={classes} {...(rest as React.HTMLAttributes<HTMLElement>)}>
      {contained ? (
        <div className={`ui-container ${containerClassName}`.trim()}>{children}</div>
      ) : (
        children
      )}
    </section>
  );
}
