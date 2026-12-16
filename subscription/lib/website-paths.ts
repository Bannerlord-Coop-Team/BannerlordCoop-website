import { BASE_PATH } from './base-path';

/** Same-host paths on bannerlordcoop.com that this app links players to; safe to import from the browser. */
export const WEBSITE_LOGIN_PATH = `/login?next=${encodeURIComponent(BASE_PATH)}`;
export const WEBSITE_ACCOUNT_PATH = '/account';
