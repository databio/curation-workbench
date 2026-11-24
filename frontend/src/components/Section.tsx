import type { ReactNode } from 'react';

/** A plain section: a heading over its content (no box). */
export function Section({ title, count, hint, children, testId, id }: {
  title: ReactNode;
  count?: number;
  hint?: string;
  children: ReactNode;
  testId?: string;
  id?: string;
}) {
  return (
    <section className="section" data-testid={testId} id={id}>
      <h2 className="section__title" title={hint}>
        {title}
        {count !== undefined ? <span className="muted text-sm font-normal"> {count}</span> : null}
      </h2>
      {children}
    </section>
  );
}
