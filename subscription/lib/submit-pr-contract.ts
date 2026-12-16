// The wire contract of /api/submit-pr, safe to import from the browser: the editor hook, the route and
// submit-character all build on these types.
import type { EditorTab } from './editor-tabs';

/** The body every API route answers with on failure; the browser shows `error` and quotes `requestId`. */
export interface RouteErrorBody {
  error: string;
  code: string;
  requestId: string;
}

/** What the editor posts to /api/submit-pr; `stringsContent` is the Wanderer's dialogue strings. */
export interface SubmitPrRequest {
  editor: EditorTab;
  xmlContent: string;
  stringsContent?: string;
  userReference: string;
}

/** What /api/submit-pr answers: the pull request on success, otherwise routeError's body. */
export type SubmitPrResponse = { ok: true; prUrl: string } | RouteErrorBody;
