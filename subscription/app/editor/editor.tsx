'use client';

import { useState } from 'react';
import {
  EDITOR_TABS,
  type EditorStatus,
  type EditorStatuses,
  type EditorTab,
} from '@/lib/editor-tabs';
import { BrandCrest } from '../brand-crest';
import { LordForm } from './lord-form';
import { NpcForm } from './npc-form';
import { WandererForm } from './wanderer-form';
import { withBasePath } from '@/lib/base-path';
import { WEBSITE_ACCOUNT_PATH } from '@/lib/website-paths';

const EDITOR_DESCRIPTIONS: Record<EditorTab, string> = {
  npc: 'Town character',
  wanderer: 'Recruitable companion',
  lord: 'Noble house',
};

const LOCK_MESSAGES: Record<Exclude<EditorStatus, 'open'>, string> = {
  claimed: 'Already submitted',
  locked: 'You need a higher tier',
};

interface EditorProps {
  reference: string;
  characterIdentifier: string;
  editors: EditorStatuses;
}

/**
 * The editor shell: header, one tab per editor and the active form. Tabs that are claimed or need a higher
 * tier are disabled with the reason; the first open tab is selected initially.
 */
export function Editor({ reference, characterIdentifier, editors }: EditorProps) {
  const noEditorOpen = EDITOR_TABS.every(({ id }) => editors[id] !== 'open');
  // Tabs that are not open are disabled, so the active tab is an open one unless none is.
  const [activeTab, setActiveTab] = useState<EditorTab>(
    () => EDITOR_TABS.find(({ id }) => editors[id] === 'open')?.id || 'npc',
  );

  function renderPanel() {
    if (noEditorOpen) {
      return (
        <section className="editor-placeholder editor-card">
          <p className="eyebrow">Submissions complete</p>
          <h1>All available editors have been submitted.</h1>
          <p>Your existing pull requests are still available on GitHub.</p>
        </section>
      );
    }
    switch (activeTab) {
      case 'npc':
        return <NpcForm reference={reference} characterIdentifier={characterIdentifier} />;
      case 'wanderer':
        return <WandererForm reference={reference} characterIdentifier={characterIdentifier} />;
      case 'lord':
        return <LordForm reference={reference} characterIdentifier={characterIdentifier} />;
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
          {/* Sign-in and sign-out belong to bannerlordcoop.com, which shares its session with this app. */}
          <a className="text-button" href={WEBSITE_ACCOUNT_PATH}>Account</a>
        </div>
      </header>

      <nav className="editor-tabs" aria-label="Editors" role="tablist">
        {EDITOR_TABS.map((tab, index) => {
          const status = editors[tab.id];
          const unlocked = status === 'open';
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
              {status !== 'open' ? (
                <p className="editor-tab-lock-message" id={lockMessageId}>
                  {LOCK_MESSAGES[status]}
                </p>
              ) : null}
            </div>
          );
        })}
      </nav>

      {renderPanel()}
    </main>
  );
}
