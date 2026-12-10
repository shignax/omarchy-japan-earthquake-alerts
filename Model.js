.pragma library

// Pure helpers for the Japan Earthquake Alerts widget: parsing and validating
// what comes back from P2P地震情報 and Wolfx, the alert rules, and the curl
// argument list.
// Nothing in here touches QML, so tests/model.test.mjs can run it under node.

// EEW warnings (警報) and quake reports. https://www.p2pquake.net/develop/
var P2P_EEW_URL = "https://api.p2pquake.net/v2/history?codes=556&limit=1"
var P2P_HISTORY_URL = "https://api.p2pquake.net/v2/history?codes=551&limit=10"
// Development only (the `sandbox` setting): P2P地震情報's sandbox replays
// real 2023 bulletins, about one every 30 seconds.
var P2P_SANDBOX_EEW_URL = "https://api-v2-sandbox.p2pquake.net/v2/history?codes=556&limit=1"
var P2P_SANDBOX_HISTORY_URL = "https://api-v2-sandbox.p2pquake.net/v2/history?codes=551&limit=10"
// Latest EEW, forecasts (予報) included. https://wolfx.jp/en/docs/open-api/
var WOLFX_EEW_URL = "https://api.wolfx.jp/jma_eew.json"
// NIED's own Kyoshin Monitor page, only ever opened in the browser.
var KMONI_PAGE_URL = "http://www.kmoni.bosai.go.jp/"

// Byte budgets curl enforces while receiving (--max-filesize), several times
// what each source actually sends.
var LIMITS = {
  eew: 64 * 1024,        // ~1 KB
  quakes: 256 * 1024     // ~17 KB for 10 reports
}

var JST_OFFSET_MS = 9 * 3600 * 1000
var MAX_TEXT = 48
var MAX_AREAS = 20
// An EEW stays on screen this long after its latest report.
var EEW_HOLD_MS = 3 * 60 * 1000

function pad(n, width) {
  var s = String(n)
  while (s.length < width) s = "0" + s
  return s
}

// "2026/12/08 00:41:06" or "20261208004106" (JST) -> epoch ms, NaN if malformed.
function parseJst(text) {
  var s = String(text === undefined || text === null ? "" : text).slice(0, 32)
  var m = /^(\d{4})\/?(\d{2})\/?(\d{2})[ T]?(\d{2}):?(\d{2}):?(\d{2})(\.\d+)?$/.exec(s)
  if (!m) return NaN
  var y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], se = +m[6]
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 60) return NaN
  return Date.UTC(y, mo - 1, d, h, mi, se) - JST_OFFSET_MS
}

function cleanText(value) {
  if (value === undefined || value === null) return ""
  // Strip control characters and anything markup-shaped: the text reaches the
  // bar tooltip (rich text) and notifications.
  return String(value).replace(/[\u0000-\u001f\u007f<>&]/g, "").trim().slice(0, MAX_TEXT)
}

function cleanNumber(value, min, max) {
  if (value === undefined || value === null || value === "" || typeof value === "boolean") return NaN
  var n = Number(value)
  if (!isFinite(n) || n < min || n > max) return NaN
  return n
}

function truthy(value) {
  return value === true || value === "true" || value === 1 || value === "1"
}

var INTENSITIES = ["0", "1", "2", "3", "4", "5弱", "5強", "6弱", "6強", "7"]

// Rank used to decide how loud to be: 0..9, -1 when unknown.
function intensityRank(label) {
  return INTENSITIES.indexOf(String(label))
}

// "5-", "5弱", "５弱", "震度5弱" -> "5弱"; "" if not an intensity.
function normalizeIntensity(value) {
  var s = String(value === undefined || value === null ? "" : value).trim()
  s = s.replace(/[０-９]/g, function(c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0) })
  s = s.replace(/^震度/, "").replace(/-$/, "弱").replace(/\+$/, "強")
  return INTENSITIES.indexOf(s) >= 0 ? s : ""
}

var P2P_SCALES = {
  "10": "1", "20": "2", "30": "3", "40": "4", "45": "5弱", "46": "5弱以上",
  "50": "5強", "55": "6弱", "60": "6強", "70": "7"
}

function p2pScaleLabel(code) {
  var key = String(Math.floor(Number(code)))
  return P2P_SCALES.hasOwnProperty(key) ? P2P_SCALES[key] : ""
}

// Shared shape of an EEW report, whichever source it came from.
function makeEew(fields) {
  return {
    id: fields.id,
    serial: fields.serial,
    final: fields.final === true,
    cancelled: fields.cancelled === true,
    warning: fields.warning === true,
    // 仮定震源要素: magnitude and depth are placeholders, so they are dropped.
    assumed: fields.assumed === true,
    region: fields.region || "",
    magnitude: fields.assumed ? NaN : fields.magnitude,
    depth: fields.assumed ? NaN : fields.depth,
    intensity: fields.intensity || "",
    areas: fields.areas || [],
    // Before the MAX_AREAS cut, for "and N more".
    areaCount: Math.max(fields.areaCount || 0, (fields.areas || []).length),
    issuedAt: fields.issuedAt,
    source: fields.source
  }
}

function maxIntensity(areas) {
  var best = ""
  for (var i = 0; i < areas.length; i++)
    if (intensityRank(areas[i].scale) > intensityRank(best)) best = areas[i].scale
  return best
}

// P2P地震情報 history (code 556) -> newest EEW warning, or null. Tests are dropped.
function parseP2pEew(arr) {
  if (!Array.isArray(arr)) return null
  for (var i = 0; i < arr.length && i < 10; i++) {
    var item = arr[i]
    if (!item || item.code !== 556 || truthy(item.test) || !item.issue) continue
    var id = cleanText(item.issue.eventId)
    var issuedAt = parseJst(item.issue.time)
    if (!/^\d{14}$/.test(id) || isNaN(issuedAt)) continue
    var eq = item.earthquake || {}
    var hypo = eq.hypocenter || {}
    var areas = []
    var list = Array.isArray(item.areas) ? item.areas : []
    for (var j = 0; j < list.length && areas.length < MAX_AREAS; j++) {
      var a = list[j] || {}
      var name = cleanText(a.name)
      if (name) areas.push({ name: name, scale: normalizeIntensity(p2pScaleLabel(a.scaleFrom)) })
    }
    var serial = cleanNumber(item.issue.serial, 1, 999)
    return makeEew({
      id: id,
      serial: isNaN(serial) ? 0 : serial,
      final: false,  // P2P doesn't say
      cancelled: item.cancelled === true,
      warning: true,
      assumed: cleanText(eq.condition) === "仮定震源要素",
      region: cleanText(hypo.name),
      magnitude: cleanNumber(hypo.magnitude, 0, 10),
      depth: cleanNumber(hypo.depth, 0, 1000),
      intensity: maxIntensity(areas),
      areas: areas,
      areaCount: list.length,
      issuedAt: issuedAt,
      source: "p2p"
    })
  }
  return null
}

// Wolfx jma_eew.json -> EEW report (forecast or warning), or null. Drills are dropped.
function parseWolfxEew(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null
  if (truthy(obj.isTraining)) return null
  var id = cleanText(obj.EventID)
  var issuedAt = parseJst(obj.AnnouncedTime)
  if (!/^\d{14}$/.test(id) || isNaN(issuedAt)) return null
  var areas = []
  var list = Array.isArray(obj.WarnArea) ? obj.WarnArea : []
  for (var j = 0; j < list.length && areas.length < MAX_AREAS; j++) {
    var a = list[j] || {}
    var name = cleanText(a.Chiiki)
    if (name) areas.push({ name: name, scale: normalizeIntensity(a.Shindo1) })
  }
  var serial = cleanNumber(obj.Serial, 1, 999)
  return makeEew({
    id: id,
    serial: isNaN(serial) ? 0 : serial,
    final: truthy(obj.isFinal),
    cancelled: truthy(obj.isCancel),
    warning: truthy(obj.isWarn),
    assumed: truthy(obj.isAssumption),
    region: cleanText(obj.Hypocenter),
    magnitude: cleanNumber(obj.Magnitude !== undefined ? obj.Magnitude : obj.Magunitude, 0, 10),
    depth: cleanNumber(obj.Depth, 0, 1000),
    intensity: normalizeIntensity(obj.MaxIntensity),
    areas: areas,
    areaCount: list.length,
    issuedAt: issuedAt,
    source: "wolfx"
  })
}

// Whether an EEW poll's JSON is a well-formed answer from its feed: an
// error object, or anything not in the feed's schema, is not, and must not
// count as the feed being up (see eewFeedState). A well-formed answer may
// still hold no current EEW, or only a drill or test.
// P2P地震情報: an array (empty, or code 556 entries with an issue time and a
// 14-digit event ID). Wolfx: one object with a 14-digit EventID and an
// AnnouncedTime.
function eewResponseValid(obj, forecast) {
  if (forecast) {
    return !!obj && typeof obj === "object" && !Array.isArray(obj)
      && /^\d{14}$/.test(cleanText(obj.EventID)) && !isNaN(parseJst(obj.AnnouncedTime))
  }
  if (!Array.isArray(obj) || obj.length > 100) return false
  for (var i = 0; i < obj.length; i++) {
    var item = obj[i]
    if (!item || typeof item !== "object" || item.code !== 556) return false
    if (!item.issue || typeof item.issue !== "object") return false
    if (!/^\d{14}$/.test(cleanText(item.issue.eventId)) || isNaN(parseJst(item.issue.time))) return false
  }
  return true
}

// A report counts as in progress for EEW_HOLD_MS after it was issued; both
// sources keep returning the last EEW long after it is over.
function eewIsCurrent(report, now) {
  if (!report) return false
  var age = now - report.issuedAt
  return age > -60 * 1000 && age < EEW_HOLD_MS
}

var TSUNAMI = { "None": "none", "Unknown": "unknown", "Checking": "checking",
                "NonEffective": "minor", "Watch": "watch", "Warning": "warning" }

// P2P地震情報 history (code 551) -> up to `limit` quakes, newest first.
function parseQuakes(arr, limit) {
  var out = []
  if (!Array.isArray(arr)) return out
  var max = Math.min(Number(limit) || 5, 20)
  for (var i = 0; i < arr.length && i < 50 && out.length < max; i++) {
    var item = arr[i]
    if (!item || item.code !== 551 || !item.earthquake) continue
    var eq = item.earthquake
    var hypo = eq.hypocenter || {}
    var time = parseJst(eq.time)
    if (isNaN(time)) continue
    var id = cleanText(item.id)
    if (!/^[0-9a-zA-Z]{1,40}$/.test(id)) continue
    var region = cleanText(hypo.name)
    var q = {
      id: id,
      time: time,
      region: region,
      magnitude: cleanNumber(hypo.magnitude, 0, 10),
      depth: cleanNumber(hypo.depth, 0, 1000),
      scale: p2pScaleLabel(eq.maxScale),
      tsunami: TSUNAMI.hasOwnProperty(eq.domesticTsunami) ? TSUNAMI[eq.domesticTsunami] : "unknown",
      // Scale-only bulletins (震度速報) come before the hypocentre is known.
      preliminary: !!item.issue && item.issue.type === "ScalePrompt"
    }
    // One quake gets several bulletins: 震度速報 (intensity, no hypocentre),
    // 震源に関する情報 (hypocentre, no intensity), 震源・震度情報, and updates
    // of a distant quake. They make one row: the newest (first in the list)
    // with what it lacks filled in from the older ones.
    var same = sameQuakeIndex(out, time, region)
    if (same < 0) out.push(q)
    else fillQuake(out[same], q)
  }
  return out
}

function fillQuake(row, older) {
  if (row.region === "") row.region = older.region
  if (isNaN(row.magnitude)) row.magnitude = older.magnitude
  if (isNaN(row.depth)) row.depth = older.depth
  if (row.scale === "") row.scale = older.scale
  if (row.tsunami === "unknown") row.tsunami = older.tsunami
  if (row.preliminary && !older.preliminary) row.preliminary = false
}

// HH:mm in JST, for list rows.
function jstClock(ms) {
  var d = new Date(ms + JST_OFFSET_MS)
  return pad(d.getUTCHours(), 2) + ":" + pad(d.getUTCMinutes(), 2)
}

function jstDate(ms) {
  var d = new Date(ms + JST_OFFSET_MS)
  return pad(d.getUTCMonth() + 1, 2) + "/" + pad(d.getUTCDate(), 2)
}

// Whether a new EEW report is worth a desktop notification: the first one for
// an event, a cancellation, a forecast becoming a warning, or a higher intensity.
function shouldNotify(previous, next) {
  if (!next) return false
  if (!previous || previous.id !== next.id) return true
  if (next.cancelled && !previous.cancelled) return true
  if (next.warning && !previous.warning) return true
  return intensityRank(next.intensity) > intensityRank(previous.intensity)
}

// Whether an EEW report should alert (notification, sound, popup), given
// `lastAlerted`, the last report that did (null if none). Warnings always
// count; a forecast (予報) only once its forecast maximum intensity reaches
// `forecastScale` ("3", "5弱", ...; "" never). A cancellation alerts only if
// its event did, and a later report of an event that alerted, as shouldNotify
// says.
function eewShouldAlert(lastAlerted, next, forecastScale) {
  if (!next) return false
  var sameEvent = !!lastAlerted && lastAlerted.id === next.id
  if (next.cancelled) return sameEvent && !lastAlerted.cancelled
  var floor = intensityRank(forecastScale)
  if (!next.warning && (floor < 0 || intensityRank(next.intensity) < floor)) return false
  return shouldNotify(sameEvent ? lastAlerted : null, next)
}

// Quakes in `quakes` worth an alert: max scale at least `minScale` ("3",
// "5弱", ...; "" turns quake alerts off), not already seen at that intensity
// (see markQuakesSeen), and recent enough to still matter.

// Same origin minute, and the same region or one not known yet (a 震度速報
// comes before the hypocentre is).
function sameQuakeIndex(list, time, region) {
  for (var j = 0; j < list.length; j++)
    if (list[j].time === time && (list[j].region === region || list[j].region === "" || region === ""))
      return j
  return -1
}

function quakeRank(q) { return intensityRank(String(q.scale).replace("以上", "")) }

// `seen` maps a quake's origin time to the highest intensity rank already
// seen for it, so a later bulletin for the same quake alerts again only if
// it raises the intensity. `now` null skips the age check (the sandbox,
// whose quakes are from 2023 and not replayed in order).
function quakesToAlert(quakes, seen, minScale, now) {
  var out = []
  var floor = intensityRank(minScale)
  if (floor < 0 || !Array.isArray(quakes)) return out
  for (var i = 0; i < quakes.length; i++) {
    var q = quakes[i]
    if (!q) continue
    var rank = quakeRank(q)
    if (seen.hasOwnProperty(q.time) && rank <= seen[q.time]) continue
    if (now !== null && now - q.time > 30 * 60 * 1000) continue
    if (rank < floor) continue
    out.push(q)
  }
  return out
}

// Records `quakes` in `seen` (see quakesToAlert) and returns it.
function markQuakesSeen(quakes, seen) {
  for (var i = 0; quakes && i < quakes.length; i++) {
    var q = quakes[i], rank = quakeRank(q)
    if (!seen.hasOwnProperty(q.time) || rank > seen[q.time]) seen[q.time] = rank
  }
  return seen
}

// Setting value -> volume in 0..1 for pw-play, `fallback` when not a number.
function clampVolume(value, fallback) {
  var n = Number(value)
  if (value === null || value === "" || typeof value === "boolean" || !isFinite(n)) return fallback
  return Math.max(0, Math.min(1, n))
}

// curl argv for one HTTPS GET. Fixed options, no shell, the URL last after
// "--"; redirects are never followed and no compression is requested, so the
// byte budget counts exactly what reaches the shell.
function curlArgs(url, maxBytes, maxTime) {
  return ["curl", "--silent", "--fail",
          "--proto", "=https", "--max-redirs", "0",
          "--connect-timeout", "5", "--max-time", String(maxTime || 10),
          "--max-filesize", String(maxBytes),
          "--", url]
}

// JSON text from curl -> value, null when it is not usable.
function parseJson(text, maxBytes) {
  var s = String(text === undefined || text === null ? "" : text)
  if (s === "" || s.length > maxBytes) return null
  try { return JSON.parse(s) } catch (e) { return null }
}

// ---- Kyoshin Monitor mini window -------------------------------------------

// Size of the small floating browser window for the Kyoshin Monitor page.
// Chromium draws its own title bar above the window's reported position, so
// a window placed at the top leaves `titlebar` pixels free for it.
var KMONI_WINDOW = { width: 380, height: 640, gap: 12, titlebar: 36 }

// Addresses of browser app windows showing the Kyoshin Monitor, from
// `hyprctl clients -j`. Chromium names an --app window after the host
// ("chrome-www.kmoni.bosai.go.jp__-Default"); other Chromium browsers differ
// only in the prefix. Addresses are checked, since they go into a dispatch.
function kmoniWindows(clients) {
  var out = []
  if (!Array.isArray(clients)) return out
  for (var i = 0; i < clients.length && i < 500; i++) {
    var c = clients[i]
    if (!c || typeof c.address !== "string" || !/^0x[0-9a-fA-F]{1,16}$/.test(c.address)) continue
    var cls = String(c.initialClass || c["class"] || "")
    if (cls.indexOf("www.kmoni.bosai.go.jp") >= 0) out.push(c.address)
  }
  return out
}

// Where the window goes: the corner of `screen` (logical x, y, width, height)
// at the end of the bar, just clear of it. `avoid` ({ left, right } in screen
// coordinates, or null) is the widget's popup: when both are open after an
// alert, the window goes beside it rather than under it.
function kmoniWindowPosition(screen, barPosition, barSize, size, avoid) {
  var w = size.width, h = size.height, g = size.gap
  var x = screen.x + screen.width - w - g
  var y = screen.y + g + (size.titlebar || 0)
  if (barPosition === "top") y += barSize
  else if (barPosition === "bottom") y = screen.y + screen.height - barSize - h - g
  else if (barPosition === "right") x -= barSize
  if (avoid && x < avoid.right + g && x + w > avoid.left - g) {
    x = avoid.left - g - w
    if (x < screen.x) x = avoid.right + g
  }
  return { x: Math.round(Math.max(screen.x, x)), y: Math.round(Math.max(screen.y, y)) }
}

// Hyprland Lua dispatches that un-maximize, float, size, place and pin one window.
function kmoniWindowDispatches(address, pos, size) {
  if (!/^0x[0-9a-fA-F]{1,16}$/.test(String(address))) return []
  var target = 'window = "address:' + address + '"'
  return [
    // Chromium may bring an app window back maximized, which blocks the rest.
    'hl.dsp.window.fullscreen({ mode = "maximized", action = "unset", ' + target + ' })',
    'hl.dsp.window.fullscreen({ mode = "fullscreen", action = "unset", ' + target + ' })',
    'hl.dsp.window.float({ action = "on", ' + target + ' })',
    "hl.dsp.window.resize({ x = " + Math.round(size.width) + ", y = " + Math.round(size.height) + ", " + target + " })",
    "hl.dsp.window.move({ x = " + Math.round(pos.x) + ", y = " + Math.round(pos.y) + ", " + target + " })",
    'hl.dsp.window.pin({ action = "on", ' + target + ' })'
  ]
}

// Address of the window that has the keyboard (focusHistoryID 0), or "".
// An alert opens the Kyoshin Monitor without taking focus, so focus goes
// back here once the browser has mapped its window.
function focusedWindow(clients) {
  if (!Array.isArray(clients)) return ""
  for (var i = 0; i < clients.length && i < 500; i++) {
    var c = clients[i]
    if (c && c.focusHistoryID === 0 && typeof c.address === "string" && /^0x[0-9a-fA-F]{1,16}$/.test(c.address))
      return c.address
  }
  return ""
}

// ---- sandbox -----------------------------------------------------------------

// The sandbox's bulletins carry their 2023 times, so there a report counts as
// issued when it first shows up. `last` is { key, at } from the previous call
// (null at first). The sandbox goes hours between EEWs, so the one it is
// already showing when the sandbox is turned on (or the shell starts) counts
// as new too: that is the EEW test.
function sandboxTrack(last, report, now) {
  if (!report) return last
  var key = report.id + "/" + report.serial + "/" + (report.cancelled ? "c" : "")
  if (last && last.key === key) return last
  return { key: key, at: now }
}

// ---- EEW feed health ---------------------------------------------------------

// How long without a good EEW poll before the feed counts as down: several
// 2 s polls, each with up to 5 s for curl.
var EEW_STALE_MS = 20 * 1000

// State of the EEW feed for the bar and popup, so a dead feed never looks like
// a quiet one: "off" (eewPolling is off), "starting" (no answer yet, just
// started), "ok", or "stale" (no good answer for EEW_STALE_MS). `lastOkAt` is
// when a poll last returned usable data (0 never), `startedAt` when polling
// began.
function eewFeedState(polling, lastOkAt, startedAt, now) {
  if (!polling) return "off"
  if (lastOkAt > 0 && now - lastOkAt <= EEW_STALE_MS) return "ok"
  if (lastOkAt <= 0 && now - startedAt <= EEW_STALE_MS) return "starting"
  return "stale"
}
