import type { NextRequest } from 'next/server';
import { currentEditorSession } from '@/lib/auth';
import { assertSameOrigin, json, readJson, routeError } from '@/lib/http';
import { requireReadySession, submitCharacter, type SubmissionBody } from '@/lib/submit-character';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = requireReadySession(await currentEditorSession());
    const { body } = await readJson<SubmissionBody>(request, 153_600);
    return json({ ok: true, ...(await submitCharacter(session, body)) });
  } catch (error) {
    return routeError(error);
  }
}
