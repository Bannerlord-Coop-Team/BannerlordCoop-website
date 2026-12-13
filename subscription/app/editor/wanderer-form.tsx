'use client';

import { useState } from 'react';
import { NPC_CULTURE_OPTIONS } from '@/lib/npc-options';
import {
  CHARACTER_NAME_MAX_LENGTH,
  generateWandererStringsXml,
  generateWandererXml,
  NPC_EQUIPMENT_SLOTS,
  WANDERER_DIALOGUE_FIELDS,
  WANDERER_MAX_AGE,
  WANDERER_MIN_AGE,
  type WandererDialogueKey,
  type WandererInput,
} from '@/lib/xml-client';
import {
  isWandererComplete,
  WANDERER_FACE_OPTIONS,
  WANDERER_GEAR_OPTIONS,
  WANDERER_SKILL_OPTIONS,
  WANDERER_VOICE_OPTIONS,
} from '@/lib/wanderer-options';
import { EquipmentPreview } from './equipment-preview';
import { SubmissionPanel } from './submission-panel';
import { TraitSelectors } from './trait-selectors';
import { useCharacterSubmission } from './use-character-submission';

interface WandererFormProps {
  reference: string;
  wandererIdentifier: string;
}

const DIALOGUE_PLACEHOLDERS: Record<WandererDialogueKey, string> = {
  prebackstory: 'How does the Wanderer begin their introduction?',
  backstoryA: 'Where did they come from, and what did they do?',
  backstoryB: 'What experience shaped their skills?',
  backstoryC: 'What brought their former life to an end?',
  response1: 'A sympathetic response the player can choose.',
  response2: 'A doubtful response the player can choose.',
  backstoryD: 'Why should the player hire this Wanderer?',
  genericBackstory: 'A short summary used when their full story is not shown.',
};

function initialWanderer(wandererIdentifier: string): WandererInput {
  return {
    uniqueId: wandererIdentifier,
    displayName: '',
    voice: 'ironic',
    age: 27,
    isFemale: false,
    culture: '',
    skillTemplate: '',
    faceTemplate: '',
    traits: {
      Calculating: 1,
      Generosity: 0,
      Honor: 0,
      Mercy: 0,
      Valor: 1,
    },
    equipment: { head: '', cape: '', body: '', gloves: '', leg: '' },
    dialogue: {
      prebackstory: '',
      backstoryA: '',
      backstoryB: '',
      backstoryC: '',
      response1: '',
      response2: '',
      backstoryD: '',
      genericBackstory: '',
    },
  };
}

export function WandererForm({ reference, wandererIdentifier }: WandererFormProps) {
  const [wanderer, setWanderer] = useState<WandererInput>(
    () => initialWanderer(wandererIdentifier),
  );
  const formValid = isWandererComplete(wanderer);
  const submission = useCharacterSubmission(
    'wanderer',
    () => ({
      xmlContent: generateWandererXml(wanderer),
      stringsContent: generateWandererStringsXml(wanderer),
      userReference: reference,
    }),
    { canSubmit: formValid, failureMessage: 'The Wanderer pull request could not be created.' },
  );

  function update(patch: Partial<WandererInput>) {
    setWanderer((current) => ({ ...current, ...patch }));
    submission.reset();
  }

  return (
    <div
      className="editor-panel"
      id="editor-panel-wanderer"
      role="tabpanel"
      aria-labelledby="editor-tab-wanderer"
    >
      <section className="editor-intro">
        <div className="editor-intro-copy">
          <p className="eyebrow">Recruitable companion commission</p>
          <h1>Create your Wanderer.</h1>
          <p>
            Shape a companion who can enter Calradia&apos;s native tavern pool, tell their
            story, and be recruited into a player&apos;s clan.
          </p>
        </div>
        <div className="reference-card">
          <span>Campaign record</span>
          <code>{reference}</code>
          <small>Assigned from your subscriber record</small>
        </div>
      </section>

      <form className="editor-form" onSubmit={submission.request}>
        <section className="editor-card form-card" aria-labelledby="wanderer-details-title">
          <div className="card-heading">
            <span aria-hidden="true">II</span>
            <div>
              <p className="card-kicker">Companion commission</p>
              <h2 id="wanderer-details-title">Build your Wanderer</h2>
              <p>The internal ID and required Bannerlord template settings are prepared automatically.</p>
            </div>
          </div>

          <section className="form-section" aria-labelledby="wanderer-identity-title">
            <div className="section-heading">
              <h3 id="wanderer-identity-title">Identity</h3>
              <p>Choose the name, age, culture, sex, and voice used by the generated companion.</p>
            </div>
            <div className="field-grid">
              <label className="field field-wide">
                <span>Display name</span>
                <div className="prefixed-input">
                  <span aria-hidden="true">{'{=!}'}</span>
                  <input
                    value={wanderer.displayName}
                    onChange={(event) => update({
                      displayName: event.target.value.slice(0, CHARACTER_NAME_MAX_LENGTH),
                    })}
                    placeholder="Companion name shown in game"
                    maxLength={CHARACTER_NAME_MAX_LENGTH}
                    required
                  />
                </div>
                <p className="field-help">
                  {wanderer.displayName.length}/{CHARACTER_NAME_MAX_LENGTH} characters
                </p>
              </label>

              <label className="field">
                <span>Age</span>
                <input
                  type="number"
                  min={WANDERER_MIN_AGE}
                  max={WANDERER_MAX_AGE}
                  step={1}
                  value={wanderer.age}
                  onChange={(event) => update({ age: Number(event.target.value) })}
                  required
                />
              </label>

              <label className="field">
                <span>Character sex</span>
                <select
                  value={wanderer.isFemale ? 'true' : 'false'}
                  onChange={(event) => update({
                    isFemale: event.target.value === 'true',
                    faceTemplate: '',
                  })}
                >
                  <option value="false">Male</option>
                  <option value="true">Female</option>
                </select>
              </label>

              <label className="field">
                <span>Culture</span>
                <select
                  value={wanderer.culture}
                  onChange={(event) => update({
                    culture: event.target.value,
                    skillTemplate: '',
                    faceTemplate: '',
                  })}
                  required
                >
                  <option value="">Select a culture</option>
                  {NPC_CULTURE_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Voice</span>
                <select
                  value={wanderer.voice}
                  onChange={(event) => update({ voice: event.target.value })}
                  required
                >
                  {WANDERER_VOICE_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          <section className="form-section" aria-labelledby="wanderer-role-title">
            <div className="section-heading">
              <h3 id="wanderer-role-title">Role and appearance</h3>
              <p>Skill sets are native companion archetypes and are grouped by culture.</p>
            </div>
            <div className="field-grid">
              <label className="field">
                <span>Skill archetype</span>
                <select
                  value={wanderer.skillTemplate}
                  onChange={(event) => update({ skillTemplate: event.target.value })}
                  required
                >
                  <option value="">Select an archetype</option>
                  {WANDERER_SKILL_OPTIONS.filter(
                    (option) => option.culture === wanderer.culture,
                  ).map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label} ({option.value})
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Face template</span>
                <select
                  value={wanderer.faceTemplate}
                  onChange={(event) => update({ faceTemplate: event.target.value })}
                  required
                >
                  <option value="">Select a face template</option>
                  {WANDERER_FACE_OPTIONS.filter(
                    (option) => option.culture === wanderer.culture
                      && option.isFemale === wanderer.isFemale,
                  ).map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label} ({option.value})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          <section className="form-section" aria-labelledby="wanderer-personality-title">
            <div className="section-heading">
              <h3 id="wanderer-personality-title">Personality</h3>
              <p>Choose at least one defining trait. Positive and negative values use Bannerlord&apos;s native scale.</p>
            </div>
            <TraitSelectors traits={wanderer.traits} onChange={(traits) => update({ traits })} />
          </section>

          <section className="form-section" aria-labelledby="wanderer-outfit-title">
            <div className="section-heading">
              <h3 id="wanderer-outfit-title">Civilian outfit</h3>
              <p>
                Optional. This catalogue is limited to inexpensive civilian cloth and leather;
                valuable armour is deliberately excluded.
              </p>
            </div>
            <div className="equipment-grid">
              {NPC_EQUIPMENT_SLOTS.map(({ key, label }) => (
                <label className="field" key={key}>
                  <span>{label}</span>
                  <select
                    value={wanderer.equipment[key]}
                    onChange={(event) => update({
                      equipment: { ...wanderer.equipment, [key]: event.target.value },
                    })}
                  >
                    <option value="">None</option>
                    {WANDERER_GEAR_OPTIONS[key].map((option) => (
                      <option value={option.value} key={option.value}>
                        {option.label} ({option.value})
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <EquipmentPreview
              sets={[{ label: 'Civilian outfit', equipment: wanderer.equipment }]}
            />
          </section>

          <section className="form-section" aria-labelledby="wanderer-story-title">
            <div className="section-heading">
              <h3 id="wanderer-story-title">Introduction story</h3>
              <p>All eight entries are required because Bannerlord looks them up by this Wanderer&apos;s unique template ID.</p>
            </div>
            <div className="field-grid dialogue-grid">
              {WANDERER_DIALOGUE_FIELDS.map(({ key, label, maxLength }) => (
                <label className={`field ${key === 'genericBackstory' ? 'field-wide' : ''}`} key={key}>
                  <span>{label}</span>
                  <textarea
                    value={wanderer.dialogue[key]}
                    onChange={(event) => update({
                      dialogue: { ...wanderer.dialogue, [key]: event.target.value.slice(0, maxLength) },
                    })}
                    placeholder={DIALOGUE_PLACEHOLDERS[key]}
                    maxLength={maxLength}
                    required
                  />
                  <p className="field-help">
                    {wanderer.dialogue[key].length}/{maxLength} characters
                  </p>
                </label>
              ))}
            </div>
          </section>

          <SubmissionPanel
            submission={submission}
            formValid={formValid}
            subject="Wanderer"
            prompt="Send this Wanderer to the mod team?"
            detail="This creates one pull request for both XML files and can only be submitted once."
            submitLabel="Submit Wanderer for review"
            submittingLabel="Preparing your Wanderer…"
          />
        </section>
      </form>
    </div>
  );
}
