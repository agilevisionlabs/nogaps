import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { searchSchema } from '../../packages/shared/src/validation';
import { splitHighlightSegments } from '@/lib/highlight-search-terms';

describe('Search validation & excerpt highlighting', () => {
  it('validates searchSchema query length, spaceId UUID, and pagination bounds', () => {
    const valid = searchSchema.safeParse({
      query: 'onboarding',
      spaceId: '11111111-1111-4111-8111-111111111111',
      limit: 21,
      offset: 40,
    });
    assert.equal(valid.success, true);

    const minimal = searchSchema.safeParse({ query: 'a' });
    assert.equal(minimal.success, true);

    const maxLen = searchSchema.safeParse({ query: 'x'.repeat(200) });
    assert.equal(maxLen.success, true);

    const overMax = searchSchema.safeParse({ query: 'x'.repeat(201) });
    assert.equal(overMax.success, false);

    const empty = searchSchema.safeParse({ query: '' });
    assert.equal(empty.success, false);

    const badSpace = searchSchema.safeParse({
      query: 'onboarding',
      spaceId: 'not-a-uuid',
    });
    assert.equal(badSpace.success, false);

    const limitZero = searchSchema.safeParse({ query: 'onboarding', limit: 0 });
    assert.equal(limitZero.success, false);

    const limitTooLarge = searchSchema.safeParse({
      query: 'onboarding',
      limit: 101,
    });
    assert.equal(limitTooLarge.success, false);

    const negativeOffset = searchSchema.safeParse({
      query: 'onboarding',
      offset: -1,
    });
    assert.equal(negativeOffset.success, false);

    const offsetTooLarge = searchSchema.safeParse({
      query: 'onboarding',
      offset: 10_001,
    });
    assert.equal(offsetTooLarge.success, false);
  });

  it('splits highlight segments accurately with case-insensitivity, longest-term preference, and regex escaping', () => {
    assert.deepEqual(
      splitHighlightSegments('Complete this onboarding guide', 'onboarding'),
      [
        { text: 'Complete this ', highlighted: false },
        { text: 'onboarding', highlighted: true },
        { text: ' guide', highlighted: false },
      ]
    );

    // Longest-term preference avoids partial highlight of "on" inside "onboarding"
    assert.deepEqual(
      splitHighlightSegments(
        'Onboarding checklist on day one',
        'on onboarding'
      ),
      [
        { text: 'Onboarding', highlighted: true },
        { text: ' checklist ', highlighted: false },
        { text: 'on', highlighted: true },
        { text: ' day ', highlighted: false },
        { text: 'on', highlighted: true },
        { text: 'e', highlighted: false },
      ]
    );

    // Regex special characters are escaped safely
    assert.deepEqual(
      splitHighlightSegments('Use C++ (v2) for speed', 'c++ (v2)'),
      [
        { text: 'Use ', highlighted: false },
        { text: 'C++', highlighted: true },
        { text: ' ', highlighted: false },
        { text: '(v2)', highlighted: true },
        { text: ' for speed', highlighted: false },
      ]
    );

    // Whitespace query returns unmodified single segment
    assert.deepEqual(splitHighlightSegments('Plain text', '   '), [
      { text: 'Plain text', highlighted: false },
    ]);
  });
});
