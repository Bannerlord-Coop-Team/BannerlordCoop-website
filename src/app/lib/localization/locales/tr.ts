import "server-only";
import type { LocaleDefinition } from "../types";

// This locale owns its activation and namespace loaders; disabled locales ship no dictionaries.
const definition: LocaleDefinition = {
    locale: "tr",
    name: "Türkçe",
    enabled: true,
    openGraphLocale: "tr_TR",
    dictionaries: {
        "common": () => import("../dictionaries/tr/common.json"),
        "home": () => import("../dictionaries/tr/home.json"),
        "account": () => import("../dictionaries/tr/account.json"),
        "changelog": () => import("../dictionaries/tr/changelog.json"),
        "cheats": () => import("../dictionaries/tr/cheats.json"),
        "login": () => import("../dictionaries/tr/login.json"),
        "servers": () => import("../dictionaries/tr/servers.json"),
        "managed-server": () => import("../dictionaries/tr/managed-server.json"),
        "server-common": () => import("../dictionaries/tr/server-common.json"),
        "server-wireframe": () => import("../dictionaries/tr/server-wireframe.json"),
        "server-v2": () => import("../dictionaries/tr/server-v2.json"),
        "support": () => import("../dictionaries/tr/support.json"),
        "hosting": () => import("../dictionaries/tr/hosting.json"),
        "not-found": () => import("../dictionaries/tr/not-found.json"),
        "guides": () => import("../dictionaries/tr/guides.json"),
    },
};

export default definition;
