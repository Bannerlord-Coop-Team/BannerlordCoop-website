import { expect, it } from "vitest";
import { POST } from "./route";

it.each([
    ["ubuntu", "/linux/step/overview", "http://localhost/linux/step/overview", "blc-distro-v1=ubuntu"],
    ["not-a-distro", "/linux/step/overview", "http://localhost/linux/step/overview", null],
    ["ubuntu", "//evil", "http://localhost/linux/distro", "blc-distro-v1=ubuntu"],
] as const)("POST remembers a known distro and rejects an unsafe resume (%s, %s)", async (id, resume, location, cookie) => {
    const body = new URLSearchParams({ id, resume }).toString();
    const response = await POST(new Request("http://localhost/linux/distro/choose", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
    }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(location);
    const setCookie = response.headers.get("set-cookie");
    if (cookie) expect(setCookie).toContain(cookie);
    else expect(setCookie).toBeNull();
});
