import { redirect } from 'next/navigation';
import { withBasePath } from '@/lib/base-path';
import { editorAccess, PATREON_EDITOR_TIERS, type EditorAccess, type PatreonEditorTier } from '@/lib/editor-access';
import { editorLabel } from '@/lib/editor-tabs';
import { currentWebsiteMember } from '@/lib/website-auth';
import { WEBSITE_ACCOUNT_PATH, WEBSITE_LOGIN_PATH } from '@/lib/website-config';
import { BrandCrest } from './brand-crest';

export const dynamic = 'force-dynamic';

const JOURNEY_STEPS = [
  ['01', 'Sign in', 'Use your bannerlordcoop.com account'],
  ['02', 'Forge', 'Shape your character'],
  ['03', 'Deploy', 'Send them to the mod team'],
] as const;

/** "NPC editor", "NPC and Wanderer editors", "NPC, Wanderer and Lord editors". */
function editorList({ editors }: PatreonEditorTier): string {
  const labels = editors.map(editorLabel);
  if (labels.length === 1) return `${labels[0]} editor`;
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)} editors`;
}

const TIER_NAMES = PATREON_EDITOR_TIERS.map(({ name }) => name);

type PanelState = Exclude<EditorAccess['state'], 'granted'>;

const PANEL_COPY: Record<PanelState, { step: string; title: string; body: string; action?: { href: string; label: string } }> = {
  signed_out: {
    step: 'Sign in',
    title: 'Enter the character forge.',
    body: 'Sign in with your bannerlordcoop.com account. Your Patreon membership is read from the account you linked there.',
    action: { href: WEBSITE_LOGIN_PATH, label: 'Sign in on bannerlordcoop.com' },
  },
  patreon_not_linked: {
    step: 'Link Patreon',
    title: 'Connect your Patreon membership.',
    body: 'Your account is signed in, but no Patreon account is linked yet. Link it on your account page, then come back here.',
    action: { href: WEBSITE_ACCOUNT_PATH, label: 'Open account page' },
  },
  no_qualifying_membership: {
    step: 'Membership required',
    title: 'No qualifying membership found.',
    body: `Character editors open with an active ${TIER_NAMES.slice(0, -1).join(', ')} or ${TIER_NAMES.at(-1)} membership on Patreon. If you just joined or changed tier, refresh your Patreon status on your account page.`,
    action: { href: WEBSITE_ACCOUNT_PATH, label: 'Open account page' },
  },
  impersonating: {
    step: 'View as user',
    title: 'Editors are closed while viewing as another user.',
    body: 'Stop viewing as this user on bannerlordcoop.com to use the editors with your own account.',
  },
  unavailable: {
    step: 'Try again',
    title: 'Membership check is unavailable.',
    body: 'We could not reach bannerlordcoop.com to confirm your membership. Please try again in a moment.',
    action: { href: withBasePath('/'), label: 'Try again' },
  },
};

/**
 * The landing page. Members with editor access are redirected to /editor; everyone else sees why not
 * (signed out, Patreon not linked, no qualifying tier, viewing as another user, check unavailable) and the next step.
 */
export default async function AccessPage() {
  // Only the access decision is needed here; /editor finds or creates the subscription row.
  const access = editorAccess(await currentWebsiteMember());
  if (access.state === 'granted') redirect('/editor');
  const panel = PANEL_COPY[access.state];

  return (
    <main className="access-shell">
      <section className="access-hero" aria-labelledby="access-title">
        <svg className="campaign-map" viewBox="0 0 900 960" aria-hidden="true">
          <path className="map-contour" d="M-60 158c160-88 269 44 395-8s202-13 292 58 186 45 313-42" />
          <path className="map-contour" d="M-98 238c180-92 276 24 410-16s223 9 300 64 185 49 346-40" />
          <path className="map-contour" d="M-80 730c157-82 268-13 371 36s236 36 351-35 205-56 344 8" />
          <path className="map-route" d="M88 815c85-131 209-131 272-243 48-86-23-174 82-236 82-49 162 11 254-94" />
          <circle className="map-settlement" cx="89" cy="815" r="8" />
          <circle className="map-settlement" cx="359" cy="573" r="8" />
          <circle className="map-settlement map-capital" cx="442" cy="336" r="12" />
          <circle className="map-settlement" cx="696" cy="242" r="8" />
        </svg>

        <div className="hero-inner">
          <div className="site-wordmark">
            <BrandCrest className="hero-crest" />
            <div>
              <span>Bannerlord <strong>Coop</strong></span>
              <small>Subscriber character forge</small>
            </div>
          </div>

          <div className="hero-message">
            <p className="eyebrow">Your place in Calradia</p>
            <h1 id="access-title">
              Forge a character.
              <span>Join the world.</span>
            </h1>
            <p className="hero-copy">
              Eligible supporters can create a character for Bannerlord Coop, our multiplayer
              campaign mod for Mount &amp; Blade II: Bannerlord. Build their identity, choose
              their gear, and send them straight to the mod team for review.
            </p>

            <div className="journey" aria-label="How character submission works">
              {JOURNEY_STEPS.map(([number, title, description]) => (
                <div className="journey-step" key={number}>
                  <span>{number}</span>
                  <div>
                    <strong>{title}</strong>
                    <small>{description}</small>
                  </div>
                </div>
              ))}
            </div>
          </div>

        </div>
      </section>

      <section className="access-panel" aria-label="Subscriber access verification">
        <div className="access-panel-inner">
          <div className="panel-register" aria-hidden="true">
            <span>Supporter registry</span>
            <span>BC / 01</span>
          </div>

          <div className="panel-ornament" aria-hidden="true"><span /></div>

          <div className="panel-heading">
            <p className="step-label">{panel.step}</p>
            <h2>{panel.title}</h2>
            <p>{panel.body}</p>
          </div>

          {panel.action ? (
            <a className="primary-button" href={panel.action.href}>
              <span>{panel.action.label}</span>
              <span className="button-arrow" aria-hidden="true">→</span>
            </a>
          ) : null}

          <dl className="credential-methods" aria-label="Editors by Patreon tier">
            {PATREON_EDITOR_TIERS.map((tier) => (
              <div key={tier.id}>
                <dt>{tier.name}</dt>
                <dd>{editorList(tier)}</dd>
              </div>
            ))}
          </dl>

          <p className="privacy-note">
            Access remains available while your qualifying Patreon membership is active.
          </p>
          <p className="support-note">
            Having trouble? Contact <strong>Hasted</strong> on the Bannerlord Coop Discord server.
          </p>
        </div>
      </section>
    </main>
  );
}
