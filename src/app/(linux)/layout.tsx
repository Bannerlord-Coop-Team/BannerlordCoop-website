import Script from "next/script";
import { preload } from "react-dom";

/** Linux routes use the site header and footer from the shared page shell. */
export default function LinuxGroupLayout({ children }: LayoutProps<"/">) {
    preload("/images/linux/backdrop.webp", { as: "image" });
    return (
        <>
            <Script src="/linux/reveal.js" strategy="beforeInteractive" />
            {children}
        </>
    );
}
