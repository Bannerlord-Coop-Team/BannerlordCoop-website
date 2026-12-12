'use client';

import { FormEvent, useState } from 'react';
import {
  CHARACTER_NAME_MAX_LENGTH,
  generateLordXml,
  WANDERER_TRAIT_IDS,
  type LordInput,
  type WandererTraitKey,
  type WandererTraitValue,
} from '@/lib/xml-client';
import {
  isLordArchetype,
  isLordEquipmentSet,
  isLordFaceTemplate,
  LORD_ARCHETYPE_OPTIONS,
  LORD_FACE_OPTIONS,
} from '@/lib/lord-options';
import {
  isWandererVoice,
  WANDERER_TRAIT_OPTIONS,
  WANDERER_VOICE_OPTIONS,
} from '@/lib/wanderer-options';
import { lordEquipmentPreviewSets } from '@/lib/equipment-preview';
import { EquipmentPreview } from './equipment-preview';
import { SubmissionConfirmation } from './submission-confirmation';
import { withBasePath } from '@/lib/base-path';

interface LordFormProps {
  reference: string;
  lordIdentifier: string;
}

type SubmissionState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'error'; message: string }
  | { kind: 'success'; prUrl: string };

const DEFAULT_ARCHETYPE = LORD_ARCHETYPE_OPTIONS[0];

function initialLord(lordIdentifier: string): LordInput {
  return {
    uniqueId: lordIdentifier,
    displayName: '',
    voice: 'ironic',
    isFemale: false,
    faceTemplate: 'fighter_sturgia',
    skillTemplate: DEFAULT_ARCHETYPE.skillTemplate,
    battleEquipmentSet: DEFAULT_ARCHETYPE.value,
    civilianEquipmentSet: DEFAULT_ARCHETYPE.value,
    traits: {
      Calculating: -1,
      Generosity: -1,
      Honor: 1,
      Mercy: -1,
      Valor: 1,
    },
  };
}

export function LordForm({ reference, lordIdentifier }: LordFormProps) {
  const [lord, setLord] = useState<LordInput>(() => initialLord(lordIdentifier));
  const [submission, setSubmission] = useState<SubmissionState>({ kind: 'idle' });
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const hasTrait = WANDERER_TRAIT_IDS.some((trait) => lord.traits[trait] !== 0);
  const formValid = lord.displayName.trim().length > 0
    && lord.displayName.trim().length <= CHARACTER_NAME_MAX_LENGTH
    && isWandererVoice(lord.voice)
    && isLordFaceTemplate(lord.faceTemplate, lord.isFemale)
    && isLordArchetype(lord.battleEquipmentSet, lord.skillTemplate)
    && isLordEquipmentSet(lord.civilianEquipmentSet)
    && hasTrait;

  function updateTrait(field: WandererTraitKey, value: WandererTraitValue) {
    setLord((current) => ({
      ...current,
      traits: { ...current.traits, [field]: value },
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
          editor: 'lord',
          xmlContent: generateLordXml(lord),
          userReference: reference,
        }),
      });
      const result = (await response.json()) as { error?: string; prUrl?: string };
      if (!response.ok || !result.prUrl) {
        setSubmission({
          kind: 'error',
          message: result.error || 'The Lord pull request could not be created.',
        });
        return;
      }
      setSubmission({ kind: 'success', prUrl: result.prUrl });
    } catch {
      setSubmission({
        kind: 'error',
        message: 'The Lord pull request could not be created. Please try again.',
      });
    }
  }

  return (
    <div
      className="editor-panel"
      id="editor-panel-lord"
      role="tabpanel"
      aria-labelledby="editor-tab-lord"
    >
      <section className="editor-intro">
        <div className="editor-intro-copy">
          <p className="eyebrow">Coop Team noble commission</p>
          <h1>Create your Lord.</h1>
          <p>
            Commission a permanent member of the Coop Team minor faction, complete with a
            native command archetype and independently selected battle and civilian outfits.
          </p>
        </div>
        <div className="reference-card">
          <span>Campaign record</span>
          <code>{reference}</code>
          <small>Assigned from your subscriber record</small>
        </div>
      </section>

      <form className="editor-form" onSubmit={requestSubmission}>
        <section className="editor-card form-card" aria-labelledby="lord-details-title">
          <div className="card-heading">
            <span aria-hidden="true">III</span>
            <div>
              <p className="card-kicker">Noble commission</p>
              <h2 id="lord-details-title">Build your Lord</h2>
              <p>
                The internal ID, Coop Team registration, command traits, and culture are
                prepared automatically.
              </p>
            </div>
          </div>

          <section className="form-section" aria-labelledby="lord-identity-title">
            <div className="section-heading">
              <h3 id="lord-identity-title">Identity</h3>
              <p>Coop Team lords are Sturgians; choose the character&apos;s sex and appearance.</p>
            </div>
            <div className="field-grid">
              <label className="field field-wide">
                <span>Display name</span>
                <div className="prefixed-input">
                  <span aria-hidden="true">{'{=!}'}</span>
                  <input
                    value={lord.displayName}
                    onChange={(event) => {
                      setLord((current) => ({
                        ...current,
                        displayName: event.target.value.slice(0, CHARACTER_NAME_MAX_LENGTH),
                      }));
                      setSubmission({ kind: 'idle' });
                    }}
                    placeholder="Lord name shown in game"
                    maxLength={CHARACTER_NAME_MAX_LENGTH}
                    required
                  />
                </div>
                <p className="field-help">
                  {lord.displayName.length}/{CHARACTER_NAME_MAX_LENGTH} characters
                </p>
              </label>

              <label className="field">
                <span>Character sex</span>
                <select
                  value={lord.isFemale ? 'true' : 'false'}
                  onChange={(event) => {
                    setLord((current) => ({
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
                <span>Voice</span>
                <select
                  value={lord.voice}
                  onChange={(event) => {
                    setLord((current) => ({ ...current, voice: event.target.value }));
                    setSubmission({ kind: 'idle' });
                  }}
                  required
                >
                  {WANDERER_VOICE_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Face template</span>
                <select
                  value={lord.faceTemplate}
                  onChange={(event) => {
                    setLord((current) => ({ ...current, faceTemplate: event.target.value }));
                    setSubmission({ kind: 'idle' });
                  }}
                  required
                >
                  <option value="">Select a face template</option>
                  {LORD_FACE_OPTIONS.filter((option) => (
                    option.isFemale === lord.isFemale
                  )).map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label} ({option.value})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          <section className="form-section" aria-labelledby="lord-archetype-title">
            <div className="section-heading">
              <h3 id="lord-archetype-title">Command and outfits</h3>
              <p>
                Choose battle and civilian outfits independently from all 60 native
                minor-faction lord presets; there is no equipment-value restriction.
              </p>
            </div>
            <div className="field-grid">
              <label className="field field-wide">
                <span>Battle outfit and skill preset</span>
                <select
                  value={lord.battleEquipmentSet}
                  onChange={(event) => {
                    const archetype = LORD_ARCHETYPE_OPTIONS.find(
                      (option) => option.value === event.target.value,
                    );
                    if (!archetype) return;
                    setLord((current) => ({
                      ...current,
                      battleEquipmentSet: archetype.value,
                      skillTemplate: archetype.skillTemplate,
                    }));
                    setSubmission({ kind: 'idle' });
                  }}
                  required
                >
                  {LORD_ARCHETYPE_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label} — {option.origin} ({option.value})
                    </option>
                  ))}
                </select>
                <p className="field-help">
                  The battle preset also supplies the matching command skill template.
                </p>
              </label>

              <label className="field field-wide">
                <span>Civilian outfit preset</span>
                <select
                  value={lord.civilianEquipmentSet}
                  onChange={(event) => {
                    setLord((current) => ({
                      ...current,
                      civilianEquipmentSet: event.target.value,
                    }));
                    setSubmission({ kind: 'idle' });
                  }}
                  required
                >
                  {LORD_ARCHETYPE_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label} — {option.origin} ({option.value})
                    </option>
                  ))}
                </select>
                <p className="field-help">
                  This separate preset is worn in civilian locations.
                </p>
              </label>
            </div>
            <EquipmentPreview
              sets={lordEquipmentPreviewSets(
                lord.battleEquipmentSet,
                lord.civilianEquipmentSet,
              )}
            />
          </section>

          <section className="form-section" aria-labelledby="lord-personality-title">
            <div className="section-heading">
              <h3 id="lord-personality-title">Personality</h3>
              <p>
                Choose at least one defining trait. Commander and fighting-skill traits are
                added automatically from the approved template.
              </p>
            </div>
            <div className="equipment-grid">
              {WANDERER_TRAIT_OPTIONS.map((option) => (
                <label className="field" key={option.value}>
                  <span>{option.label}</span>
                  <select
                    value={lord.traits[option.value]}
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

          <div className="form-submission-panel">
            <div className="submission-copy">
              <strong>Send this Lord to the mod team?</strong>
              <span>This creates one pull request for both faction XML files and can only be submitted once.</span>
            </div>
            <button
              className="primary-button submit-button"
              type="submit"
              disabled={!formValid || submission.kind === 'submitting'}
            >
              <span>{submission.kind === 'submitting' ? 'Preparing your Lord…' : 'Submit Lord for review'}</span>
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
          subject="Lord"
          submitting={submission.kind === 'submitting'}
          onCancel={() => setConfirmationOpen(false)}
          onConfirm={() => void confirmSubmission()}
        />
      ) : null}
    </div>
  );
}
