import { readFileSync } from "node:fs";
import { join } from "node:path";
import { preload } from "react-dom";
import { Navbar } from "@/app/components/layout/Navbar";

const revealScript = readFileSync(join(process.cwd(), "public/linux/reveal.js"), "utf8");

/** Linux routes own a sticky header wrapper so the guide never unwraps Next streaming markers. */
export default function LinuxGroupLayout({ children }: LayoutProps<"/">) {
    preload("/images/linux/backdrop.webp", { as: "image", fetchPriority: "low" });
    // Guide-level latin faces for the first heading and body copy. The site-wide
    // font module is unchanged; these only run on Linux routes.
    preload("/_next/static/media/01e4147cff8141ee-s.p.3huc2loe0ie8a.woff2", { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
    preload("/_next/static/media/83afe278b6a6bb3c-s.p.2bn3s6zvc0dyp.woff2", { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
    return (
        <>
            <link rel="preload" href="/_next/static/media/01e4147cff8141ee-s.p.3huc2loe0ie8a.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
            <link rel="preload" href="/_next/static/media/83afe278b6a6bb3c-s.p.2bn3s6zvc0dyp.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
            <script dangerouslySetInnerHTML={{ __html: revealScript }} />
            <div className="linux-backdrop-layer" aria-hidden="true"></div>
            <div className="linux-backdrop-veil" aria-hidden="true"></div>
            <div className="linux-shell flex min-h-full flex-col">
                <a className="linux-skip no-underline" href="#linux-guide">Skip to content</a>
                <div className="linux-shell-header sticky top-0 z-50">
                    <Navbar />
                </div>
                {children}
            </div>
        </>
    );
}
