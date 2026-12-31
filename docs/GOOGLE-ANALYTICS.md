# Google Analytics

The live site counts visits and games with Google Analytics 4, loaded through Google Tag Manager. This is separate from the match analytics in [ANALYTICS.md](ANALYTICS.md), which stay in this application.

| | |
|---|---|
| Container | `GTM-PK3C7KPB`, shared by jevplay.games and its games. The only place it is set here is `CONTAINER_ID` in `public/site-tags.js` |
| GA4 stream | `G-19T2RGVVGZ`, set in the container |
| Runs on | `mastermind.jevplay.games` only. Localhost, other hostnames and the Discord Activity (`frame_id` in the address) load nothing. Change the hostname in `site-tags.js` when the site moves; the container has its own hostname list |
| Host policy | `server/security.js` adds the Google hosts to the Content-Security-Policy of pages, except pages opened with `frame_id` and API answers |

## Privacy

- Consent defaults are set before the container loads. Advertising signals are denied everywhere. `analytics_storage` is denied in the 27 EU states, Iceland, Liechtenstein, Norway, the UK and Switzerland, and granted elsewhere. There is no consent banner.
- The page address is reported as origin, path and `utm_*` parameters. Launch links carry a one-time ticket in the query, so nothing else is kept. The referrer is reduced to its origin, or to origin and path when it is this site.
- Never send names, Discord or community IDs, match or session IDs, codes, guesses, prompts or tokens. Push events only through `public/track.js`.
- There is no `<noscript>` frame: the game needs JavaScript, and the frame would skip the hostname, Discord and address rules.

## Events

Every push sets every parameter key, `undefined` where unused, because data layer values persist between pushes. `game_name` is always `mastermind`, the first label of the hostname.

| Event | When | Parameters |
|---|---|---|
| `page_view` | Page load, sent once by the Google tag | |
| `game_start` | The player's first guess is confirmed. Opening the page starts a match by itself, so that is not counted | `game_name`, `opponent`, `difficulty`, `ranked` |
| `game_finish` | The match ends after the player has guessed | the same and `result` |
| `login` | Discord sign-in completed after the player pressed the sign-in button in this tab | `game_name`, `method` = `Discord` |
| `select_content` | The player opens Reports or another section of it | `game_name`, `content_type` = `report`, `content_id` = `overview`, `players`, `matches`, `log`, `game`, `analysis`, `record`, `leaderboards` or `benchmarks` |
| `export_data` | A file is handed to the browser | `game_name`, `export_format` = `json` or `csv` |

`opponent` is `jev` or `local`; a Jev match in which a fallback was used stays `jev`. `difficulty` is `easy`, `normal`, `hard` or `jev`. `ranked` is a boolean. `result` is `win`, `loss`, `draw`, `resigned` or `expired`, from the player's side.

A match is only a baseline when a page first sees it, so a reload repeats neither event. A match resumed after a reload reports its finish only. The last report is noted in this browser (`mm:counted` in local storage), so the same match open in a second tab is not counted twice. Not counted: a match left or resigned before the first guess, and a match that ended while no page was watching.

`tests/site-tags.test.mjs` covers the loader, the policy and the events without contacting Google.

## Live deployment and rollback

The live Worker is `jev-mastermind`, on the custom domain `mastermind.jevplay.games`. The committed `wrangler.toml` describes the planned rename: its Worker `jev-typecrack` and domain `typecrack.jevplay.games` do not exist yet, so do not deploy it unchanged. Use an uncommitted config with the live name, domain, variables and bindings.

The version before Google Analytics is `93d64121-b167-472c-9f5d-ed52f8d19b6e` (built from `bc76048`). To go back:

```sh
npx wrangler rollback 93d64121-b167-472c-9f5d-ed52f8d19b6e --name jev-mastermind
```

To stop only the analytics, remove the `site-tags.js` line from `public/index.html` and deploy.
