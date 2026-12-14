'use client';

import { ChevronDown, Download, HandHeart, History, Server, Swords, TerminalSquare, UserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { withBasePath } from '@/lib/base-path';
import { WEBSITE_ACCOUNT_PATH, WEBSITE_LOGIN_PATH } from '@/lib/website-config';

/** The main site's top-level links, in step with the website's Navbar.tsx and MobileNavigation.tsx. */
const PRIMARY_LINKS = [
  { label: 'Home', href: '/' },
  { label: 'Servers', href: '/servers', Icon: Server },
  { label: 'Hosting', href: '/hosting' },
  { label: 'Cheats', href: '/cheats', Icon: TerminalSquare },
] as const;

const MOBILE_LINKS = [
  ...PRIMARY_LINKS,
  { label: 'Changelog', href: '/changelog' },
  { label: 'Donate', href: '/support' },
] as const;

const DOWNLOAD_LINKS = [
  { label: 'Download Mod', detail: 'Latest release · .zip', href: '/download/mod' },
  { label: 'Download Dedicated Server', detail: 'Windows · .7z', href: '/download/server' },
  { label: 'Nightly builds', detail: 'For testers and supporters', href: '/nightly' },
] as const;

type MenuId = 'community' | 'download' | 'account';

/** The Discord logo as a CSS mask, so it takes the menu's text colour; decorative only. */
function DiscordIcon() {
  return <span aria-hidden="true" className="site-menu-icon site-discord-icon" style={{ maskImage: `url('${withBasePath('/discordlogo.svg')}')`, WebkitMaskImage: `url('${withBasePath('/discordlogo.svg')}')` }} />;
}

/**
 * The bannerlordcoop.com top bar, rebuilt for this app. /subscription is a separate Worker on the same
 * host, so every link is a plain <a> (a full page load into the main site), never a Next.js Link, which
 * would prefix this app's base path. Keep the links in step with the website's Navbar.tsx and
 * MobileNavigation.tsx.
 */
export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  const [openMenu, setOpenMenu] = useState<MenuId | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!openMenu && !mobileOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (!headerRef.current?.contains(event.target as Node)) setOpenMenu(null);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    if (mobileOpen) document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [openMenu, mobileOpen]);

  const toggle = (menu: MenuId) => setOpenMenu((current) => (current === menu ? null : menu));
  const hoverProps = (menu: MenuId) => ({
    onPointerEnter: (event: React.PointerEvent) => { if (event.pointerType === 'mouse') setOpenMenu(menu); },
    onPointerLeave: (event: React.PointerEvent) => { if (event.pointerType === 'mouse') setOpenMenu(null); },
  });

  return (
    <header ref={headerRef} className="site-header">
      <div className="site-header-inner">
        {/* "/" is the main site, not this app, so Link (which would add /subscription) is wrong here. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="site-logo" aria-label="Bannerlord Co-op home">
          <Swords aria-hidden="true" className="site-logo-icon" strokeWidth={3} />
          <span>Bannerlord Co-op</span>
        </a>

        <nav aria-label="Primary navigation" className="site-nav">
          <ul>
            {PRIMARY_LINKS.map((link) => (
              <li key={link.href}>
                <a href={link.href} className="site-nav-link">
                  {'Icon' in link ? <link.Icon aria-hidden="true" className="site-nav-icon" /> : null}
                  {link.label}
                </a>
              </li>
            ))}
            <li className="site-menu" {...hoverProps('community')}>
              <button type="button" className="site-nav-link" aria-expanded={openMenu === 'community'} aria-controls="site-community-menu" onClick={() => toggle('community')}>
                Community
                <ChevronDown aria-hidden="true" className={`site-chevron${openMenu === 'community' ? ' is-open' : ''}`} />
              </button>
              {openMenu === 'community' ? (
                <div id="site-community-menu" className="site-menu-panel is-centered">
                  <div className="site-menu-card">
                    <a href="https://discord.gg/bannerlordcoop" target="_blank" rel="noopener noreferrer" className="site-menu-item"><DiscordIcon />Discord</a>
                    <a href="/changelog" className="site-menu-item"><History aria-hidden="true" className="site-menu-icon" />Changelog</a>
                    <a href="/support" className="site-menu-item"><HandHeart aria-hidden="true" className="site-menu-icon" />Donate</a>
                  </div>
                </div>
              ) : null}
            </li>
          </ul>
        </nav>

        <div className="site-actions">
          <div className="site-menu">
            <button type="button" className="site-download" aria-expanded={openMenu === 'download'} aria-controls="site-download-menu" onClick={() => toggle('download')}>
              <Download aria-hidden="true" className="site-download-icon" />
              Download
            </button>
            {openMenu === 'download' ? (
              <div id="site-download-menu" className="site-menu-panel is-right">
                <div className="site-menu-card is-wide">
                  {DOWNLOAD_LINKS.map((link) => (
                    <a key={link.href} href={link.href} className="site-menu-item is-stacked">
                      <span>{link.label}</span>
                      <small>{link.detail}</small>
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <span aria-hidden="true" className="site-divider" />
          {signedIn ? (
            <div className="site-menu">
              <button type="button" className="site-account" aria-label="Account menu" aria-expanded={openMenu === 'account'} aria-controls="site-account-menu" onClick={() => toggle('account')}>
                <UserRound aria-hidden="true" className="site-account-icon" />
                <ChevronDown aria-hidden="true" className={`site-chevron${openMenu === 'account' ? ' is-open' : ''}`} />
              </button>
              {openMenu === 'account' ? (
                <div id="site-account-menu" className="site-menu-panel is-right">
                  <div className="site-menu-card">
                    <a href={WEBSITE_ACCOUNT_PATH} className="site-menu-item is-plain">Account</a>
                    <a href="/servers" className="site-menu-item is-plain">My Servers</a>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <a href={WEBSITE_LOGIN_PATH} className="site-sign-in">Sign in</a>
          )}
        </div>

        <button
          type="button"
          className={`site-burger${mobileOpen ? ' is-open' : ''}`}
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          aria-controls="site-mobile-navigation"
          onClick={() => setMobileOpen((open) => !open)}
        >
          <span aria-hidden="true"><i /><i /><i /></span>
        </button>
      </div>

      {mobileOpen ? (
        <div className="site-mobile-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) setMobileOpen(false); }}>
          <div id="site-mobile-navigation" className="site-mobile-drawer">
            <p className="site-mobile-title">Bannerlord Co-op</p>
            <nav aria-label="Mobile navigation">
              <ul>
                {MOBILE_LINKS.map((link) => (
                  <li key={link.href}><a href={link.href}>{link.label}</a></li>
                ))}
              </ul>
            </nav>
            <div className="site-mobile-actions">
              <a href="https://discord.gg/bannerlordcoop" target="_blank" rel="noopener noreferrer" className="site-mobile-button">Discord</a>
              {signedIn
                ? <a href={WEBSITE_ACCOUNT_PATH} className="site-mobile-button">Account</a>
                : <a href={WEBSITE_LOGIN_PATH} className="site-mobile-button is-crimson">Sign in</a>}
            </div>
          </div>
        </div>
      ) : null}
    </header>
  );
}
