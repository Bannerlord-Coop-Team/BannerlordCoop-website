'use client';

import { useState } from 'react';
import { CHARACTER_NAME_MAX_LENGTH, generateLordXml, type LordInput } from '@/lib/xml-client';
import { isLordComplete, LORD_ARCHETYPE_OPTIONS, LORD_FACE_OPTIONS } from '@/lib/lord-options';
import { WANDERER_VOICE_OPTIONS } from '@/lib/wanderer-options';
import { lordEquipmentPreviewSets } from '@/lib/equipment-preview';
import { EquipmentPreview } from './equipment-preview';
import { SubmissionPanel } from './submission-panel';
import { TraitSelectors } from './trait-selectors';
import { useCharacterSubmission } from './use-character-submission';

interface LordFormProps {
  reference: string;
  lordIdentifier: string;
}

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
  const formValid = isLordComplete(lord);
  const submission = useCharacterSubmission(
    'lord',
    () => ({ xmlContent: generateLordXml(lord), userReference: reference }),
    { canSubmit: formValid, failureMessage: 'The Lord pull request could not be created.' },
  );

  function update(patch: Partial<LordInput>) {
    setLord((current) => ({ ...current, ...patch }));
    submission.reset();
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

      <form className="editor-form" onSubmit={submission.request}>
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
                    onChange={(event) => update({
                      displayName: event.target.value.slice(0, CHARACTER_NAME_MAX_LENGTH),
                    })}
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
                <span>Voice</span>
                <select
                  value={lord.voice}
                  onChange={(event) => update({ voice: event.target.value })}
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
                  onChange={(event) => update({ faceTemplate: event.target.value })}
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
                    update({
                      battleEquipmentSet: archetype.value,
                      skillTemplate: archetype.skillTemplate,
                    });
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
                  onChange={(event) => update({ civilianEquipmentSet: event.target.value })}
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
            <TraitSelectors traits={lord.traits} onChange={(traits) => update({ traits })} />
          </section>

          <SubmissionPanel
            submission={submission}
            formValid={formValid}
            subject="Lord"
            prompt="Send this Lord to the mod team?"
            detail="This creates one pull request for both faction XML files and can only be submitted once."
            submitLabel="Submit Lord for review"
            submittingLabel="Preparing your Lord…"
          />
        </section>
      </form>
    </div>
  );
}
