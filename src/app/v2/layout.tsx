import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { Navbar } from "@/app/components/layout/Navbar";
import { NavbarFallback } from "@/app/components/layout/NavbarFallback";
import { controlPlaneV2Origin } from "@/app/lib/control-plane-v2/origin";

export const dynamic = "force-dynamic";

/** Puts the site's header on every V2 page, and turns them all into a 404 while Control Plane V2 is not configured. */
export default function V2Layout({ children }: { children: ReactNode }) {
    if (controlPlaneV2Origin() === null) notFound();
    return <><Suspense fallback={<NavbarFallback />}><Navbar /></Suspense>{children}</>;
}
