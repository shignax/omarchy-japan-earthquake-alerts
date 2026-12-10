# Japan Earthquake Alerts — earthquake early warnings for the Omarchy bar

English | [日本語](README.ja.md)

Shows Japan's Earthquake Early Warnings (緊急地震速報) in the Omarchy bar, with
an alert chime, and the latest quakes in a popup.

> [!IMPORTANT]
> This plugin supplements official alerts (TV, radio, the cell broadcast on
> your phone); don't rely on it alone. It depends on third-party feeds and
> your network, and it can only warn while the computer is on and online.

<img src="preview.png" alt="Japan Earthquake Alerts popup" width="321">

**Bar:** `󱑽` while the EEW feed is answering and there is no EEW. During an
EEW it shows `󰀦 震度6弱` (the forecast maximum intensity) in the urgent color.
If the EEW feed has not answered for 20 s (network down, service outage,
unusable data), the icon dims and shows `󱑽 !`, and the popup says since when
warnings may not arrive. With `eewPolling` off the icon is dimmed. The tooltip
always says which of these it is.

**Popup** (left click):

- During an EEW: a banner with the epicenter region, forecast maximum
  intensity, magnitude and depth, and the areas where strong shaking is
  expected
- The six most recent quakes (JMA bulletins), with tsunami warnings and
  advisories
- A button that opens NIED's Kyoshin Monitor (強震モニタ) page as a web app in
  a small floating window, pinned to every workspace, in the corner next to
  the bar. Pressing it again brings that window back. The page is NIED's own,
  shown by the browser; the plugin itself never fetches anything from the
  Kyoshin Monitor.

Middle click refreshes the quake list. Bind
`omarchy-shell shell toggle io.github.shignax.japan-eq` to a key to open it
from the keyboard.

## Alerts

- **EEW:** a desktop notification, an alert chime, and the popup opens by
  itself, for the first report of an event, when the forecast intensity rises,
  and when a forecast becomes a warning. A cancellation only notifies. Drills
  and test messages are ignored.
  - By default only **warnings** (警報) are received. JMA issues them when it
    expects intensity 5- (震度5弱) or more, so they only come for strong
    shaking.
  - With `eewForecast`, **forecasts** (予報) arrive too, for much smaller
    quakes (JMA issues them from M3.5 or a forecast intensity of 3). A
    forecast alerts once its forecast maximum intensity reaches
    `eewForecastScale` (震度3 by default); smaller ones only show in the bar
    and popup. A forecast that later rises to it alerts then.
- **Quake reports without an EEW:** the same, for a new report whose maximum
  intensity reaches `quakeAlertScale` (震度3 by default). Starting the shell
  does not replay earlier reports, and a quake whose EEW already sounded in the
  last 10 minutes does not sound again.

A popup opened by an alert does not take keyboard focus, and closes 90 seconds
after the warning ends. Click the widget to close it sooner.

With `kmoniOnAlert`, an EEW also opens the Kyoshin Monitor window, beside the
popup, once per event, and keyboard focus goes back to the window you were in.
It is off by default: with it on, everyone's machine loads NIED's page at the
same moment, just when NIED's service is busiest.

**This is not an official warning service.** EEWs reach the plugin through
unofficial relays and by polling, about one to three seconds late at best, and
can be delayed or missed. Don't rely on it for safety; use official channels
(TV, radio, the cell broadcast on your phone).

## Install

```bash
omarchy plugin add https://github.com/shignax/omarchy-japan-earthquake-alerts.git --enable
```

`--enable` turns the plugin on and asks where to put it on the bar. To place it
yourself instead:

```bash
omarchy bar put io.github.shignax.japan-eq --section right
```

Update with `omarchy plugin update io.github.shignax.japan-eq`.

### Remove

```bash
omarchy plugin remove io.github.shignax.japan-eq
```

This disables the plugin and deletes its folder. Its settings stay in
`~/.config/omarchy/shell.json` until you remove the widget's entry there.

### From a local checkout (development)

```bash
dest=~/.config/omarchy/plugins/io.github.shignax.japan-eq
mkdir -p "$dest/i18n" "$dest/sounds"
cp manifest.json BarWidget.qml Model.js "$dest/"
cp i18n/*.json "$dest/i18n/"
cp sounds/alert.oga "$dest/sounds/"
omarchy bar put io.github.shignax.japan-eq --section right
```

Copy the files rather than symlinking the folder: Omarchy rejects symlinked
plugin folders. Repeat the `cp` lines after each change. If the bar keeps
showing old code, run `omarchy restart shell`.

### Dependencies

All are part of a standard Omarchy install:

- `curl` 8.4 or later, for every network request
- `pw-play` (PipeWire), for the alert chime
- `omarchy-notification-send`, for desktop notifications
- `omarchy-launch-webapp` and a Chromium-based browser, to open the Kyoshin
  Monitor page, and `hyprctl` to find its window

## Settings

On the widget's entry in `~/.config/omarchy/shell.json`:

```json
{
  "id": "io.github.shignax.japan-eq",
  "eewPolling": true,
  "eewForecast": false,
  "quakePolling": true,
  "notifications": true,
  "sound": true,
  "soundFile": "",
  "soundVolume": 0.5,
  "autoOpen": true,
  "kmoniOnAlert": false,
  "eewForecastScale": "3",
  "quakeAlertScale": "3"
}
```

| Setting | Default | |
|---|---|---|
| `eewPolling` | `true` | Check for EEWs every 2 s. With `false`, only while the popup is open. |
| `eewForecast` | `false` | Also receive EEW forecasts (予報), from Wolfx instead of P2P地震情報 |
| `quakePolling` | `true` | Fetch the quake list every minute. With `false`, only when the popup opens. |
| `notifications` | `true` | Desktop notifications |
| `sound` | `true` | Alert chime |
| `soundFile` | `""` | A sound file to play instead of the bundled chime |
| `soundVolume` | `0.5` | Chime volume, 0.0–1.0, relative to the system volume |
| `autoOpen` | `true` | Open the popup on an alert |
| `kmoniOnAlert` | `false` | Also open the Kyoshin Monitor window on an EEW, without taking keyboard focus |
| `eewForecastScale` | `"3"` | With `eewForecast`, the lowest forecast maximum intensity of a forecast that alerts; `""` never. Warnings always alert |
| `quakeAlertScale` | `"3"` | Lowest maximum intensity (`"1"`–`"7"`, `"5弱"`, `"5強"`, …) of a quake report that alerts; `""` turns these alerts off |

## Data sources and network use

| What | Source | When | Size limit |
|---|---|---|---|
| EEW warnings | [P2P地震情報](https://www.p2pquake.net/develop/) `/v2/history?codes=556` | every 2 s (`eewPolling`) | 64 KB |
| EEW forecasts and warnings, instead | [Wolfx](https://wolfx.jp/en/docs/open-api/) `jma_eew.json` | every 2 s, only with `eewForecast` | 64 KB |
| Recent quakes | P2P地震情報 `/v2/history?codes=551` | every 1 min (`quakePolling`) and when the popup opens | 256 KB |

Every request is a read-only HTTPS GET made by its own `curl` process with a
fixed argument list (no shell). curl enforces each size limit while receiving
(`--max-filesize`), redirects are never followed, and no compression is
requested. Both sources answer about 1 KB per EEW check; at the defaults the
plugin makes about 31 requests a minute to P2P地震情報, within its published
limit of 60.

What comes back is treated as untrusted: JSON is parsed and every field
validated and range-checked in `Model.js` before use, text is stripped of
control characters and markup and shown only as plain text, and values reach
notifications as program arguments, never through a shell.

Both sources relay JMA bulletins and are unofficial:

- P2P地震情報 allows commercial and non-commercial use free of charge, without
  warranty, and its API documentation advises against relying on its EEW feed
  as a warning.
- Wolfx is an independent, unofficial project; its terms allow displaying the
  data and sending notifications to end users.

The Kyoshin Monitor button only opens `http://www.kmoni.bosai.go.jp/`, NIED's
own page, in the browser, and then floats, sizes and pins that browser window
through Hyprland. This plugin is not affiliated with JMA, NIED,
P2P地震情報 or Wolfx, and does not make its own forecasts.

## Tests

```bash
node --test tests/
```

`tests/model.test.mjs` covers parsing and validation of both EEW sources and
the quake reports against real saved responses (`tests/fixtures/`), including
markup-shaped input, the alert rules, and the curl argument list.

To try the alerts without waiting for a quake, add `"sandbox": true` to the
widget's entry. The plugin then reads P2P地震情報's sandbox
(`api-v2-sandbox.p2pquake.net`), which replays real 2023 bulletins, a new one
about every 30 seconds. The EEW it is showing when the sandbox is turned on
alerts at once, as do later ones as they appear; notifications and the popup
are labeled as the sandbox, and `eewForecast` is ignored (Wolfx has no
sandbox). The sandbox goes hours between EEWs, so to repeat the EEW test, turn
`sandbox` off and on again. Remove the setting when done.

`tools/gen-alert-sound.py` regenerates `sounds/alert.oga`.

## License

MIT. See [LICENSE](LICENSE).
