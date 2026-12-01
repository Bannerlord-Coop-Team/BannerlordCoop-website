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
      "id": "rent-a-server",
      "order": 2,
      "imageUrl": "/notices/rent-a-server.png",
      "caption": "Rent your own Co-op server",
      "linkUrl": "https://bannerlordcoop.com/hosting"
    }
  ]
}
```

`MainMenuNoticeManifestParser` skips invalid entries and returns up to 10 valid notices for the panel. An empty list is valid and hides the panel. The mod can use its last good copy if the downloaded manifest is invalid. Keep the fields and shared limits here and in the website test in sync with the parser in [BannerlordCoop #5022](https://github.com/Bannerlord-Coop-Team/BannerlordCoop/pull/5022).

- `version` is `1`, and there are at most 10 notices.
- `id` matches `^[a-z0-9-]{1,64}$` and is unique.
- `order` is a signed 32-bit integer. Notices show in ascending order.
- `caption` is a single line of 1 to 80 characters. Keep it under about 45 so it fits on one line in the game.
- `imageUrl` is a root-relative path under `/notices/` ending in `.png`. The website test requires an 8-bit RGB or RGBA PNG at 960x540 and at most 1 MiB. The game shows it at about 480x270, so keep text on the card large.
- `linkUrl` is an absolute HTTPS URL with a DNS hostname, no credentials and at most 2,048 characters. For a new hostname, update `ALLOWED_LINK_HOSTS` in [the website test](../tests/notices-manifest.test.ts) in the same PR as the notice.

## Adding or editing a notice

1. Add the 960x540 PNG to `public/notices/`.
2. Add or edit the entry in `notices.json`.
3. Run `npx tsx --test tests/notices-manifest.test.ts`.

The mod downloads the manifest and images again on each game launch, with a short timeout, and keeps the last good copy on disk. Players who can't reach the site see that cached copy, or no panel if they have never loaded one. `public/_headers` caches `/notices/*` for five minutes, so an edit reaches players within a few minutes of deploying.

When replacing artwork, use a new file name such as `rent-a-server-2.png` and update `imageUrl` so players get the new image even if the previous one is still cached.
