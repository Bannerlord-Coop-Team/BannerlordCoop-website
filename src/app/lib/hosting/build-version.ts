/** Whether a build with no recognizable version counts as supporting the feature. */
export type UnknownBuildPolicy = { allowUnknown: boolean };

// Compares the first x.y.z in a build label ("coop-v0.1.10-nightly" reads as 0.1.10) with an x.y.z minimum, which tests pin;
// a build with none follows the policy.
export function supportsVersion(installedVersion: string | null | undefined, minimum: string, { allowUnknown }: UnknownBuildPolicy): boolean {
    const version = /(?:^|[^0-9])v?(\d+)\.(\d+)\.(\d+)(?:$|[^0-9])/u.exec(installedVersion ?? "");
    if (!version) return allowUnknown;
    const [, ...installed] = version.map(Number);
    const required = minimum.split(".").map(Number);
    for (let index = 0; index < required.length; index++) {
        const difference = installed[index] - required[index];
        if (difference !== 0) return difference > 0;
    }
    return true;
}
