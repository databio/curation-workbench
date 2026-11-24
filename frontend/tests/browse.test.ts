// The browsing helpers (lib/browse.ts, lib/search.ts) on plain data.
import { describe, expect, it } from 'vitest';
import type { Question, ReviewIndex, SubjectIndex, SubjectRecord } from '../src/api/types';
import {
  ancestorsOf, classFields, moduleLayers, needWord, openSuggestions, rangesOf, refKinds, refSid, type RuleWords, ruleWords,
  rulesRequiring, trail,
} from '../src/lib/browse';
import { searchItems } from '../src/lib/search';

const row = (kind: string, name: string, container: string | null, layer: number | null = 1, over = {}) =>
  ({ kind, name, label: name, slug: `${kind}-${name}`.toLowerCase(), hash: 'h', container, layer, retired: false, state: 'open' as const, score: 1, ...over });

export const INDEX: SubjectIndex = {
  'module:geo': row('module', 'geo', null, 2),
  'module:base': row('module', 'base', null, 1),
  'module:root': row('module', 'root', null, 0),
  'class:Geo': row('class', 'Geo', 'module:geo', 2),
  'class:Thing': row('class', 'Thing', 'module:base'),
  'slot:has_edges': row('slot', 'has_edges', 'module:geo', 2),
  'slot:weights': row('slot', 'weights', 'module:geo', 2),
  'slot:kind': row('slot', 'kind', 'module:geo', 2),
  'slot:thing_id': row('slot', 'thing_id', 'module:base'),
  'enum:ValueType': row('enum', 'ValueType', 'module:geo', 2),
  'term:T_1': row('term', 'T_1', 'enum:ValueType', 2, { label: 'integer' }),
  'term:T_2': row('term', 'T_2', 'enum:ValueType', 2, { label: 'peaks called' }),
  'subset:numbers': row('subset', 'numbers', 'module:geo', 2),
  'term:T_9': row('term', 'T_9', null, null, { label: 'gone', retired: true }),
};

const rec = (sid: string, payload: Record<string, unknown>, over: Partial<SubjectRecord> = {}): SubjectRecord => {
  const [kind, name] = sid.split(':');
  return { sid, kind, name, slug: sid, hash: 'h', payload, ...over };
};

/** A rule's words as one plain sentence, the way the page reads it. */
function sentence(w: RuleWords | null): string | null {
  if (!w) return null;
  const names = (s: string[]) => (s.length > 1 ? `${s.slice(0, -1).join(', ')} and ${s[s.length - 1]}` : s[0]);
  const clause = (c: RuleWords['then']) => c.phrases
    .map((p) => `${names(p.slots)} ${p.slots.length > 1 ? p.many : p.one}`).join(` ${c.join} `);
  return `${clause(w.then)}${w.when ? ` when ${clause(w.when)}` : ''}.${w.otherwise ? ` Otherwise, ${clause(w.otherwise)}.` : ''}`;
}

describe('rules in plain words', () => {
  const when = (slot: string) => ({ slot_conditions: { [slot]: { equals_number: true } } });
  const need = (slot: string) => ({ slot_conditions: { [slot]: { required: true } } });

  it('says "X is required when Y is true", and joins fields that share what is said of them', () => {
    expect(sentence(ruleWords({ preconditions: when('has_lengths'), postconditions: need('lengths_constant') })))
      .toBe('lengths_constant is required when has_lengths is true.');
    expect(sentence(ruleWords({ preconditions: when('has_edges'), postconditions: { all_of: [need('a'), need('b'), need('c')] } })))
      .toBe('a, b and c are required when has_edges is true.');
    expect(sentence(ruleWords({
      preconditions: { slot_conditions: { kind: { equals_string: 'peak' } } },
      postconditions: { slot_conditions: { width: { minimum_value: 1, maximum_value: 9 } } },
      elseconditions: { slot_conditions: { width: { value_presence: 'ABSENT' } } },
    }))).toBe('width is at least 1 and width is at most 9 when kind is "peak". Otherwise, width is empty.');
    expect(sentence(ruleWords({ postconditions: { any_of: [need('a'), need('b')] } }))).toBe('a is required or b is required.');
  });

  it('keeps the title, description, and whether it is off or holds both ways', () => {
    const w = ruleWords({ title: 'Edges', description: 'Why.', deactivated: true, bidirectional: true, postconditions: need('a') });
    expect(w).toMatchObject({ title: 'Edges', description: 'Why.', off: true, both: true });
  });

  it('gives up (null) on a shape it cannot phrase, so the page shows the data', () => {
    expect(ruleWords({ postconditions: { none_of: [need('a')] } })).toBeNull();
    expect(ruleWords({ postconditions: { slot_conditions: { a: { has_member: { range: 'X' } } } } })).toBeNull();
    expect(ruleWords({ preconditions: when('a') })).toBeNull();                       // nothing it requires
    expect(ruleWords({ postconditions: need('a'), open_world: true })).toBeNull();    // a key it does not know
    expect(ruleWords({ preconditions: { any_of: [] }, postconditions: need('a') })).toBeNull();
  });

  it('knows which fields each rule can require', () => {
    const rules = [{ preconditions: when('x'), postconditions: need('a') }, { postconditions: { all_of: [need('a'), need('b')] } },
      { postconditions: { none_of: [need('c')] } }];
    expect([...rulesRequiring(rules)]).toEqual([['a', [1, 2]], ['b', [2]]]);
  });
});

describe('references', () => {
  it('turns a name into an item, by the kinds its key names', () => {
    expect(refKinds('is_a', 'class')).toEqual(['class']);
    expect(refKinds('is_a', 'slot')).toEqual(['slot']);
    expect(refKinds('description', 'class')).toBeNull();
    expect(refSid('ValueType', refKinds('range', 'slot'), INDEX)).toBe('enum:ValueType');
    expect(refSid('Geo', refKinds('range', 'slot'), INDEX)).toBe('class:Geo');
    expect(refSid('boolean', refKinds('range', 'slot'), INDEX)).toBeNull();          // a type, not an item
    expect(refSid('T_1', refKinds('members', 'enum'), INDEX)).toBe('term:T_1');
    expect(refSid('geo', refKinds('imports', 'module'), INDEX)).toBe('module:geo');
    expect(refSid({ a: 1 }, ['class'], INDEX)).toBeNull();
  });

  it('reads a range, or the ranges of any_of branches', () => {
    expect(rangesOf({ range: 'Geo' })).toEqual({ names: ['Geo'], how: null });
    expect(rangesOf({ any_of: [{ range: 'A' }, { range: 'B' }, {}] })).toEqual({ names: ['A', 'B'], how: 'any of' });
    expect(rangesOf({})).toEqual({ names: [], how: null });
  });
});

describe('structure', () => {
  it('follows the container chain up to the module', () => {
    expect(trail('term:T_1', INDEX)).toEqual(['module:geo', 'enum:ValueType', 'term:T_1']);
    expect(trail('module:geo', INDEX)).toEqual(['module:geo']);
    expect(trail('term:T_9', INDEX)).toEqual(['term:T_9']);
  });

  it('groups live modules by layer, lowest first, with what each defines', () => {
    const groups = moduleLayers(INDEX);
    expect(groups.map((g) => [g.layer, g.modules.map((m) => m.sid)])).toEqual([
      [0, ['module:root']], [1, ['module:base']], [2, ['module:geo']],
    ]);
    expect(groups[2].modules[0]).toEqual({
      sid: 'module:geo', classes: ['class:Geo'], enums: ['enum:ValueType'], subsets: ['subset:numbers'], fields: 3,
    });
    // A schema without layers: one group.
    const flat = Object.fromEntries(Object.entries(INDEX).map(([k, r]) => [k, { ...r, layer: null }]));
    expect(moduleLayers(flat).map((g) => g.layer)).toEqual([null]);
  });
});

describe('class fields', () => {
  const linked: Record<string, SubjectRecord> = {
    'class:Thing': rec('class:Thing', { slots: ['thing_id', 'kind'], slot_usage: { kind: { recommended: true } } }),
    'class:Mix': rec('class:Mix', { slots: ['weights'] }),
    'slot:thing_id': rec('slot:thing_id', { range: 'string', required: true, identifier: true, description: 'Its id.' }),
    'slot:kind': rec('slot:kind', { range: 'ValueType' }),
    'slot:weights': rec('slot:weights', { range: 'float', multivalued: true }),
    'slot:has_edges': rec('slot:has_edges', { range: 'boolean', required: true }),
  };
  const geo = rec('class:Geo', {
    is_a: 'Thing', mixins: ['Mix'], slots: ['has_edges', 'thing_id'],
    attributes: { note: { range: 'string', description: 'A note.' } },
    slot_usage: { kind: { required: true } },
  });

  it('lists the class own fields, then each ancestor, a field only once, with slot_usage changes applied', () => {
    expect(ancestorsOf('Geo', { ...linked, [geo.sid]: geo })).toEqual(['Thing', 'Mix']);
    const groups = classFields(geo, linked);
    expect(groups.map((g) => [g.from, g.rows.map((r) => r.name)])).toEqual([
      [null, ['has_edges', 'thing_id', 'note']], ['Thing', ['kind']], ['Mix', ['weights']],
    ]);
    const kind = groups[1].rows[0];
    expect(kind).toMatchObject({ sid: 'slot:kind', changedHere: true, body: { range: 'ValueType', recommended: true, required: true } });
    expect(needWord(kind.body)).toBe('required');                 // the class's own change wins
    expect(groups[0].rows[2]).toMatchObject({ sid: null, body: { description: 'A note.' } });   // an attribute
    expect(needWord(groups[2].rows[0].body)).toBe('optional');
  });
});

describe('search and open suggestions', () => {
  it('matches name, label, id or container, as the queue does; exact names first', () => {
    expect(searchItems(INDEX, 'peaks')).toEqual(['term:T_2']);
    expect(searchItems(INDEX, 'Value Type')).toEqual(['enum:ValueType', 'term:T_1', 'term:T_2']);  // the list, then its values
    expect(searchItems(INDEX, 'geo').slice(0, 2)).toEqual(['class:Geo', 'module:geo']);
    expect(searchItems(INDEX, '', 'enum')).toEqual(['enum:ValueType']);
    expect(searchItems(INDEX, 'has', 'class')).toEqual([]);
    expect(searchItems(INDEX, '')).toEqual([]);
  });

  it("counts each item's rows in the Review queue: a person's suggestion first, then each review type", () => {
    const review = { tracks: [{ id: 'schema', title: 'Schema', kinds: [], total: 2, types: [
      { id: 'fields', title: 'Fields', count: 2, sids: ['slot:kind', 'class:Geo'], sources: { 'slot:kind': 'check', 'class:Geo': 'ai' } },
    ] }] } as unknown as ReviewIndex;
    const q = (sid: string, review_type: string, total: number, state: 'open' | 'resolved' = 'open') =>
      ({ sid, review_type, state, total, stale: 0, answers: [], outcome: null, decision_id: null, mine: null }) as Question;
    const open = openSuggestions(review, [q('slot:kind', 'subject', 2), q('slot:kind', 'schema/fields', 1), q('class:Geo', 'subject', 0),
      q('term:T_1', 'subject', 3, 'resolved')]);
    expect(open.get('slot:kind')?.map((s) => [s.key, s.title, s.source, s.votes])).toEqual([
      ['slot:kind|subject', null, 'person', 2], ['slot:kind|schema/fields', 'Schema: Fields', 'check', 1],
    ]);
    expect(open.get('class:Geo')?.map((s) => s.key)).toEqual(['class:Geo|schema/fields']);   // no votes: no person row
    expect(open.get('term:T_1')).toBeUndefined();                                            // resolved
  });
});
