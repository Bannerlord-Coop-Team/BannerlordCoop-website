'use client';

import { useState } from 'react';
import { CULTURE_OPTIONS } from '@/lib/character-options';
import {
  isFixedTownNpcComplete,
  NPC_FACE_OPTIONS,
  NPC_GEAR_OPTIONS,
  NPC_LOCATION_OPTIONS,
  NPC_TOWN_OPTIONS,
} from '@/lib/npc-options';
import { NPC_GREETING_MAX_LENGTH, type FixedTownNpcInput } from '@/lib/character-rules';
import { generateFixedTownNpcXml } from '@/lib/xml-client';
import { equipmentItemName } from '@/lib/equipment-preview';
import {
  DisplayNameField,
  EquipmentSlotSelects,
  ReferenceCard,
  SexSelect,
} from './character-fields';
import { EquipmentPreview } from './equipment-preview';
import { SubmissionPanel } from './submission-panel';
import { useCharacterSubmission } from './use-character-submission';

interface NpcFormProps {
  reference: string;
  characterIdentifier: string;
}

/** The fixed-town NPC editor: builds the NPC XML client-side and submits it through useCharacterSubmission. */
export function NpcForm({ reference, characterIdentifier }: NpcFormProps) {
  const [npc, setNpc] = useState<FixedTownNpcInput>(() => ({
    uniqueId: characterIdentifier,
    displayName: '',
    isFemale: false,
    culture: '',
    settlement: '',
    location: 'tavern',
    greeting: '',
    faceTemplate: '',
    equipment: { head: '', cape: '', body: '', gloves: '', leg: '' },
  }));

  const formValid = isFixedTownNpcComplete(npc);
  const submission = useCharacterSubmission(
    'npc',
    () => ({ xmlContent: generateFixedTownNpcXml(npc), userReference: reference }),
    { canSubmit: formValid, failureMessage: 'The pull request could not be created.' },
  );

  function update(patch: Partial<FixedTownNpcInput>) {
    setNpc((current) => ({ ...current, ...patch }));
    submission.reset();
  }

  return (
    <div
      className="editor-panel"
      id="editor-panel-npc"
      role="tabpanel"
      aria-labelledby="editor-tab-npc"
    >
      <section className="editor-intro">
        <div className="editor-intro-copy">
          <p className="eyebrow">Fixed-town NPC commission</p>
          <h1>Create your town character.</h1>
          <p>
            Give a new citizen of Calradia their name, homeland, appearance,
            and civilian equipment. We&apos;ll prepare the game data for review.
          </p>
        </div>
        <ReferenceCard reference={reference} />
      </section>

      <form className="editor-form" onSubmit={submission.request}>
        <section className="editor-card form-card" aria-labelledby="details-title">
          <div className="card-heading">
            <span aria-hidden="true">I</span>
            <div>
              <p className="card-kicker">Character commission</p>
              <h2 id="details-title">Build your NPC</h2>
              <p>Choose from the approved game catalog. Required XML values are prepared automatically.</p>
            </div>
          </div>

          <section className="form-section" aria-labelledby="identity-title">
            <div className="section-heading">
              <h3 id="identity-title">Identity</h3>
              <p>Your NPC&apos;s internal ID is assigned automatically from your subscriber record.</p>
            </div>
            <div className="field-grid">
              <DisplayNameField
                value={npc.displayName}
                placeholder="Character name shown in game"
                onChange={(displayName) => update({ displayName })}
              />

              <label className="field">
                <span>Culture</span>
                <select
                  value={npc.culture}
                  onChange={(event) => update({ culture: event.target.value })}
                  required
                >
                  <option value="">Select a culture</option>
                  {CULTURE_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>

              <SexSelect
                isFemale={npc.isFemale}
                onChange={(isFemale) => update({ isFemale, faceTemplate: '' })}
              />
            </div>
          </section>

          <section className="form-section" aria-labelledby="placement-title">
            <div className="section-heading">
              <h3 id="placement-title">Placement and appearance</h3>
              <p>Choose the town and the location inside it where the character will spawn.</p>
            </div>
            <div className="field-grid">
              <label className="field">
                <span>Town</span>
                <select
                  value={npc.settlement}
                  onChange={(event) => update({ settlement: event.target.value })}
                  required
                >
                  <option value="">Select a town</option>
                  {CULTURE_OPTIONS.map((culture) => (
                    <optgroup label={culture.label} key={culture.value}>
                      {NPC_TOWN_OPTIONS.filter((town) => town.culture === culture.value).map((town) => (
                        <option value={town.value} key={town.value}>{town.label}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Location</span>
                <select
                  value={npc.location}
                  onChange={(event) => update({ location: event.target.value })}
                  required
                >
                  {NPC_LOCATION_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Face template</span>
                <select
                  value={npc.faceTemplate}
                  onChange={(event) => update({ faceTemplate: event.target.value })}
                  required
                >
                  <option value="">Select a face template</option>
                  {NPC_FACE_OPTIONS.filter((option) => option.isFemale === npc.isFemale).map((option) => (
                    <option value={option.value} key={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>

              <label className="field field-wide">
                <span>One-line greeting</span>
                <input
                  value={npc.greeting}
                  onChange={(event) => update({
                    greeting: event.target.value.slice(0, NPC_GREETING_MAX_LENGTH),
                  })}
                  placeholder="What should the NPC say when approached?"
                  maxLength={NPC_GREETING_MAX_LENGTH}
                  required
                />
                <p className="field-help">
                  {npc.greeting.length}/{NPC_GREETING_MAX_LENGTH} characters. Quotes and other
                  XML characters are escaped automatically.
                </p>
              </label>
            </div>
          </section>

          <section className="form-section" aria-labelledby="outfit-title">
            <div className="section-heading">
              <h3 id="outfit-title">Civilian outfit</h3>
              <p>Optional. Choose None to omit that equipment slot from the XML.</p>
            </div>
            <EquipmentSlotSelects
              equipment={npc.equipment}
              options={NPC_GEAR_OPTIONS}
              renderLabel={(itemId) => `${equipmentItemName(itemId)} (${itemId})`}
              onChange={(equipment) => update({ equipment })}
            />
            <EquipmentPreview
              sets={[{ label: 'Civilian outfit', equipment: npc.equipment }]}
            />
          </section>

          <SubmissionPanel
            submission={submission}
            formValid={formValid}
            subject="NPC"
            prompt="Send this character to the mod team?"
            detail="This creates a pull request for review and can only be submitted once."
            submitLabel="Submit character for review"
            submittingLabel="Preparing your character…"
          />
        </section>
      </form>
    </div>
  );
}
