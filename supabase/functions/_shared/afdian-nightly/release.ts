import { isRecord } from "../dto-validation.ts";

/** The parts of a dedicated-server nightly manifest an Afdian sponsor post needs. */
export type NightlyRelease = {
    releaseDate: string;
    clientUrl: string;
    serverUrl: string;
    expiresAt: Date;
};

const RELEASE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const PRESIGN_HOST_SUFFIX = ".r2.cloudflarestorage.com";
const PATRON_NIGHTLY_PATH = "/bannerlordcoop-patron-nightlies/nightly/";

/** Validates `server-release.json` from the nightly workflow; expired or non-Patron links are rejected. */
export function parseNightlyRelease(text: string, now: Date): NightlyRelease {
    const value: unknown = JSON.parse(text.replace(/^﻿/u, ""));
    if (!isRecord(value) || value.version !== 1 || !isRecord(value.afdian)) throw new Error("Nightly manifest has no Afdian links");
    const { releaseDate } = value;
    const { clientUrl, serverUrl, expiresAt } = value.afdian;
    if (typeof releaseDate !== "string" || !isCalendarDate(releaseDate)) throw new Error("Nightly manifest release date is invalid");
    if (!isPatronDownload(clientUrl) || !isPatronDownload(serverUrl)) throw new Error("Nightly manifest Afdian links are outside the Patron bucket");
    const expiry = typeof expiresAt === "string" ? new Date(expiresAt) : new Date(Number.NaN);
    if (!Number.isFinite(expiry.valueOf())) throw new Error("Nightly manifest link expiry is invalid");
    if (expiry <= now) throw new Error("Nightly manifest Afdian links have already expired");
    return { releaseDate, clientUrl, serverUrl, expiresAt: expiry };
}

// Accepts only real calendar dates such as 2026-12-05.
function isCalendarDate(value: string): boolean {
    const match = RELEASE_DATE.exec(value);
    if (match === null) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() + 1 === Number(match[2]) && date.getUTCDate() === Number(match[3]);
}

// Accepts only signed HTTPS links into the private Patron nightly bucket, so a manifest can't point sponsors elsewhere.
function isPatronDownload(value: unknown): value is string {
    if (typeof value !== "string") return false;
    let url: URL;
    try { url = new URL(value); } catch { return false; }
    return url.protocol === "https:" && url.username === "" && url.password === ""
        && url.hostname.endsWith(PRESIGN_HOST_SUFFIX) && url.pathname.startsWith(PATRON_NIGHTLY_PATH)
        && url.searchParams.has("X-Amz-Signature");
}
