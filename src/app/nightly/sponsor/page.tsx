import { redirect } from "next/navigation";

/** Keep old bookmarks pointing to the website portal. */
export default function SponsorPage(): never {
    redirect("/nightly/v2/sponsor");
}
