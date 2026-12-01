import distroData from "./content/distros.json";
import type { Distro } from "./guide-model";

const distros = distroData as Distro[];

/** Cookie that remembers the chosen distro across visits. */
export const DISTRO_COOKIE = "blc-distro-v1";

export const DISTRO_COOKIE_MAX_AGE = 31_536_000;

/** Steam listings that share a family panel. Only the selected distro's block stays. */
const STEAM_DISTRO: Record<string, string> = {
    "code-steam-ubuntu": "ubuntu",
    "code-steam-debian": "debian",
    "code-steam-fedora": "fedora",
    "code-steam-arch": "arch",
    "code-steam-manjaro": "manjaro",
    "code-steam-suse": "suse",
    "code-steam-immutable": "bazzite",
    "code-steamos-inspection-55952700": "deck",
    "code-steam-nix": "nix",
    "code-steam-flatpak": "other",
};

/** Family for each known distro id, taken from the catalog so a new entry is picked up automatically. */
export const DISTRO_FAMILIES: Record<string, string> = Object.fromEntries(distros.map((distro) => [distro.id, distro.family]));

/** A stored id is used only when it is one of the guide's distros. */
export function knownDistroId(id: string | null | undefined): string | null {
    if (!id) return null;
    return distros.some((distro) => distro.id === id) ? id : null;
}

/** Reads the distro cookie from a Next cookie store or a request cookie list. */
export function readChosenDistro(store: { get: (name: string) => { value: string } | undefined }): string | null {
    return knownDistroId(store.get(DISTRO_COOKIE)?.value ?? null);
}

/** Mint uses the Ubuntu Steam commands. Every other id is shown for every distro. */
export function codeMatchesDistro(id: string, distroId: string): boolean {
    const owner = STEAM_DISTRO[id];
    if (!owner) return true;
    if (owner === distroId) return true;
    return distroId === "mint" && owner === "ubuntu";
}
