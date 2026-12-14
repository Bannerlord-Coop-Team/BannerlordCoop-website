import type { NextRequest } from 'next/server';
import { currentEditorSession } from '@/lib/auth';
import { assertSameOrigin, json, readJson, routeError } from '@/lib/http';
import { requireReadySession, submitCharacter, type SubmissionBody, type SubmitPrResponse } from '@/lib/submit-character';

export const runtime = 'nodejs';

/**
 * Rejects oversized bodies before JSON parsing. A real submission is a few KB; each XML document in it
 * is then held to XML_MAX_BYTES (100 KiB by default) by xml-server.ts. Raising XML_MAX_BYTES past this
 * cap means raising the cap too.
 */
const SUBMISSION_BODY_MAX_BYTES = 150 * 1024;

/** Opens a character pull request for the signed-in member: same-origin, ready session, then the submission rules. */
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = requireReadySession(await currentEditorSession());
    const body = await readJson<SubmissionBody>(request, SUBMISSION_BODY_MAX_BYTES);
    return json<SubmitPrResponse>({ ok: true, ...(await submitCharacter(session, body)) });
  } catch (error) {
    return routeError(error);
  }
}
