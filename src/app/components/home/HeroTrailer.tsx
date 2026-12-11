"use client";

import { useTranslations } from "@/app/lib/localization/client";

import { useEffect, useRef } from "react";

const TRAILER_URL =
    "https://media.bannerlordcoop.com/trailers/bannerlord-coop-trailer-v4.mp4";
const TRAILER_POSTER_URL =
    "https://media.bannerlordcoop.com/trailers/bannerlord-thumbnail-v2.webp";

// Renders localized HeroTrailer presentation while preserving source values.
export function HeroTrailer() {
    const { t, rich } = useTranslations("home");
    const videoRef = useRef<HTMLVideoElement>(null);

    useEffect(() => {
        if (videoRef.current) {
            videoRef.current.volume = 0.25;
        }
    }, []);

    return (
        <video
            ref={videoRef}
            controls
            playsInline
            preload="none"
            poster={TRAILER_POSTER_URL}
            aria-label={t("trailer.label")}
            className="absolute inset-0 size-full object-cover"
        >
            <source src={TRAILER_URL} type="video/mp4" />
            {rich("trailer.fallback", { link: <a href={TRAILER_URL}>{t("trailer.direct")}</a> })}
        </video>
    );
}
