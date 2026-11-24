// Plain-data helpers for browsing the schema: which item a name in a payload
// points at, an item's trail (its container chain), modules by layer, a
// class's fields, the open suggestions on each item, and class rules in
// plain words. Pages render these; nothing here draws anything.
import type { Question, ReviewIndex, SubjectIndex, SubjectRecord, SuggestedBy } from '../api/types';

/** A subject kind in plain words, singular and plural. */
const KIND_WORDS: Record<string, [string, string]> = {
  class: ['class', 'classes'],
  slot: ['field', 'fields'],
  usage: ['field setting', 'field settings'],
  enum: ['value list', 'value lists'],
  term: ['value', 'values'],
  subset: ['subset', 'subsets'],
  module: ['module', 'modules'],
};
export const kindWord = (kind: string, n = 1) => (KIND_WORDS[kind] ?? [kind, `${kind}s`])[n === 1 ? 0 : 1];

/** The order kinds are listed in: the schema's structure, outside in. */
export const KIND_ORDER = ['module', 'class', 'enum', 'subset', 'slot', 'usage', 'term'];
const kindRank = (k: string) => (KIND_ORDER.includes(k) ? KIND_ORDER.indexOf(k) : KIND_ORDER.length);

// ------------------------------------------------------------------ references

/** Payload keys that name other items, and the kinds they can name (`self`: the item's own kind). */
const REF_KEYS: Record<string, string[]> = {
  is_a: ['self'],
  mixins: ['self'],
  union_of: ['self'],
  apply_to: ['self'],
  slots: ['slot'],
  range: ['class', 'enum'],
  domain: ['class'],
  imports: ['module'],
  in_subset: ['subset'],
  members: ['term'],
  see_also: ['term'],
  enum: ['enum'],
};

/** The kinds a payload key on a `kind` item names, or null when it names none. */
export function refKinds(key: string, kind: string): string[] | null {
  const kinds = REF_KEYS[key];
  return kinds ? kinds.map((k) => (k === 'self' ? kind : k)) : null;
}

/** The SID `value` names as one of `kinds`, or null when there is no such item. */
export function refSid(value: unknown, kinds: string[] | null, index: SubjectIndex | undefined): string | null {
  if (!kinds || !index || (typeof value !== 'string' && typeof value !== 'number')) return null;
  for (const k of kinds) {
    const sid = `${k}:${value}`;
    if (index[sid]) return sid;
  }
  return null;
}

/** The ranges a field names: its `range`, or the ranges of its `any_of` (and like) branches. */
export function rangesOf(body: Record<string, unknown>): { names: string[]; how: 'any of' | 'exactly one of' | 'all of' | null } {
  if (typeof body.range === 'string' && body.range) return { names: [body.range], how: null };
  for (const [key, how] of [['any_of', 'any of'], ['exactly_one_of', 'exactly one of'], ['all_of', 'all of']] as const) {
    const branches = body[key];
    if (!Array.isArray(branches)) continue;
    const names = branches.map((b) => (b && typeof b === 'object' ? (b as Record<string, unknown>).range : null))
      .filter((r): r is string => typeof r === 'string' && !!r);
    if (names.length) return { names, how };
  }
  return { names: [], how: null };
}

// ------------------------------------------------------------------ structure

/** The container chain of `sid`, outermost first, ending with the item itself. */
export function trail(sid: string, index: SubjectIndex | undefined): string[] {
  const out = [sid];
  let at = index?.[sid]?.container ?? null;
  while (at && !out.includes(at)) {
    out.unshift(at);
    at = index?.[at]?.container ?? null;
  }
  return out;
}

export interface ModuleRow {
  sid: string;
  classes: string[];
  enums: string[];
  subsets: string[];
  fields: number;
}

export interface LayerGroup {
  /** null: modules with no layer (or a schema without layers). */
  layer: number | null;
  modules: ModuleRow[];
}

/**
 * Every live module with what it defines (from the index's containers),
 * grouped by layer, lowest first; modules with no layer come last. Names
 * sort within each list.
 */
export function moduleLayers(index: SubjectIndex | undefined): LayerGroup[] {
  if (!index) return [];
  const rows = new Map<string, ModuleRow>();
  for (const [sid, r] of Object.entries(index)) {
    if (r.kind === 'module' && !r.retired) rows.set(sid, { sid, classes: [], enums: [], subsets: [], fields: 0 });
  }
  const byName = (a: string, b: string) => (index[a].name < index[b].name ? -1 : index[a].name > index[b].name ? 1 : 0);
  for (const [sid, r] of Object.entries(index)) {
    const row = r.container && !r.retired ? rows.get(r.container) : undefined;
    if (!row) continue;
    if (r.kind === 'class') row.classes.push(sid);
    else if (r.kind === 'enum') row.enums.push(sid);
    else if (r.kind === 'subset') row.subsets.push(sid);
    else if (r.kind === 'slot') row.fields += 1;
  }
  const groups = new Map<number | null, ModuleRow[]>();
  for (const row of [...rows.values()].sort((a, b) => byName(a.sid, b.sid))) {
    row.classes.sort(byName);
    row.enums.sort(byName);
    row.subsets.sort(byName);
    const layer = index[row.sid].layer ?? null;
    groups.set(layer, [...(groups.get(layer) ?? []), row]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a - b))
    .map(([layer, modules]) => ({ layer, modules }));
}

/** The SIDs of the items `rec` contains, by kind order then as given. */
export function membersOf(rec: SubjectRecord, index: SubjectIndex | undefined): string[] {
  const listed = Array.isArray(rec.members) ? rec.members : Object.entries(index ?? {})
    .filter(([, r]) => r.container === rec.sid).map(([s]) => s);
  return listed.map((s, i) => ({ s, i, k: kindRank(s.split(':', 1)[0]) }))
    .sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.s);
}

// ------------------------------------------------------------------ class fields

type Body = Record<string, unknown>;
const obj = (v: unknown): Body => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Body) : {});

/** A class's ancestors by name (is_a, then mixins, all the way up), nearest first. */
export function ancestorsOf(name: string, records: Record<string, SubjectRecord>): string[] {
  const out: string[] = [];
  const todo = [name];
  while (todo.length) {
    const body = records[`class:${todo.shift()}`]?.payload ?? {};
    const parents = [...(typeof body.is_a === 'string' ? [body.is_a] : []), ...(Array.isArray(body.mixins) ? body.mixins.map(String) : [])];
    for (const p of parents) {
      if (p !== name && !out.includes(p)) {
        out.push(p);
        todo.push(p);
      }
    }
  }
  return out;
}

export interface FieldRow {
  name: string;
  /** The field's SID; null for an attribute (a field defined inside the class). */
  sid: string | null;
  /** The field's settings here: the field's own, with every `slot_usage` change down to this class applied. */
  body: Body;
  /** This class changes the field (its `slot_usage`). */
  changedHere: boolean;
}

export interface FieldGroup {
  /** null: the class's own fields; else the ancestor they come from. */
  from: string | null;
  rows: FieldRow[];
}

/**
 * A class's fields: its own first, then each ancestor's (nearest first), a
 * field listed twice only the first time. Settings come from the field
 * (`linked`) or the class's `attributes`, then `slot_usage` changes, the
 * farthest ancestor's first and the class's own last.
 */
export function classFields(rec: SubjectRecord, linked: Record<string, SubjectRecord> | undefined): FieldGroup[] {
  const records = { ...(linked ?? {}), [rec.sid]: rec };
  const chain = [rec.name, ...ancestorsOf(rec.name, records)];
  const bodyOf = (c: string) => records[`class:${c}`]?.payload ?? {};
  const own = obj(rec.payload.slot_usage);
  const seen = new Set<string>();
  const groups: FieldGroup[] = [];
  for (const c of chain) {
    const body = bodyOf(c);
    const attributes = obj(body.attributes);
    const names = [...(Array.isArray(body.slots) ? body.slots.map(String) : []), ...Object.keys(attributes)];
    const rows: FieldRow[] = [];
    for (const name of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      const isAttribute = name in attributes;
      const base = isAttribute ? obj(attributes[name]) : records[`slot:${name}`]?.payload ?? {};
      const changes = [...chain].reverse().map((x) => obj(obj(bodyOf(x).slot_usage)[name]));
      rows.push({
        name, sid: isAttribute ? null : `slot:${name}`, body: Object.assign({}, base, ...changes), changedHere: name in own,
      });
    }
    if (rows.length) groups.push({ from: c === rec.name ? null : c, rows });
  }
  return groups;
}

/** "required", "recommended" or "optional". */
export function needWord(body: Body): 'required' | 'recommended' | 'optional' {
  return body.required === true ? 'required' : body.recommended === true ? 'recommended' : 'optional';
}

// ------------------------------------------------------------------ open suggestions

/** The person-suggestion review type (a vote on the item itself), as ReviewPanel names it. */
const SUBJECT = 'subject';

export interface OpenSuggestion {
  /** The queue row's key: `<sid>|<track>/<type>` or `<sid>|subject`. */
  key: string;
  /** The review type; both empty for a person's suggestion. */
  track: string;
  type: string;
  /** `"<track title>: <type title>"`; null for a person's suggestion. */
  title: string | null;
  source: SuggestedBy | 'person';
  votes: number;
}

/**
 * The Review queue's rows on each item, by SID: a person's suggestion first,
 * then each review type that lists it, in the index's order.
 */
export function openSuggestions(review: ReviewIndex | undefined, questions: Question[] | undefined): Map<string, OpenSuggestion[]> {
  const votes = new Map<string, number>();
  for (const q of questions ?? []) votes.set(`${q.sid}|${q.review_type}`, q.total);
  const out = new Map<string, OpenSuggestion[]>();
  const add = (sid: string, s: OpenSuggestion) => out.set(sid, [...(out.get(sid) ?? []), s]);
  for (const q of questions ?? []) {
    if (q.review_type === SUBJECT && q.state === 'open' && q.total + q.stale > 0) {
      add(q.sid, { key: `${q.sid}|${SUBJECT}`, track: '', type: '', title: null, source: 'person', votes: q.total });
    }
  }
  for (const t of review?.tracks ?? []) {
    for (const ty of t.types) {
      for (const sid of ty.sids ?? []) {
        const key = `${sid}|${t.id}/${ty.id}`;
        add(sid, { key, track: t.id, type: ty.id, title: `${t.title}: ${ty.title}`, source: ty.sources?.[sid] ?? 'none', votes: votes.get(key) ?? 0 });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ rules in words

/** One or more fields and what is true of them: "`a` and `b` are required". */
export interface Phrase {
  slots: string[];
  /** After one field: "is required". */
  one: string;
  /** After several: "are required". */
  many: string;
}

export interface Clause {
  join: 'and' | 'or';
  phrases: Phrase[];
}

export interface RuleWords {
  title: string | null;
  then: Clause;
  when: Clause | null;
  otherwise: Clause | null;
  /** The rule also holds the other way round. */
  both: boolean;
  description: string | null;
  off: boolean;
}

const quote = (v: unknown) => (typeof v === 'string' ? `"${v}"` : String(v));
const p = (one: string, many: string) => ({ one, many });

/** What one slot condition says about its field, or null for a shape these words do not cover. */
function conditionWords(cond: Body): { one: string; many: string }[] | null {
  const out: { one: string; many: string }[] = [];
  for (const [k, v] of Object.entries(cond)) {
    switch (k) {
      case 'required': out.push(v ? p('is required', 'are required') : p('is optional', 'are optional')); break;
      case 'recommended': if (v) out.push(p('is recommended', 'are recommended')); else return null; break;
      case 'equals_string':
      case 'equals_number': out.push(p(`is ${quote(v)}`, `are ${quote(v)}`)); break;
      case 'equals_string_in':
        if (!Array.isArray(v)) return null;
        out.push(p(`is one of ${v.map(quote).join(', ')}`, `are each one of ${v.map(quote).join(', ')}`));
        break;
      case 'equals_expression': out.push(p(`equals ${String(v)}`, `equal ${String(v)}`)); break;
      case 'value_presence':
        if (v === 'PRESENT') out.push(p('is filled in', 'are filled in'));
        else if (v === 'ABSENT') out.push(p('is empty', 'are empty'));
        else return null;
        break;
      case 'minimum_value': out.push(p(`is at least ${String(v)}`, `are at least ${String(v)}`)); break;
      case 'maximum_value': out.push(p(`is at most ${String(v)}`, `are at most ${String(v)}`)); break;
      case 'pattern': out.push(p(`matches ${String(v)}`, `match ${String(v)}`)); break;
      case 'range': out.push(p(`is a ${String(v)}`, `are each a ${String(v)}`)); break;
      case 'multivalued': out.push(v ? p('holds a list', 'hold lists') : p('holds one value', 'hold one value each')); break;
      case 'minimum_cardinality': out.push(p(`has at least ${String(v)} values`, `have at least ${String(v)} values`)); break;
      case 'maximum_cardinality': out.push(p(`has at most ${String(v)} values`, `have at most ${String(v)} values`)); break;
      default: return null;
    }
  }
  return out.length ? out : null;
}

/** A class expression (`slot_conditions`, `all_of`, `any_of`) as one clause, or null. */
function expressionWords(expr: unknown): Clause | null {
  const e = obj(expr);
  const keys = Object.keys(e);
  if (!keys.length) return null;
  if (keys.length === 1 && Array.isArray(e.any_of)) {
    // Each branch must be one phrase: "`a` is true or `b` is true".
    const branches = e.any_of.map(expressionWords);
    if (!branches.length || branches.some((b) => !b || b.phrases.length !== 1)) return null;
    return { join: 'or', phrases: branches.map((b) => b!.phrases[0]) };
  }
  const phrases: Phrase[] = [];
  for (const [k, v] of Object.entries(e)) {
    if (k === 'slot_conditions') {
      for (const [slot, cond] of Object.entries(obj(v))) {
        const words = conditionWords(obj(cond));
        if (!words) return null;
        for (const w of words) phrases.push({ slots: [slot], ...w });
      }
    } else if (k === 'all_of' && Array.isArray(v)) {
      for (const sub of v.map(expressionWords)) {
        if (!sub || (sub.join === 'or' && sub.phrases.length > 1)) return null;
        phrases.push(...sub.phrases);
      }
    } else {
      return null;
    }
  }
  if (!phrases.length) return null;
  // "`a` is required and `b` is required" -> "`a` and `b` are required".
  const merged: Phrase[] = [];
  for (const ph of phrases) {
    const same = merged.find((m) => m.one === ph.one);
    if (same) same.slots.push(...ph.slots.filter((s) => !same.slots.includes(s)));
    else merged.push({ ...ph, slots: [...ph.slots] });
  }
  return { join: 'and', phrases: merged };
}

const RULE_KEYS = new Set(['preconditions', 'postconditions', 'elseconditions', 'description', 'title', 'deactivated', 'bidirectional', 'rank']);

/** A class rule in words, or null when it has a shape these words do not cover (show it as data then). */
export function ruleWords(rule: unknown): RuleWords | null {
  const r = obj(rule);
  if (Object.keys(r).some((k) => !RULE_KEYS.has(k))) return null;
  const then = expressionWords(r.postconditions);
  if (!then) return null;
  const when = r.preconditions === undefined ? null : expressionWords(r.preconditions);
  const otherwise = r.elseconditions === undefined ? null : expressionWords(r.elseconditions);
  if ((r.preconditions !== undefined && !when) || (r.elseconditions !== undefined && !otherwise)) return null;
  return {
    title: typeof r.title === 'string' ? r.title : null,
    then, when, otherwise,
    both: r.bidirectional === true,
    description: typeof r.description === 'string' ? r.description : null,
    off: r.deactivated === true,
  };
}

/** {field: [rule numbers, from 1]}: the fields each of `rules` makes required (in words it can phrase). */
export function rulesRequiring(rules: unknown[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  rules.forEach((rule, i) => {
    for (const clause of [ruleWords(rule)?.then, ruleWords(rule)?.otherwise]) {
      for (const ph of clause?.phrases ?? []) {
        if (ph.one !== 'is required') continue;
        for (const s of ph.slots) if (!out.get(s)?.includes(i + 1)) out.set(s, [...(out.get(s) ?? []), i + 1]);
      }
    }
  });
  return out;
}
