'use client';

import {
  hasPersonalityTrait,
  PERSONALITY_TRAIT_OPTIONS,
  type PersonalityTraits,
  type PersonalityTraitValue,
} from '@/lib/character-options';

interface TraitSelectorsProps {
  traits: PersonalityTraits;
  onChange: (traits: PersonalityTraits) => void;
}

/** One -1/0/+1 selector per personality trait, with a hint until one is non-neutral. */
export function TraitSelectors({ traits, onChange }: TraitSelectorsProps) {
  return (
    <>
      <div className="equipment-grid">
        {PERSONALITY_TRAIT_OPTIONS.map((option) => (
          <label className="field" key={option.value}>
            <span>{option.label}</span>
            <select
              value={traits[option.value]}
              onChange={(event) => onChange({
                ...traits,
                [option.value]: Number(event.target.value) as PersonalityTraitValue,
              })}
            >
              <option value={-1}>Negative (-1)</option>
              <option value={0}>Neutral (omit)</option>
              <option value={1}>Positive (+1)</option>
            </select>
          </label>
        ))}
      </div>
      {!hasPersonalityTrait(traits) ? <p className="field-help">Choose at least one non-neutral trait.</p> : null}
    </>
  );
}
