'use client';

import { FormEvent, useState } from 'react';
import { NPC_CULTURE_OPTIONS, isNpcCulture } from '@/lib/npc-options';
import {
  CHARACTER_NAME_MAX_LENGTH,
  generateWandererStringsXml,
  generateWandererXml,
  NPC_EQUIPMENT_SLOTS,
  WANDERER_DIALOGUE_FIELDS,
  WANDERER_TRAIT_IDS,
  type NpcEquipmentKey,
  type WandererDialogueKey,
  type WandererInput,
  type WandererTraitKey,
  type WandererTraitValue,
} from '@/lib/xml-client';
import {
  isWandererFaceTemplate,
  isWandererGearValue,
  isWandererSkillTemplate,
  isWandererVoice,
  WANDERER_FACE_OPTIONS,
  WANDERER_GEAR_OPTIONS,
  WANDERER_SKILL_OPTIONS,
  WANDERER_TRAIT_OPTIONS,
  WANDERER_VOICE_OPTIONS,
} from '@/lib/wanderer-options';
import { EquipmentPreview } from './equipment-preview';
import { SubmissionConfirmation } from './submission-confirmation';
import { withBasePath } from '@/lib/base-path';

interface WandererFormProps {
  reference: string;
  wandererIdentifier: string;
}

type SubmissionState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'error'; message: string }
  | { kind: 'success'; prUrl: string };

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
  const [submission, setSubmission] = useState<SubmissionState>({ kind: 'idle' });
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const hasTrait = WANDERER_TRAIT_IDS.some((trait) => wanderer.traits[trait] !== 0);
  const equipmentValid = NPC_EQUIPMENT_SLOTS.every(
    ({ key }) => !wanderer.equipment[key]
      || isWandererGearValue(key, wanderer.equipment[key]),
  );
  const dialogueValid = WANDERER_DIALOGUE_FIELDS.every(({ key, maxLength }) => {
    const length = wanderer.dialogue[key].trim().length;
    return length > 0 && length <= maxLength;
  });
  const formValid = wanderer.displayName.trim().length > 0
    && wanderer.displayName.trim().length <= CHARACTER_NAME_MAX_LENGTH
    && Number.isInteger(wanderer.age)
    && wanderer.age >= 18
    && wanderer.age <= 60
    && isNpcCulture(wanderer.culture)
    && isWandererVoice(wanderer.voice)
    && isWandererSkillTemplate(wanderer.skillTemplate, wanderer.culture)
    && isWandererFaceTemplate(wanderer.faceTemplate, wanderer.culture, wanderer.isFemale)
    && hasTrait
    && equipmentValid
    && dialogueValid;

  function updateText(field: 'displayName', value: string, maximumLength: number) {
    setWanderer((current) => ({ ...current, [field]: value.slice(0, maximumLength) }));
    setSubmission({ kind: 'idle' });
  }

  function updateDialogue(
    field: WandererDialogueKey,
    value: string,
    maximumLength: number,
  ) {
    setWanderer((current) => ({
      ...current,
      dialogue: { ...current.dialogue, [field]: value.slice(0, maximumLength) },
    }));
    setSubmission({ kind: 'idle' });
  }

  function updateTrait(field: WandererTraitKey, value: WandererTraitValue) {
    setWanderer((current) => ({
      ...current,
      traits: { ...current.traits, [field]: value },
    }));
    setSubmission({ kind: 'idle' });
  }

  function updateEquipment(slot: NpcEquipmentKey, value: string) {
    setWanderer((current) => ({
      ...current,
      equipment: { ...current.equipment, [slot]: value },
    }));
    setSubmission({ kind: 'idle' });
  }

  function requestSubmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formValid) return;
    setConfirmationOpen(true);
  }

  async function confirmSubmission() {
    if (!formValid) return;
    setConfirmationOpen(false);
    setSubmission({ kind: 'submitting' });

    try {
      const response = await fetch(withBasePath('/api/submit-pr'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          editor: 'wanderer',
          xmlContent: generateWandererXml(wanderer),
          stringsContent: generateWandererStringsXml(wanderer),
          userReference: reference,
        }),
      });
      const result = (await response.json()) as { error?: string; prUrl?: string };
      if (!response.ok || !result.prUrl) {
        setSubmission({
          kind: 'error',
          message: result.error || 'The Wanderer pull request could not be created.',
        });
        return;
      }
      setSubmission({ kind: 'success', prUrl: result.prUrl });
    } catch {
      setSubmission({
        kind: 'error',
        message: 'The Wanderer pull request could not be created. Please try again.',
      });
    }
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

      <form className="editor-form" onSubmit={requestSubmission}>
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
                    onChange={(event) => updateText(
                      'displayName',
                      event.target.value,
                      CHARACTER_NAME_MAX_LENGTH,
                    )}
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
                  min={18}
                  max={60}
                  step={1}
                  value={wanderer.age}
                  onChange={(event) => {
                    setWanderer((current) => ({ ...current, age: Number(event.target.value) }));
                    setSubmission({ kind: 'idle' });
                  }}
                  required
                />
              </label>

              <label className="field">
                <span>Character sex</span>
                <select
                  value={wanderer.isFemale ? 'true' : 'false'}
                  onChange={(event) => {
                    setWanderer((current) => ({
                      ...current,
                      isFemale: event.target.value === 'true',
                      faceTemplate: '',
                    }));
                    setSubmission({ kind: 'idle' });
                  }}
                >
                  <option value="false">Male</option>
                  <option value="true">Female</option>
                </select>
              </label>

              <label className="field">
                <span>Culture</span>
                <select
                  value={wanderer.culture}
                  onChange={(event) => {
                    setWanderer((current) => ({
                      ...current,
                      culture: event.target.value,
                      skillTemplate: '',
                      faceTemplate: '',
                    }));
                    setSubmission({ kind: 'idle' });
                  }}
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
                  onChange={(event) => {
                    setWanderer((current) => ({ ...current, voice: event.target.value }));
                    setSubmission({ kind: 'idle' });
                  }}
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
                  onChange={(event) => {
                    setWanderer((current) => ({ ...current, skillTemplate: event.target.value }));
                    setSubmission({ kind: 'idle' });
                  }}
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
                  onChange={(event) => {
                    setWanderer((current) => ({ ...current, faceTemplate: event.target.value }));
                    setSubmission({ kind: 'idle' });
                  }}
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
            <div className="equipment-grid">
              {WANDERER_TRAIT_OPTIONS.map((option) => (
                <label className="field" key={option.value}>
                  <span>{option.label}</span>
                  <select
                    value={wanderer.traits[option.value]}
                    onChange={(event) => updateTrait(
                      option.value,
                      Number(event.target.value) as WandererTraitValue,
                    )}
                  >
                    <option value={-1}>Negative (-1)</option>
                    <option value={0}>Neutral (omit)</option>
                    <option value={1}>Positive (+1)</option>
                  </select>
                </label>
              ))}
            </div>
            {!hasTrait ? <p className="field-help">Choose at least one non-neutral trait.</p> : null}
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
                    onChange={(event) => updateEquipment(key, event.target.value)}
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
                    onChange={(event) => updateDialogue(key, event.target.value, maxLength)}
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

          <div className="form-submission-panel">
            <div className="submission-copy">
              <strong>Send this Wanderer to the mod team?</strong>
              <span>This creates one pull request for both XML files and can only be submitted once.</span>
            </div>
            <button
              className="primary-button submit-button"
              type="submit"
              disabled={!formValid || submission.kind === 'submitting'}
            >
              <span>{submission.kind === 'submitting' ? 'Preparing your Wanderer…' : 'Submit Wanderer for review'}</span>
              <span className="button-arrow" aria-hidden="true">→</span>
            </button>
            <div className="submission-status" aria-live="polite">
              {submission.kind === 'error' ? <p className="form-error">{submission.message}</p> : null}
              {submission.kind === 'success' ? (
                <p className="success-message">
                  Pull request created.{' '}
                  <a href={submission.prUrl} target="_blank" rel="noreferrer">Open it on GitHub -&gt;</a>
                </p>
              ) : null}
            </div>
          </div>
        </section>
      </form>
      {confirmationOpen ? (
        <SubmissionConfirmation
          subject="Wanderer"
          submitting={submission.kind === 'submitting'}
          onCancel={() => setConfirmationOpen(false)}
          onConfirm={() => void confirmSubmission()}
        />
      ) : null}
    </div>
  );
}
