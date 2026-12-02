import Script from "next/script";
import { Navbar } from "@/app/components/layout/Navbar";

/** Linux routes own a sticky header wrapper so the guide never unwraps Next streaming markers. */
export default function LinuxGroupLayout({ children }: LayoutProps<"/">) {
    return (
        <>
            <Script src="/linux/reveal.js?v=4" strategy="beforeInteractive" />
            <div className="linux-backdrop-layer" aria-hidden="true"></div>
            <div className="linux-backdrop-veil" aria-hidden="true"></div>
            <div className="linux-shell flex min-h-full flex-col">
                <div className="linux-shell-header sticky top-0 z-50">
                    <Navbar />
                </div>
                {children}
            </div>
        </>
    );
}
