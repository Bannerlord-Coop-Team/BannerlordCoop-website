import { redirectPlan } from "@/app/lib/nightly/redirect-plan";
import { redirectResponse } from "@/app/lib/nightly/routes";

export const dynamic = "force-dynamic";

/** Never forward old OAuth parameters to the website sign-in flow. */
export function GET(request: Request) {
    return redirectResponse(redirectPlan("/nightly/v2/sponsor"), request.url);
}
