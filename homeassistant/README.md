# Home Assistant

NewReleases in Home Assistant: a REST sensor on `/api/ha`, three rest_commands, and a
dashboard card that lists releases, plays previews and toggles Listen later.

To install:

0. NewReleases listens on 127.0.0.1 by default. Unless Home Assistant runs on the same
   machine, set `HOST=0.0.0.0` in NewReleases' `.env` and restart it, so HA can reach it
   over your network. The app has no login, so only do this on a network you trust.
1. Copy `newreleases.example.yaml` to `/config/packages/newreleases.yaml` and replace every
   `<your-host>` with the address of the machine running NewReleases. `configuration.yaml`
   needs `homeassistant: packages: !include_dir_named packages`. Restart HA.
2. `newreleases-card.js` goes to `/config/www/newreleases-card/`. Add it as a dashboard
   resource (JavaScript module): `/local/newreleases-card/newreleases-card.js?v=<version>`;
   bump `?v=` after every change so browsers reload it.
3. Card config:

```yaml
type: custom:newreleases-card
entity: sensor.newreleases
max: 6               # rows shown
tab: latest          # latest | upcoming | listen_later
app_path: /new-releases/app   # HA view that embeds the full app (optional)
```

The server address lives only in your copy of the package. If the machine running
NewReleases gets a new address, change it there and reload the package. When the server is
unreachable the sensor reads `unavailable` and the card says so.

To keep your own copy next to the example in this folder, name it `newreleases.local.yaml`:
files matching `*.local.yaml` are ignored by git.
