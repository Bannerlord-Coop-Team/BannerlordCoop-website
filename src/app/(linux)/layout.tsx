import Script from "next/script";
import { preload } from "react-dom";
import { Navbar } from "@/app/components/layout/Navbar";

/** Linux routes own a sticky header wrapper so the guide never unwraps Next streaming markers. */
export default function LinuxGroupLayout({ children }: LayoutProps<"/">) {
    preload("/images/linux/backdrop.webp", { as: "image" });
    return (
        <>
            <Script src="/linux/reveal.js" strategy="beforeInteractive" />
            <div className="linux-shell flex min-h-full flex-col">
                <div className="linux-shell-header sticky top-0 z-50">
                    <Navbar />
                </div>
                {children}
            </div>
        </>
    );
}
