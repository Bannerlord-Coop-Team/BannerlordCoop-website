// The website's hosting-region catalog: keys, English labels, continent grouping and placements.
// The control plane matches hosts against its own stored copy of these placements, replaced through its
// `set-hosting-regions` administrative operation (not offered by the website). Owners only send keys.

/** Continent tabs, in display order. */
export const HOSTING_CONTINENTS = ["north-america", "europe", "south-america", "asia", "oceania"] as const;
export type HostingContinent = typeof HOSTING_CONTINENTS[number];

/** Hosts eligible for a region: a country allowlist, optionally narrowed to exact provider zones. */
type HostingPlacement = {
    readonly countryCodes: readonly string[];
    readonly locationIds?: readonly string[];
};

/** One website catalog entry: display, geographic recommendation and placement data. */
export type HostingRegionDefinition = {
    readonly key: string;
    readonly label: string;
    readonly continent: HostingContinent;
    readonly coordinates: readonly [latitude: number, longitude: number];
    readonly placement: HostingPlacement;
};

/** A JSON-safe placement in the control plane's wire form: countries, optionally narrowed to provider zones. */
export type HostingRegionPlacementPayload = { countryCodes: string[]; locationIds?: string[] };
/** A JSON-safe catalog entry in the control plane's wire form; the one wire type for definitions. */
export type HostingRegionPayload = { region: string; placement: HostingRegionPlacementPayload };

// The control plane's catalog bounds, shared by every parser and test of a catalog or summary.
/** Most regions a stored catalog (and so an owner summary) may hold. */
export const MAXIMUM_REGIONS = 32;
/** Most countries one placement may name. */
export const MAXIMUM_PLACEMENT_COUNTRIES = 64;
/** Most provider zones one placement may name. */
export const MAXIMUM_PLACEMENT_LOCATIONS = 32;
/** An upper-case ISO 3166-1 alpha-2 country code. */
export const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/u;
/** A provider zone identifier. */
export const LOCATION_ID_PATTERN = /^[A-Za-z\d][A-Za-z\d._:-]{0,127}$/u;
// Region keys the control plane accepts: bounded lowercase slugs.
const REGION_KEY_PATTERN = /^[a-z][a-z0-9-]{1,47}$/u;

// Coordinates represent hosting locations for website recommendations. Placement alone is sent
// to the control plane, and coast and city-named regions still match exact provider zones.
export const HOSTING_REGIONS = [
    { key: "us-west", label: "US-West", continent: "north-america", coordinates: [45.52, -122.99],
        placement: { countryCodes: ["US"], locationIds: ["os-us-west-or-2", "us-west-or"] } },
    // Virginia (OVHcloud, Contabo) and New York (`nyc`, as HostHatch and VPS.TC name it).
    { key: "us-east", label: "US-East", continent: "north-america", coordinates: [39.04, -77.49],
        placement: { countryCodes: ["US"], locationIds: ["os-us-east-va-2", "us-east-va", "nyc"] } },
    { key: "france", label: "France", continent: "europe", coordinates: [48.86, 2.35], placement: { countryCodes: ["FR"] } },
    { key: "germany", label: "Germany", continent: "europe", coordinates: [50.11, 8.68], placement: { countryCodes: ["DE"] } },
    { key: "united-kingdom", label: "United Kingdom", continent: "europe", coordinates: [51.51, -0.13], placement: { countryCodes: ["GB"] } },
    { key: "poland", label: "Poland", continent: "europe", coordinates: [52.23, 21.01], placement: { countryCodes: ["PL"] } },
    { key: "turkiye", label: "Türkiye", continent: "europe", coordinates: [41.01, 28.98], placement: { countryCodes: ["TR"] } },
    { key: "hong-kong", label: "Hong Kong", continent: "asia", coordinates: [22.32, 114.17], placement: { countryCodes: ["HK"] } },
    { key: "singapore", label: "Singapore", continent: "asia", coordinates: [1.35, 103.82], placement: { countryCodes: ["SG"] } },
    { key: "japan", label: "Japan", continent: "asia", coordinates: [35.68, 139.69], placement: { countryCodes: ["JP"] } },
    { key: "south-korea", label: "South Korea", continent: "asia", coordinates: [37.57, 126.98], placement: { countryCodes: ["KR"] } },
    { key: "australia-sydney", label: "Australia (Sydney)", continent: "oceania", coordinates: [-33.87, 151.21],
        placement: { countryCodes: ["AU"], locationIds: ["syd"] } },
] as const satisfies readonly HostingRegionDefinition[];

type HostingRegionKey = typeof HOSTING_REGIONS[number]["key"];

/** Whether a value is a key in this website catalog (catalog membership, not the key-shape check `isRegionKey`). */
export function isWebsiteRegionKey(value: unknown): value is HostingRegionKey {
    return HOSTING_REGIONS.some((region) => region.key === value);
}

/** Whether a value has the shape of any region key, including keys this catalog does not know. */
export function isRegionKey(value: unknown): value is string {
    return typeof value === "string" && REGION_KEY_PATTERN.test(value);
}

/** English display label for any region key: the catalog label, else the key humanized ("united-states" -> "United States"). */
export function hostingRegionLabel(key: string): string {
    const region = HOSTING_REGIONS.find((entry) => entry.key === key);
    if (region !== undefined) return region.label;
    return key.split("-").filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

/** The whole catalog in the control plane's wire form, in display order, as an independent copy. */
export function hostingRegionCatalogPayload(): HostingRegionPayload[] {
    return HOSTING_REGIONS.map((region) => ({ region: region.key, placement: placementPayload(region.placement) }));
}

/** Copies a readonly placement into mutable JSON arrays. */
function placementPayload(placement: HostingPlacement): HostingRegionPlacementPayload {
    if (placement.locationIds === undefined) return { countryCodes: [...placement.countryCodes] };
    return { countryCodes: [...placement.countryCodes], locationIds: [...placement.locationIds] };
}
