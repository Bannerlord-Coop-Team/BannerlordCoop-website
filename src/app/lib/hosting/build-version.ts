/** Whether a build with no recognizable version counts as supporting the feature. */
export type UnknownBuildPolicy = { allowUnknown: boolean };

// Compares the first x.y.z in an installed build label with a minimum version, applying the policy when none is found.
export function supportsVersion(installedVersion: string | null | undefined, minimum: string, { allowUnknown }: UnknownBuildPolicy): boolean {
    const version = /(?:^|[^0-9])v?(\d+)\.(\d+)\.(\d+)(?:$|[^0-9])/u.exec(installedVersion ?? "");
    if (!version) return allowUnknown;
    const required = minimum.split(".").map(Number);
    for (let index = 0; index < required.length; index++) {
        const difference = Number(version[index + 1]) - required[index];
        if (difference !== 0) return difference > 0;
    }
    return true;
}
