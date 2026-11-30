# Main menu notices

The co-op mod shows a small notices panel on the game's main menu. It cycles through image cards with a caption every 10 seconds, and clicking a card opens its link in the browser. The cards come from this site, so they can change without a mod release.

- Manifest: `public/notices/notices.json`, served at https://bannerlordcoop.com/notices/notices.json
- Images: `public/notices/*.png`, served from the same origin

## Manifest format

```json
{
  "version": 1,
  "notices": [
    {
      "id": "vote-war-sails-competition",
      "order": 1,
      "imageUrl": "/notices/vote-war-sails-competition.png",
      "caption": "Vote for Co-op in the War Sails competition",
      "linkUrl": "https://competition.taleworlds.com/auth/steam?vote=28"
    }
  ]
}
```

The mod drops any notice that breaks these rules, and hides the panel if none are left or the manifest itself is invalid. `tests/notices-manifest.test.ts` checks the same rules, so a bad edit fails CI.

- `version` is `1`, and there are at most 10 notices.
- `id` matches `^[a-z0-9-]{1,64}$` and is unique.
- `order` is an integer. Notices show in ascending order.
- `caption` is a single line of 1 to 80 characters. Keep it under about 45 so it fits on one line in the game.
- `imageUrl` is a root-relative path under `/notices/` ending in `.png`. The file is a real 8-bit RGB or RGBA PNG (not palette), exactly 960x540 and at most 1 MiB. The game shows it at about 480x270, so keep text on the card large.
- `linkUrl` is an absolute `https` web link with no credentials. That is all the mod checks, so a new link needs only a site deploy, never a mod release.

`tests/notices-manifest.test.ts` also keeps links to a curated list, so a typo fails CI: our site (`bannerlordcoop.com` or `www.`), the ModDB mod page `https://www.moddb.com/mods/bannerlord-coop` (or a page under it), and TaleWorlds' War Sails Modding Competition vote page `https://competition.taleworlds.com/vote` (no query) or its Steam vote login `https://competition.taleworlds.com/auth/steam?vote=<entry>`. To link somewhere new, add it to that list in the same PR as the notice.

## Adding or editing a notice

1. Add the 960x540 PNG to `public/notices/`.
2. Add or edit the entry in `notices.json`.
3. Run `npx tsx --test tests/notices-manifest.test.ts`.

The mod downloads the manifest and images again on each game launch, with a short timeout, and keeps the last good copy on disk. Players who can't reach the site see that cached copy, or no panel if they have never loaded one. `public/_headers` caches `/notices/*` for five minutes, so an edit reaches players within a few minutes of deploying.

When replacing an image with different artwork, give it a new file name (for example `vote-war-sails-competition-2.png`) and update `imageUrl`, so no cache in between keeps serving the old picture under the same URL.
