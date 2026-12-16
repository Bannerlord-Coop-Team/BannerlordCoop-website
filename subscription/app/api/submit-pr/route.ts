import type { NextRequest } from 'next/server';
import { currentEditorSession } from '@/lib/auth';
import { assertSameOrigin, json, readJson, routeError } from '@/lib/http';
import { SUBMITTED_XML_MAX_BYTES } from '@/lib/character-rules';
import { requireReadySession, submitCharacter, type SubmissionBody } from '@/lib/submit-character';
import type { SubmitPrResponse } from '@/lib/submit-pr-contract';

export const runtime = 'nodejs';

/**
 * Rejects oversized bodies before JSON parsing: room for the two documents a Wanderer posts, each up to
 * SUBMITTED_XML_MAX_BYTES, plus JSON escaping and the other fields. A real submission is a few KB.
 */
const SUBMISSION_BODY_MAX_BYTES = 2 * SUBMITTED_XML_MAX_BYTES + 16 * 1024;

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
