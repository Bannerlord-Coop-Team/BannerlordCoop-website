'use client';

import { useState } from 'react';
import {
  isFixedTownNpcComplete,
  NPC_CULTURE_OPTIONS,
  NPC_FACE_OPTIONS,
  NPC_GEAR_OPTIONS,
  NPC_LOCATION_OPTIONS,
  NPC_TOWN_OPTIONS,
} from '@/lib/npc-options';
import {
  CHARACTER_NAME_MAX_LENGTH,
  generateFixedTownNpcXml,
  NPC_GREETING_MAX_LENGTH,
  NPC_EQUIPMENT_SLOTS,
  type FixedTownNpcInput,
} from '@/lib/xml-client';
import { equipmentItemName } from '@/lib/equipment-preview';
import { EquipmentPreview } from './equipment-preview';
import { SubmissionPanel } from './submission-panel';
import { useCharacterSubmission } from './use-character-submission';

interface NpcFormProps {
  reference: string;
  npcIdentifier: string;
}

export function NpcForm({ reference, npcIdentifier }: NpcFormProps) {
  const [npc, setNpc] = useState<FixedTownNpcInput>(() => ({
    uniqueId: npcIdentifier,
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
        <div className="reference-card">
          <span>Campaign record</span>
          <code>{reference}</code>
          <small>Assigned from your subscriber record</small>
        </div>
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
              <label className="field field-wide">
                <span>Display name</span>
                <div className="prefixed-input">
                  <span aria-hidden="true">{'{=!}'}</span>
                  <input
                    value={npc.displayName}
                    onChange={(event) => update({
                      displayName: event.target.value.slice(0, CHARACTER_NAME_MAX_LENGTH),
                    })}
                    placeholder="Character name shown in game"
                    maxLength={CHARACTER_NAME_MAX_LENGTH}
                    required
                  />
                </div>
                <p className="field-help">
                  {npc.displayName.length}/{CHARACTER_NAME_MAX_LENGTH} characters
                </p>
              </label>

              <label className="field">
                <span>Culture</span>
                <select
                  value={npc.culture}
                  onChange={(event) => update({ culture: event.target.value })}
                  required
                >
                  <option value="">Select a culture</option>
                  {NPC_CULTURE_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Character sex</span>
                <select
                  value={npc.isFemale ? 'true' : 'false'}
                  onChange={(event) => update({
                    isFemale: event.target.value === 'true',
                    faceTemplate: '',
                  })}
                >
                  <option value="false">Male</option>
                  <option value="true">Female</option>
                </select>
              </label>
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
                  {NPC_CULTURE_OPTIONS.map((culture) => (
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
            <div className="equipment-grid">
              {NPC_EQUIPMENT_SLOTS.map(({ key, label }) => (
                <label className="field" key={key}>
                  <span>{label}</span>
                  <select
                    value={npc.equipment[key]}
                    onChange={(event) => update({
                      equipment: { ...npc.equipment, [key]: event.target.value },
                    })}
                  >
                    <option value="">None</option>
                    {NPC_GEAR_OPTIONS[key].map((itemId) => (
                      <option value={itemId} key={itemId}>
                        {equipmentItemName(itemId)} ({itemId})
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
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
