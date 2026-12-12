'use client';

import { FormEvent, useState } from 'react';
import {
  isNpcCulture,
  isNpcFaceTemplate,
  isNpcGearValue,
  isNpcLocation,
  isNpcTown,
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
  type NpcEquipmentKey,
} from '@/lib/xml-client';
import {
  EDITOR_TABS,
  type EditorTab,
  type EditorTabAccess,
  type EditorTabClaims,
} from '@/lib/editor-tabs';
import type { SubscriptionPlatform } from '@/lib/identity';
import { equipmentItemName } from '@/lib/equipment-preview';
import { BrandCrest } from '../brand-crest';
import { EquipmentPreview } from './equipment-preview';
import { LordForm } from './lord-form';
import { SubmissionConfirmation } from './submission-confirmation';
import { WandererForm } from './wanderer-form';
import { withBasePath } from '@/lib/base-path';
import { WEBSITE_ACCOUNT_PATH } from '@/lib/website-config';

const EDITOR_DESCRIPTIONS: Record<EditorTab, string> = {
  npc: 'Town character',
  wanderer: 'Recruitable companion',
  lord: 'Noble house',
};

interface EditorProps {
  platform: SubscriptionPlatform;
  reference: string;
  npcIdentifier: string;
  access: EditorTabAccess;
  claimed: EditorTabClaims;
}

type SubmissionState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'error'; message: string }
  | { kind: 'success'; prUrl: string };

export function Editor({ platform, reference, npcIdentifier, access, claimed }: EditorProps) {
  const available: EditorTabAccess = {
    npc: access.npc && !claimed.npc,
    wanderer: access.wanderer && !claimed.wanderer,
    lord: access.lord && !claimed.lord,
  };
  const [activeTab, setActiveTab] = useState<EditorTab>(
    () => EDITOR_TABS.find(({ id }) => available[id])?.id || 'npc',
  );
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
  const [submission, setSubmission] = useState<SubmissionState>({ kind: 'idle' });
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const activeTabLabel = EDITOR_TABS.find(({ id }) => id === activeTab)?.label || 'Editor';

  const equipmentValid = NPC_EQUIPMENT_SLOTS.every(
    ({ key }) => !npc.equipment[key] || isNpcGearValue(key, npc.equipment[key]),
  );
  const formValid =
    npc.displayName.trim().length > 0 &&
    npc.displayName.trim().length <= CHARACTER_NAME_MAX_LENGTH &&
    isNpcCulture(npc.culture) &&
    isNpcTown(npc.settlement) &&
    isNpcLocation(npc.location) &&
    npc.greeting.trim().length > 0 &&
    npc.greeting.trim().length <= NPC_GREETING_MAX_LENGTH &&
    isNpcFaceTemplate(npc.faceTemplate, npc.isFemale) &&
    equipmentValid;

  function updateText(field: 'displayName' | 'greeting', value: string, maximumLength: number) {
    setNpc((current) => ({ ...current, [field]: value.slice(0, maximumLength) }));
    setSubmission({ kind: 'idle' });
  }

  function updateEquipment(slot: NpcEquipmentKey, value: string) {
    setNpc((current) => ({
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
          editor: 'npc',
          xmlContent: generateFixedTownNpcXml(npc),
          userReference: reference,
        }),
      });
      const result = (await response.json()) as { error?: string; prUrl?: string };
      if (!response.ok || !result.prUrl) {
        setSubmission({ kind: 'error', message: result.error || 'The pull request could not be created.' });
        return;
      }
      setSubmission({ kind: 'success', prUrl: result.prUrl });
    } catch {
      setSubmission({ kind: 'error', message: 'The pull request could not be created. Please try again.' });
    }
  }

  return (
    <main className="editor-shell">
      <header className="editor-header">
        <a className="editor-brand" href={withBasePath('/editor')} aria-label="Bannerlord Coop Character Forge">
          <BrandCrest className="editor-crest" />
          <span className="editor-wordmark">
            <strong>Bannerlord Coop</strong>
            <small>Character Forge</small>
          </span>
        </a>
        <div className="header-actions">
          <span className={`platform-pill platform-${platform}`}>{platform}</span>
          {/* Sign-in and sign-out belong to bannerlordcoop.com, which shares its session with this app. */}
          <a className="text-button" href={WEBSITE_ACCOUNT_PATH}>Account</a>
        </div>
      </header>

      <nav className="editor-tabs" aria-label="Editors" role="tablist">
        {EDITOR_TABS.map((tab, index) => {
          const unlocked = available[tab.id];
          const lockMessageId = `editor-tab-${tab.id}-lock-message`;
          return (
            <div className="editor-tab-item" role="presentation" key={tab.id}>
              <button
                className="editor-tab-button"
                type="button"
                role="tab"
                id={`editor-tab-${tab.id}`}
                aria-controls={unlocked ? `editor-panel-${tab.id}` : undefined}
                aria-describedby={unlocked ? undefined : lockMessageId}
                aria-selected={activeTab === tab.id}
                disabled={!unlocked}
                onClick={() => setActiveTab(tab.id)}
              >
                <span className="tab-number" aria-hidden="true">0{index + 1}</span>
                <span className="tab-copy">
                  <strong>{tab.label}</strong>
                  <small>{EDITOR_DESCRIPTIONS[tab.id]}</small>
                </span>
              </button>
              {!unlocked ? (
                <p className="editor-tab-lock-message" id={lockMessageId}>
                  {access[tab.id] && claimed[tab.id] ? 'Already submitted' : 'You need a higher tier'}
                </p>
              ) : null}
            </div>
          );
        })}
      </nav>

      {activeTab === 'npc' && available.npc ? (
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

          <form className="editor-form" onSubmit={requestSubmission}>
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
                    onChange={(event) => updateText(
                      'displayName',
                      event.target.value,
                      CHARACTER_NAME_MAX_LENGTH,
                    )}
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
                  onChange={(event) => {
                    setNpc((current) => ({ ...current, culture: event.target.value }));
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
                <span>Character sex</span>
                <select
                  value={npc.isFemale ? 'true' : 'false'}
                  onChange={(event) => {
                    setNpc((current) => ({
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
                  onChange={(event) => {
                    setNpc((current) => ({ ...current, settlement: event.target.value }));
                    setSubmission({ kind: 'idle' });
                  }}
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
                  onChange={(event) => {
                    setNpc((current) => ({ ...current, location: event.target.value }));
                    setSubmission({ kind: 'idle' });
                  }}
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
                  onChange={(event) => {
                    setNpc((current) => ({ ...current, faceTemplate: event.target.value }));
                    setSubmission({ kind: 'idle' });
                  }}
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
                  onChange={(event) => updateText(
                    'greeting',
                    event.target.value,
                    NPC_GREETING_MAX_LENGTH,
                  )}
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
                    onChange={(event) => updateEquipment(key, event.target.value)}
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

          <div className="form-submission-panel">
            <div className="submission-copy">
              <strong>Send this character to the mod team?</strong>
              <span>This creates a pull request for review and can only be submitted once.</span>
            </div>
            <button className="primary-button submit-button" type="submit" disabled={!formValid || submission.kind === 'submitting'}>
              <span>{submission.kind === 'submitting' ? 'Preparing your character…' : 'Submit character for review'}</span>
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
              subject="NPC"
              submitting={submission.kind === 'submitting'}
              onCancel={() => setConfirmationOpen(false)}
              onConfirm={() => void confirmSubmission()}
            />
          ) : null}
        </div>
      ) : activeTab === 'wanderer' && available.wanderer ? (
        <WandererForm reference={reference} wandererIdentifier={npcIdentifier} />
      ) : activeTab === 'lord' && available.lord ? (
        <LordForm reference={reference} lordIdentifier={npcIdentifier} />
      ) : available[activeTab] ? (
        <section
          className="editor-placeholder editor-card"
          id={`editor-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`editor-tab-${activeTab}`}
        >
          <p className="eyebrow">{activeTabLabel} editor</p>
          <h1>{activeTabLabel}</h1>
          <p>This editor is coming soon.</p>
        </section>
      ) : (
        <section className="editor-placeholder editor-card">
          <p className="eyebrow">Submissions complete</p>
          <h1>All available editors have been submitted.</h1>
          <p>Your existing pull requests are still available on GitHub.</p>
        </section>
      )}
    </main>
  );
}
