// Label on the left, value on the right: the one way this site states a fact.
// A question card's answers are rows of the same shape (`Row`).
import { Fragment, useState } from 'react';
import type { Item, Ref } from '../api/types';

/** A list of facts; put `Fact`s inside. */
export function Facts({ children }: { children: React.ReactNode }) {
  return <dl className="facts">{children}</dl>;
}

export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="row">
      <dt className="row__label">{label}</dt>
      <dd className="row__value">{children}</dd>
    </div>
  );
}

/** The same shape outside a fact list: something to answer, under its label. */
export function Row({ label, name, children }: { label: string; name?: string; children: React.ReactNode }) {
  return (
    <div className="row row--answer" role="group" aria-label={name ? `${label}: ${name}` : label}>
      <div className="row__label">{label}</div>
      <div className="row__value">{children}</div>
    </div>
  );
}

/** A named thing: a link when it has a page, then its id and a few words about it. */
export function RefText({ text, href, id, note, code }: Partial<Ref> & { text: string; id?: string | null }) {
  const name = code ? <code>{text}</code> : text;
  return (
    <>
      {href ? <a href={href} target="_blank" rel="noreferrer">{name}{'\u00a0'}↗</a> : name}
      {id ? <> <code className="muted">{id}</code></> : null}
      {note ? <span className="muted"> · {note}</span> : null}
    </>
  );
}

const SHOWN = 12;

/** One value as it is; several with notes or code one per line; plain names in a run, the rest behind a button. */
function Refs({ refs }: { refs: Ref[] }) {
  const [all, setAll] = useState(false);
  if (refs.length > 1 && refs.some((r) => r.note || r.code)) {
    return <>{refs.map((r) => <div key={r.text}><RefText {...r} /></div>)}</>;
  }
  // Never hide just one or two names behind a button.
  const shown = all || refs.length <= SHOWN + 2 ? refs : refs.slice(0, SHOWN);
  return (
    <>
      {shown.map((r, i) => <Fragment key={r.text}>{i ? ', ' : ''}<RefText {...r} /></Fragment>)}
      {shown.length < refs.length ? (
        <>, <button type="button" className="link-button" onClick={() => setAll(true)}>and {refs.length - shown.length} more</button></>
      ) : null}
    </>
  );
}

/** What an item is: its name, its definition, then the rows the server built for its kind. */
export function ItemFacts({ item, hideDescription = false }: { item: Item; hideDescription?: boolean }) {
  return (
    <>
      <Fact label={item.labels.name}>
        <h2 className="question__name"><RefText text={item.title} href={item.browse} /></h2>
      </Fact>
      {hideDescription ? null : (
        <Fact label={item.labels.description}>
          {item.description ? <span className="prewrap">{item.description.trim()}</span>
            : <span className="muted">No {item.labels.description.toLowerCase()} yet.</span>}
        </Fact>
      )}
      {item.facts.map((f) => (
        <Fact key={f.label} label={f.refs.length > SHOWN ? `${f.label} (${f.refs.length})` : f.label}><Refs refs={f.refs} /></Fact>
      ))}
    </>
  );
}
