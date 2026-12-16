import { describe, expect, it } from 'vitest';
import { contributorReference, subscriberCharacterIdentifier } from '../lib/identity';

describe('subscriber identity', () => {
  it('keeps the contributor reference scheme fixed, because open branches and PRs are found by it', () => {
    expect(contributorReference('patreon', '123')).toBe('patreon-e70ac155e4d0bdc7');
  });

  it('takes the character identifier from the first 8 hex characters of the row UUID', () => {
    expect(subscriberCharacterIdentifier('4A76DB7C-6cf6-4698-a2e5-2d2bbf758e14')).toBe('4a76db7c');
  });

  it('rejects a row ID that is not a UUID', () => {
    expect(() => subscriberCharacterIdentifier('4a76db7c')).toThrow(TypeError);
  });
});
