// What an item holds, per kind, as tables near the top of its page: a
// module's classes, value lists and fields; a class's fields (with range and
// whether each is required) and its rules in plain words; a value list's or
// subset's values; a field's range and the classes that use it. Every name
// that is an item in the schema is a link to it. Row details come from the
// subject view's `linked` records, so no row needs its own request.
import { Fragment, type ReactNode } from 'react';
import type { SubjectIndex, SubjectRecord } from '../api/types';
import {
  type Clause, classFields, kindWord, membersOf, needWord, rangesOf, refSid, rulesRequiring, type RuleWords, ruleWords,
} from '../lib/browse';
import { kindOfSid } from '../lib/draft';
import { Section } from './Section';
import { nameOf, SubjectLink } from './SubjectLink';

type Linked = Record<string, SubjectRecord> | undefined;
type Body = Record<string, unknown>;

/** `A`, `A and B`, `A, B and C` (or `or`). */
export function joinWords(parts: ReactNode[], word: 'and' | 'or' = 'and'): ReactNode {
  return parts.map((p, i) => (
    <Fragment key={i}>
      {i === 0 ? '' : i === parts.length - 1 ? ` ${word} ` : ', '}
      {p}
    </Fragment>
  ));
}

/** A name from the schema, in code type: a link when it is an item of one of `kinds`. */
export function Ref({ name, kinds, index }: { name: string; kinds: string[] | null; index: SubjectIndex | undefined }) {
  const sid = refSid(name, kinds, index);
  return <code>{sid ? <SubjectLink sid={sid} index={index}>{nameOf(sid, index)}</SubjectLink> : name}</code>;
}

export const descriptionOf = (body: Body | undefined): string =>
  typeof body?.description === 'string' ? body.description : '';

/** A description cut to a few lines (the whole text is its tooltip); a dash when there is none. */
function Short({ text }: { text: string }) {
  if (!text) return <span className="muted">—</span>;
  return <span className="clamp-text" title={text}>{text}</span>;
}

/** A field's range: links to classes and value lists, plain words for types. */
export function RangeText({ body, index }: { body: Body; index: SubjectIndex | undefined }) {
  const { names, how } = rangesOf(body);
  if (!names.length) return <span className="muted" title="No range is set, so the schema's default range applies.">default</span>;
  return (
    <>
      {body.multivalued === true ? 'list of ' : ''}
      {how ? `${how} ` : ''}
      {joinWords(names.map((n) => <Ref key={n} name={n} kinds={['class', 'enum']} index={index} />), how === 'all of' ? 'and' : 'or')}
    </>
  );
}

/** A module's classes, value lists, subsets and fields. */
function ModuleContents({ rec, index, linked }: { rec: SubjectRecord; index: SubjectIndex | undefined; linked: Linked }) {
  const members = membersOf(rec, index);
  return (
    <Section title="In this module" count={members.length} testId="contents">
      {members.length === 0 ? (
        <p className="muted text-sm m-0">This module defines nothing itself.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="table contents-table">
            <thead>
              <tr><th>Item</th><th>Kind</th><th>Description</th></tr>
            </thead>
            <tbody>
              {members.map((s) => (
                <tr key={s}>
                  <td className="nowrap"><code><SubjectLink sid={s} index={index} /></code></td>
                  <td className="muted nowrap">{kindWord(kindOfSid(s))}</td>
                  <td><Short text={descriptionOf(linked?.[s]?.payload)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

/** A class's fields: its own, then those it inherits, each with its description (under the name), range and need. */
function ClassFields({ rec, index, linked }: { rec: SubjectRecord; index: SubjectIndex | undefined; linked: Linked }) {
  const groups = classFields(rec, linked);
  const total = groups.reduce((n, g) => n + g.rows.length, 0);
  const byRule = rulesRequiring(Array.isArray(rec.payload.rules) ? rec.payload.rules : []);
  return (
    <Section title="Fields" count={total} testId="contents">
      {total === 0 ? (
        <p className="muted text-sm m-0">This class has no fields.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="table contents-table contents-table--fields">
            <thead>
              <tr><th>Field</th><th className="contents-table__range">Range</th><th className="contents-table__need">Required?</th></tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.from ?? ''}>
                  {g.from ? (
                    <tr className="contents-table__group">
                      <th colSpan={3}>From <Ref name={g.from} kinds={['class']} index={index} />, which this class builds on</th>
                    </tr>
                  ) : null}
                  {g.rows.map((r) => (
                    <tr key={r.name} data-field={r.name}>
                      <td>
                        <code>{r.sid ? <SubjectLink sid={r.sid} index={index}>{r.name}</SubjectLink> : r.name}</code>
                        {r.changedHere ? (
                          <span className="muted text-xs" title="This class changes the field's settings (slot_usage)."> changed here</span>
                        ) : null}
                        {descriptionOf(r.body) ? (
                          <span className="block muted text-xs mt-1"><Short text={descriptionOf(r.body)} /></span>
                        ) : null}
                      </td>
                      <td><RangeText body={r.body} index={index} /></td>
                      <td>
                        {needWord(r.body)}{r.body.identifier === true ? ', identifier' : ''}
                        {needWord(r.body) !== 'required' && byRule.get(r.name) ? (
                          <span className="block muted text-xs">
                            {byRule.get(r.name)!.length === 1 ? 'rule' : 'rules'} {joinWords(byRule.get(r.name)!.map(String))} can require it
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

/** Values (terms) with label, id and description; a subset's also say which value list each is in. */
function ValueTable({ sids, index, linked, withList }: { sids: string[]; index: SubjectIndex | undefined; linked: Linked; withList: boolean }) {
  return (
    <Section title="Values" count={sids.length} testId="contents">
      {sids.length === 0 ? (
        <p className="muted text-sm m-0">No values.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="table contents-table">
            <thead>
              <tr><th>Value</th>{withList ? <th>Value list</th> : null}<th>Id</th><th>Description</th></tr>
            </thead>
            <tbody>
              {sids.map((s) => {
                const list = index?.[s]?.container;
                return (
                  <tr key={s}>
                    <td><SubjectLink sid={s} index={index} className="font-medium" /></td>
                    {withList ? <td className="nowrap">{list ? <code><SubjectLink sid={list} index={index} /></code> : null}</td> : null}
                    <td className="font-mono text-xs muted nowrap">{index?.[s]?.name ?? s}</td>
                    <td><Short text={descriptionOf(linked?.[s]?.payload)} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

/** A field's range, need, list or not, and the classes that use it. */
function FieldSummary({ rec, index, linked }: { rec: SubjectRecord; index: SubjectIndex | undefined; linked: Linked }) {
  const body = rec.payload;
  const ranges = rangesOf(body).names.flatMap((n) => [`class:${n}`, `enum:${n}`]).filter((s) => linked?.[s]);
  const usedBy = (Array.isArray(rec.used_by) ? rec.used_by : []).map(String);
  return (
    <Section title="Field" testId="contents">
      <table className="table contents-table contents-table--rows">
        <tbody>
          <tr>
            <th scope="row">Range</th>
            <td>
              <RangeText body={body} index={index} />
              {ranges.map((s) => (
                <span key={s} className="block muted text-xs mt-1">
                  {kindWord(kindOfSid(s))}: <Short text={descriptionOf(linked?.[s]?.payload)} />
                </span>
              ))}
            </td>
          </tr>
          <tr>
            <th scope="row">Required?</th>
            <td>{needWord(body)}{body.identifier === true ? ', and it identifies the record' : ''}</td>
          </tr>
          <tr>
            <th scope="row">How many</th>
            <td>{body.multivalued === true ? 'a list of values' : 'one value'}</td>
          </tr>
          <tr>
            <th scope="row">Used in</th>
            <td>
              {usedBy.length
                ? joinWords(usedBy.map((c) => <Ref key={c} name={c} kinds={['class']} index={index} />))
                : <span className="muted">No class lists this field.</span>}
            </td>
          </tr>
        </tbody>
      </table>
    </Section>
  );
}

/** A field setting: which field of which class it changes. */
function UsageSummary({ rec, index }: { rec: SubjectRecord; index: SubjectIndex | undefined }) {
  const cls = rec.container ?? (rec.owner_class ? `class:${rec.owner_class}` : null);
  return (
    <Section title="Field setting" testId="contents">
      <p className="text-sm m-0">
        Changes the field <Ref name={rec.name} kinds={['slot']} index={index} />
        {cls ? <> for the class <code><SubjectLink sid={cls} index={index} /></code></> : null}. The changes are under All fields.
      </p>
    </Section>
  );
}

function ClauseText({ clause, index }: { clause: Clause; index: SubjectIndex | undefined }) {
  return (
    <>
      {joinWords(clause.phrases.map((ph, i) => (
        <Fragment key={i}>
          {joinWords(ph.slots.map((s) => <Ref key={s} name={s} kinds={['slot']} index={index} />))}{' '}
          {ph.slots.length > 1 ? ph.many : ph.one}
        </Fragment>
      )), clause.join)}
    </>
  );
}

function RuleText({ words, index }: { words: RuleWords; index: SubjectIndex | undefined }) {
  return (
    <>
      {words.title ? <span className="font-medium">{words.title}: </span> : null}
      <ClauseText clause={words.then} index={index} />
      {words.when ? <> when <ClauseText clause={words.when} index={index} /></> : null}.
      {words.otherwise ? <> Otherwise, <ClauseText clause={words.otherwise} index={index} />.</> : null}
      {words.both ? ' It also holds the other way round.' : null}
      {words.off ? <span className="muted"> (turned off)</span> : null}
      {words.description ? <span className="block muted text-xs mt-1">{words.description}</span> : null}
    </>
  );
}

/** A class's rules, each in plain words; a shape the words do not cover shows as compact data. */
export function Rules({ rules, index }: { rules: unknown[]; index: SubjectIndex | undefined }) {
  return (
    <Section title="Rules" count={rules.length} testId="rules"
      hint="Conditions a record of this class must meet, beyond each field's own settings.">
      <ol className="rule-list text-sm">
        {rules.map((r, i) => {
          const words = ruleWords(r);
          return (
            <li key={i}>
              {words ? <RuleText words={words} index={index} /> : <code className="code-inline">{JSON.stringify(r)}</code>}
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

/** The main contents of an item, by kind; null for kinds with none (a value's page). */
export function ItemContents({ rec, index, linked }: { rec: SubjectRecord; index: SubjectIndex | undefined; linked: Linked }) {
  const rules = Array.isArray(rec.payload.rules) ? rec.payload.rules : [];
  switch (rec.kind) {
    case 'module':
      return <ModuleContents rec={rec} index={index} linked={linked} />;
    case 'class':
      return (
        <>
          <ClassFields rec={rec} index={index} linked={linked} />
          {rules.length ? <Rules rules={rules} index={index} /> : null}
        </>
      );
    case 'enum':
      return <ValueTable sids={membersOf(rec, index)} index={index} linked={linked} withList={false} />;
    case 'subset':
      return <ValueTable sids={membersOf(rec, index)} index={index} linked={linked} withList />;
    case 'slot':
      return <FieldSummary rec={rec} index={index} linked={linked} />;
    case 'usage':
      return <UsageSummary rec={rec} index={index} />;
    default:
      return null;
  }
}
