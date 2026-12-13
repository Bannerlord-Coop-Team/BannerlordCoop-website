'use client';

import { useState } from 'react';
import {
  EDITOR_TABS,
  type EditorTab,
  type EditorTabAccess,
  type EditorTabClaims,
} from '@/lib/editor-tabs';
import type { SubscriptionPlatform } from '@/lib/identity';
import { BrandCrest } from '../brand-crest';
import { LordForm } from './lord-form';
import { NpcForm } from './npc-form';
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

export function Editor({ platform, reference, npcIdentifier, access, claimed }: EditorProps) {
  const available: EditorTabAccess = {
    npc: access.npc && !claimed.npc,
    wanderer: access.wanderer && !claimed.wanderer,
    lord: access.lord && !claimed.lord,
  };
  const [activeTab, setActiveTab] = useState<EditorTab>(
    () => EDITOR_TABS.find(({ id }) => available[id])?.id || 'npc',
  );

  function renderPanel() {
    if (!available[activeTab]) {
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
        return <NpcForm reference={reference} npcIdentifier={npcIdentifier} />;
      case 'wanderer':
        return <WandererForm reference={reference} wandererIdentifier={npcIdentifier} />;
      case 'lord':
        return <LordForm reference={reference} lordIdentifier={npcIdentifier} />;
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

      {renderPanel()}
    </main>
  );
}
