import { createV2Server, forwardV2, readV2AccessToken } from "@/app/lib/control-plane-v2/api";

export const dynamic = "force-dynamic";

/** Creates the signed-in user's server; the API checks the membership and that it is their only one. */
export async function POST(request: Request): Promise<Response> {
    const accessToken = await readV2AccessToken(request);
    return accessToken instanceof Response ? accessToken : forwardV2(await createV2Server(accessToken, await request.text()));
}
