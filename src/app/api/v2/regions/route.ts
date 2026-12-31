import { forwardV2, listV2Regions, readV2AccessToken } from "@/app/lib/control-plane-v2/api";

export const dynamic = "force-dynamic";

/** The Regions a new server can go to, for anyone signed in. */
export async function GET(request: Request): Promise<Response> {
    const accessToken = await readV2AccessToken(request);
    return accessToken instanceof Response ? accessToken : forwardV2(await listV2Regions(accessToken));
}
