import "server-only";
import type { LocaleDefinition } from "../types";

// This locale owns its activation and namespace loaders; disabled locales ship no dictionaries.
const definition: LocaleDefinition = {
    locale: "ko",
    name: "한국어",
    enabled: true,
    openGraphLocale: "ko_KR",
    dictionaries: {
        "common": () => import("../dictionaries/ko/common.json"),
        "home": () => import("../dictionaries/ko/home.json"),
        "account": () => import("../dictionaries/ko/account.json"),
        "changelog": () => import("../dictionaries/ko/changelog.json"),
        "cheats": () => import("../dictionaries/ko/cheats.json"),
        "login": () => import("../dictionaries/ko/login.json"),
        "servers": () => import("../dictionaries/ko/servers.json"),
        "managed-server": () => import("../dictionaries/ko/managed-server.json"),
        "server-common": () => import("../dictionaries/ko/server-common.json"),
        "server-wireframe": () => import("../dictionaries/ko/server-wireframe.json"),
        "server-v2": () => import("../dictionaries/ko/server-v2.json"),
        "support": () => import("../dictionaries/ko/support.json"),
        "hosting": () => import("../dictionaries/ko/hosting.json"),
        "not-found": () => import("../dictionaries/ko/not-found.json"),
        "guides": () => import("../dictionaries/ko/guides.json"),
    },
};

export default definition;
