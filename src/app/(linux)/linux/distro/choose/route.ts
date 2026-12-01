import { NextResponse } from "next/server";
import { DISTRO_COOKIE, DISTRO_COOKIE_MAX_AGE, knownDistroId } from "../../distro-choice";
import { safeGuidePath } from "../../guide-model";

/** Remembers a distro and returns to a safe guide path, or to the picker. */
export async function POST(request: Request) {
    const form = await request.formData();
    const id = knownDistroId(String(form.get("id") ?? ""));
    const target = safeGuidePath(String(form.get("resume") ?? "")) ?? "/linux/distro";
    const response = NextResponse.redirect(new URL(target, request.url), 303);
    if (id) response.cookies.set(DISTRO_COOKIE, id, { path: "/", maxAge: DISTRO_COOKIE_MAX_AGE, sameSite: "lax" });
    return response;
}
