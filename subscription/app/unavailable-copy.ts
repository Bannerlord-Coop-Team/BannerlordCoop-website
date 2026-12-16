import { withBasePath } from '@/lib/base-path';

/** What the player sees when a passing outage stops the membership check or the editor page. */
export const UNAVAILABLE_COPY = {
  step: 'Try again',
  title: 'Membership check is unavailable.',
  body: 'We could not reach bannerlordcoop.com to confirm your membership. Please try again in a moment.',
  action: { href: withBasePath('/'), label: 'Try again' },
};
