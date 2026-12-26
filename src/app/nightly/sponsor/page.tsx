import { redirect } from "next/navigation";

/** Bookmarks and open Discord portal sessions continue at the website portal. */
export default function SponsorPage(): never {
    redirect("/nightly/v2/sponsor");
}
