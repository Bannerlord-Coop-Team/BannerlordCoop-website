import { describe, expect, it } from "vitest";
import { GET } from "./route";

describe("GET /linux/guide.md", () => {
    it("returns the English markdown guide as a downloadable text/markdown document", async () => {
        const response = await GET();
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
        expect(response.headers.get("content-disposition")).toBe('attachment; filename="LINUX.md"');
        const body = await response.text();
        expect(body.startsWith("# Bannerlord Co-op on Linux\n")).toBe(true);
        expect(body).toContain("coop-server-{date}-{time}.log");
        expect(body).toContain("```");
        expect(body.endsWith("\n")).toBe(true);
        expect(body.length).toBeGreaterThan(1000);
    });
});
