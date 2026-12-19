import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { controlPlaneV2Origin } from "@/app/lib/control-plane-v2/origin";

export const dynamic = "force-dynamic";

/** Turns every V2 page into a 404 while Control Plane V2 is not configured. */
export default function V2Layout({ children }: { children: ReactNode }) {
    if (controlPlaneV2Origin() === null) notFound();
    return children;
}
