import { getTranslations } from "@/app/lib/localization/server";
import { renderLinuxGuideMarkdown } from "../render-markdown";

/** Downloadable English copy of the guide, built from the same sections and scripts as the page. */
export async function GET() {
    const { t } = await getTranslations("linux", "en");
    return new Response(renderLinuxGuideMarkdown(t), {
        headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": 'attachment; filename="LINUX.md"',
        },
    });
}
