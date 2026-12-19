import "server-only";
import type { LocaleDefinition } from "../types";

// This locale owns its activation and namespace loaders; disabled locales ship no dictionaries.
const definition: LocaleDefinition = {
    locale: "en",
    name: "English",
    enabled: true,
    openGraphLocale: "en_US",
    dictionaries: {
        "common": () => import("../dictionaries/en/common.json"),
        "home": () => import("../dictionaries/en/home.json"),
        "account": () => import("../dictionaries/en/account.json"),
        "changelog": () => import("../dictionaries/en/changelog.json"),
        "cheats": () => import("../dictionaries/en/cheats.json"),
        "login": () => import("../dictionaries/en/login.json"),
        "servers": () => import("../dictionaries/en/servers.json"),
        "managed-server": () => import("../dictionaries/en/managed-server.json"),
        "server-common": () => import("../dictionaries/en/server-common.json"),
        "server-wireframe": () => import("../dictionaries/en/server-wireframe.json"),
        "server-v2": () => import("../dictionaries/en/server-v2.json"),
        "support": () => import("../dictionaries/en/support.json"),
        "hosting": () => import("../dictionaries/en/hosting.json"),
        "not-found": () => import("../dictionaries/en/not-found.json"),
        "guides": () => import("../dictionaries/en/guides.json"),
    },
};

export default definition;
