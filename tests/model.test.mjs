// Run: node --test tests/
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"

const src = readFileSync(new URL("../Model.js", import.meta.url), "utf8").replace(/^\.pragma library\s*/, "")
const M = {}
vm.runInNewContext(src, M)

// Real responses, saved from the live APIs.
const p2pEew = JSON.parse(readFileSync(new URL("fixtures/p2p-eew.json", import.meta.url), "utf8"))
const wolfxEew = JSON.parse(readFileSync(new URL("fixtures/wolfx-eew.json", import.meta.url), "utf8"))

const EVIL = "<b>x</b>&amp;<img src=\"https://example.invalid/t\">"

test("parseJst", () => {
  const ms = Date.UTC(2026, 11, 7, 15, 41, 6)
  assert.equal(M.parseJst("2026/12/08 00:41:06"), ms)
  assert.equal(M.parseJst("20261208004106"), ms)
  assert.equal(M.parseJst("2026/12/08 00:41:06.123"), ms)
  assert.ok(Number.isNaN(M.parseJst("<img src=x>")))
  assert.ok(Number.isNaN(M.parseJst("2026/13/08 00:41:06")))
})

test("normalizeIntensity", () => {
  assert.equal(M.normalizeIntensity("5弱"), "5弱")
  assert.equal(M.normalizeIntensity("5-"), "5弱")
  assert.equal(M.normalizeIntensity("6+"), "6強")
  assert.equal(M.normalizeIntensity("震度４"), "4")
  assert.equal(M.normalizeIntensity("不明"), "")
  assert.equal(M.normalizeIntensity(undefined), "")
})

test("parseP2pEew: real warning with an assumed hypocenter", () => {
  const r = M.parseP2pEew(p2pEew)
  assert.equal(r.id, "20261119022225")
  assert.equal(r.serial, 1)
  assert.equal(r.warning, true)
  assert.equal(r.assumed, true)
  assert.equal(r.region, "熊本県天草・芦北地方")
  assert.ok(Number.isNaN(r.magnitude), "placeholder magnitude is dropped")
  assert.equal(r.intensity, "5弱")
  assert.equal(r.areas.length, 4)
  assert.equal(r.areas[0].name, "熊本県天草・芦北")
  const many = M.parseP2pEew([{ ...p2pEew[0], areas: Array.from({ length: 27 }, (_, i) => ({ name: "地域" + i, scaleFrom: 40 })) }])
  assert.equal(many.areas.length, 20)
  assert.equal(many.areaCount, 27)
  assert.equal(r.issuedAt, M.parseJst("2026/11/19 02:22:30"))
})

test("parseP2pEew: tests, junk and cancellations", () => {
  const base = p2pEew[0]
  assert.equal(M.parseP2pEew([{ ...base, test: true }]), null)
  assert.equal(M.parseP2pEew([{ code: 551 }, "junk", null]), null)
  assert.equal(M.parseP2pEew({}), null)
  const c = M.parseP2pEew([{ code: 556, cancelled: true, issue: base.issue }])
  assert.equal(c.cancelled, true)
  assert.equal(c.areas.length, 0)
})

test("parseWolfxEew: real forecast", () => {
  const r = M.parseWolfxEew(wolfxEew)
  assert.equal(r.id, "20261207230925")
  assert.equal(r.warning, false)
  assert.equal(r.final, true)
  assert.equal(r.intensity, "3")
  assert.equal(r.magnitude, 3.7)
  assert.equal(r.depth, 10)
  assert.equal(r.region, "熊本県天草・芦北地方")
})

test("parseWolfxEew: warning areas, drills, junk", () => {
  const w = M.parseWolfxEew({ ...wolfxEew, isWarn: true, MaxIntensity: "5-",
    WarnArea: [{ Chiiki: "熊本県熊本", Shindo1: "5弱", Shindo2: "5強", Type: "警報" }, {}] })
  assert.equal(w.warning, true)
  assert.equal(w.intensity, "5弱")
  assert.equal(w.areas.length, 1)
  assert.equal(M.parseWolfxEew({ ...wolfxEew, isTraining: true }), null)
  assert.equal(M.parseWolfxEew([]), null)
  assert.equal(M.parseWolfxEew({ ...wolfxEew, EventID: "x" }), null)
  assert.ok(Number.isNaN(M.parseWolfxEew({ ...wolfxEew, Magnitude: 99 }).magnitude))
})

test("eewIsCurrent: only for a few minutes after the last report", () => {
  const r = M.parseWolfxEew(wolfxEew)
  assert.equal(M.eewIsCurrent(r, r.issuedAt + 30 * 1000), true)
  assert.equal(M.eewIsCurrent(r, r.issuedAt + 10 * 60 * 1000), false)
  assert.equal(M.eewIsCurrent(null, Date.now()), false)
})

test("shouldNotify", () => {
  const a = M.parseWolfxEew({ ...wolfxEew, MaxIntensity: "4", isWarn: false })
  const b = M.parseWolfxEew({ ...wolfxEew, MaxIntensity: "5弱", isWarn: false })
  const w = M.parseWolfxEew({ ...wolfxEew, MaxIntensity: "4", isWarn: true })
  assert.equal(M.shouldNotify(null, a), true)
  assert.equal(M.shouldNotify(a, a), false)
  assert.equal(M.shouldNotify(a, b), true)
  assert.equal(M.shouldNotify(b, a), false)
  assert.equal(M.shouldNotify(a, w), true)
  assert.equal(M.shouldNotify(a, { ...a, cancelled: true }), true)
})

test("eewShouldAlert: forecasts only from the threshold, warnings always", () => {
  const f = (intensity, extra) => ({ ...M.parseWolfxEew({ ...wolfxEew, MaxIntensity: intensity, isWarn: false }), ...extra })
  const two = f("2"), three = f("3"), four = f("4")
  assert.equal(M.eewShouldAlert(null, two, "3"), false, "forecast 2 below 3")
  assert.equal(M.eewShouldAlert(null, three, "3"), true)
  assert.equal(M.eewShouldAlert(null, two, ""), false, "empty: forecasts never")
  assert.equal(M.eewShouldAlert(null, f("2", { warning: true }), "3"), true, "warnings always")
  assert.equal(M.eewShouldAlert(null, f("2", { warning: true }), ""), true)
  // A forecast rising to the threshold alerts then, as the first alert of its event.
  assert.equal(M.eewShouldAlert(null, three, "3"), true)
  assert.equal(M.eewShouldAlert(three, three, "3"), false, "same report again")
  assert.equal(M.eewShouldAlert(three, four, "3"), true, "intensity up")
  assert.equal(M.eewShouldAlert(four, three, "3"), false, "intensity down")
  // Cancellations only for an event that alerted.
  assert.equal(M.eewShouldAlert(null, f("2", { cancelled: true }), "3"), false)
  assert.equal(M.eewShouldAlert(three, f("3", { cancelled: true }), "3"), true)
  assert.equal(M.eewShouldAlert(three, f("3", { cancelled: true, id: "other" }), "3"), false)
  // A different event starts over.
  assert.equal(M.eewShouldAlert(four, f("3", { id: "other" }), "3"), true)
})

test("parseQuakes", () => {
  const q = M.parseQuakes([
    { code: 551, id: "6b16bebc71973906912546e9", issue: { type: "DetailScale" },
      earthquake: { time: "2026/12/07 23:09:00", maxScale: 45, domesticTsunami: "None",
        hypocenter: { name: "熊本県天草・芦北地方", magnitude: 3.5, depth: 10 } } },
    { code: 551, id: "bad id!", earthquake: { time: "2026/12/07 23:09:00" } },
    { code: 552 },
    "junk"
  ], 5)
  assert.equal(q.length, 1)
  assert.equal(q[0].scale, "5弱")
  assert.equal(M.jstClock(q[0].time), "23:09")
})

test("quakesToAlert", () => {
  const now = Date.UTC(2026, 11, 7, 15, 0, 0)
  const q = (id, scale, ageMin) => ({ id, scale, time: now - ageMin * 60000 })
  const list = [q("a", "3", 2), q("b", "2", 2.5), q("c", "5弱以上", 1), q("d", "4", 45), q("e", "4", 3)]
  const seenE = M.markQuakesSeen([list[4]], {})
  assert.equal(M.quakesToAlert(list, seenE, "3", now).map(x => x.id).join(), "a,c")
  assert.equal(M.quakesToAlert(list, {}, "5弱", now).map(x => x.id).join(), "c")
  assert.equal(M.quakesToAlert(list, {}, "", now).length, 0)
  // A later bulletin for the same quake alerts again only if it is stronger.
  const seenA = M.markQuakesSeen([list[0]], {})
  assert.equal(M.quakesToAlert([{ ...list[0], id: "a2" }], seenA, "3", now).length, 0)
  assert.equal(M.quakesToAlert([{ ...list[0], id: "a3", scale: "4" }], seenA, "3", now).length, 1)
})

test("parseQuakes keeps one row per quake", () => {
  const b = (id, type, time, name, maxScale) => ({ code: 551, id, issue: { type },
    earthquake: { time, maxScale, hypocenter: name === null ? {} : { name } } })
  const q = M.parseQuakes([
    b("n4", "Foreign", "2023/04/10 22:10:00", "ロシア、カムチャツカ半島東岸", -1),
    b("n3", "Foreign", "2023/04/10 22:10:00", "ロシア、カムチャツカ半島東岸", -1),
    b("n2", "DetailScale", "2023/04/10 20:05:00", "石川県能登地方", 30),
    b("n1", "ScalePrompt", "2023/04/10 20:05:00", null, 30),
    b("n0", "DetailScale", "2023/04/10 20:05:00", "千葉県東方沖", 10)
  ], 6)
  assert.equal(q.map(x => x.id).join(), "n4,n2,n0", "same minute, different regions: both kept")

  // 震源に関する情報 (no intensity) after a 震度速報 (no hypocentre): one row with both.
  const merged = M.parseQuakes([
    { code: 551, id: "m2", issue: { type: "Destination" },
      earthquake: { time: "2023/04/17 02:25:00", maxScale: -1, domesticTsunami: "None",
        hypocenter: { name: "福島県沖", magnitude: 4.9, depth: 50 } } },
    { code: 551, id: "m1", issue: { type: "ScalePrompt" },
      earthquake: { time: "2023/04/17 02:25:00", maxScale: 40, domesticTsunami: "Checking",
        hypocenter: { name: "", magnitude: -1, depth: -1 } } }
  ], 6)
  assert.equal(merged.length, 1)
  assert.equal(merged[0].region, "福島県沖")
  assert.equal(merged[0].scale, "4")
  assert.equal(merged[0].magnitude, 4.9)
  assert.equal(merged[0].tsunami, "none")
  assert.equal(merged[0].preliminary, false)
})

test("clampVolume", () => {
  assert.equal(M.clampVolume(0.5, 0.7), 0.5)
  assert.equal(M.clampVolume("0.3", 0.7), 0.3)
  assert.equal(M.clampVolume(3, 0.7), 1)
  assert.equal(M.clampVolume(-1, 0.7), 0)
  assert.equal(M.clampVolume("loud", 0.7), 0.7)
  assert.equal(M.clampVolume(null, 0.7), 0.7)
  assert.equal(M.clampVolume(true, 0.7), 0.7)
})

test("curlArgs: fixed argv, HTTPS only, no redirects, size budget", () => {
  const a = M.curlArgs(M.P2P_EEW_URL, 1024, 5)
  assert.equal(a[0], "curl")
  assert.equal(a[a.indexOf("--proto") + 1], "=https")
  assert.equal(a[a.indexOf("--max-redirs") + 1], "0")
  assert.equal(a[a.indexOf("--max-filesize") + 1], "1024")
  assert.equal(a[a.length - 2], "--")
  assert.equal(a[a.length - 1], M.P2P_EEW_URL)
  assert.ok(!a.includes("--location") && !a.includes("-L") && !a.includes("--compressed"))
  for (const url of [M.P2P_EEW_URL, M.P2P_HISTORY_URL, M.WOLFX_EEW_URL]) assert.ok(url.startsWith("https://"))
})

test("parseJson enforces the budget and rejects junk", () => {
  assert.equal(M.parseJson('{"a":1}', 100).a, 1)
  assert.equal(M.parseJson('{"a":1}', 3), null)
  assert.equal(M.parseJson("<html>", 100), null)
  assert.equal(M.parseJson("", 100), null)
})

test("text that reaches tooltips and notifications carries no markup", () => {
  const q = M.parseQuakes([{ code: 551, id: "abc", issue: { type: "DetailScale" },
    earthquake: { time: "2026/12/07 23:09:00", maxScale: 30, hypocenter: { name: EVIL, magnitude: 3, depth: 10 } } }], 5)
  const p = M.parseP2pEew([{ ...p2pEew[0], earthquake: { ...p2pEew[0].earthquake, hypocenter: { name: EVIL } },
    areas: [{ name: EVIL, scaleFrom: 45 }] }])
  const w = M.parseWolfxEew({ ...wolfxEew, Hypocenter: EVIL, WarnArea: [{ Chiiki: EVIL, Shindo1: "5弱" }] })
  for (const s of [q[0].region, p.region, p.areas[0].name, w.region, w.areas[0].name])
    assert.ok(!/[<>&]/.test(s), s)
})

test("kmoniWindows: finds browser app windows by class, checks addresses", () => {
  const clients = [
    { address: "0x55e2c787d700", class: "chrome-www.kmoni.bosai.go.jp__-Default", initialClass: "chrome-www.kmoni.bosai.go.jp__-Default" },
    { address: "0xabc", class: "brave-www.kmoni.bosai.go.jp__-Default" },
    { address: "0x1\" }) hl.exec_cmd(\"x", class: "chrome-www.kmoni.bosai.go.jp__-Default" },
    { address: "0x2", class: "foot" },
    null
  ]
  assert.equal(M.kmoniWindows(clients).join(), "0x55e2c787d700,0xabc")
  assert.equal(M.kmoniWindows("junk").length, 0)
})

test("kmoniWindowPosition: corner at the end of the bar", () => {
  const screen = { x: 0, y: 0, width: 2560, height: 1600 }
  const size = { width: 380, height: 640, gap: 12, titlebar: 36 }
  assert.equal(JSON.stringify(M.kmoniWindowPosition(screen, "top", 26, size)), '{"x":2168,"y":74}')
  assert.equal(JSON.stringify(M.kmoniWindowPosition(screen, "bottom", 26, size)), '{"x":2168,"y":922}')
  assert.equal(JSON.stringify(M.kmoniWindowPosition({ ...screen, x: 2560 }, "right", 40, size)), '{"x":4688,"y":48}')
  // Beside an open popup instead of under it.
  assert.equal(JSON.stringify(M.kmoniWindowPosition(screen, "top", 26, size, { left: 2066, right: 2386 })), '{"x":1674,"y":74}')
  assert.equal(JSON.stringify(M.kmoniWindowPosition(screen, "top", 26, size, { left: 20, right: 2540 })), '{"x":2552,"y":74}')
  assert.equal(JSON.stringify(M.kmoniWindowPosition(screen, "top", 26, size, { left: 100, right: 420 })), '{"x":2168,"y":74}')
})

test("kmoniWindowDispatches: only for a well-formed address", () => {
  const d = M.kmoniWindowDispatches("0x55e2c787d700", { x: 2168, y: 38 }, { width: 380, height: 640 })
  assert.equal(d.length, 6)
  assert.equal(d[3], 'hl.dsp.window.resize({ x = 380, y = 640, window = "address:0x55e2c787d700" })')
  assert.equal(M.kmoniWindowDispatches('0x1" }) evil', { x: 0, y: 0 }, { width: 1, height: 1 }).length, 0)
})

test("focusedWindow", () => {
  const clients = [
    { address: "0x2", focusHistoryID: 1 },
    { address: "0x55e2c6e9ff60", focusHistoryID: 0 }
  ]
  assert.equal(M.focusedWindow(clients), "0x55e2c6e9ff60")
  assert.equal(M.focusedWindow([{ address: "0x1\" evil", focusHistoryID: 0 }]), "")
  assert.equal(M.focusedWindow([]), "")
  assert.equal(M.focusedWindow(null), "")
})

test("sandboxTrack: a report counts from when it shows up, once", () => {
  const T = Date.UTC(2026, 11, 8, 3, 0, 0)
  const r1 = M.parseP2pEew(p2pEew)
  const first = M.sandboxTrack(null, r1, T)
  assert.equal(first.at, T, "the one showing when the sandbox starts is the test EEW")
  assert.equal(M.sandboxTrack(first, r1, T + 4000), first, "same report: unchanged")
  const r2 = { ...r1, serial: 2 }
  const second = M.sandboxTrack(first, r2, T + 8000)
  assert.equal(second.at, T + 8000)
  assert.equal(M.sandboxTrack(second, { ...r2, cancelled: true }, T + 11000).at, T + 11000)
  assert.equal(M.sandboxTrack(second, null, T + 14000), second)
  assert.equal(M.eewIsCurrent({ ...r2, issuedAt: second.at }, T + 68000), true)
  assert.equal(M.eewIsCurrent({ ...r2, issuedAt: second.at }, T + 8000 + 4 * 60 * 1000), false, "expires as usual")
})

test("sandbox URLs, and quakes without the age check", () => {
  const old = [{ id: "x", scale: "3", time: Date.UTC(2023, 3, 10) }]
  assert.equal(M.quakesToAlert(old, {}, "3", Date.UTC(2026, 11, 8)).length, 0)
  assert.equal(M.quakesToAlert(old, {}, "3", null).length, 1)
  for (const url of [M.P2P_SANDBOX_EEW_URL, M.P2P_SANDBOX_HISTORY_URL])
    assert.ok(url.startsWith("https://api-v2-sandbox.p2pquake.net/"))
})

test("eewFeedState: a dead feed never looks quiet", () => {
  const T = 1_000_000
  assert.equal(M.eewFeedState(false, T, T, T), "off")
  assert.equal(M.eewFeedState(true, 0, T, T + 5000), "starting")
  assert.equal(M.eewFeedState(true, 0, T, T + 21000), "stale", "never answered")
  assert.equal(M.eewFeedState(true, T + 2000, T, T + 10000), "ok")
  assert.equal(M.eewFeedState(true, T + 2000, T, T + 2000 + M.EEW_STALE_MS + 1), "stale")
})

test("eewResponseValid: only well-formed answers count as the feed being up", () => {
  // Real answers, with and without a current EEW.
  assert.equal(M.eewResponseValid(p2pEew, false), true)
  assert.equal(M.eewResponseValid(wolfxEew, true), true)
  assert.equal(M.eewResponseValid([], false), true, "no EEW in the history")
  assert.equal(M.eewResponseValid({ ...wolfxEew, isTraining: true }, true), true, "a drill is still a good answer")
  assert.equal(M.eewResponseValid([{ ...p2pEew[0], test: true }], false), true)

  // Parseable but malformed: P2P地震情報.
  for (const bad of [null, {}, { error: "rate limited" }, "ok", 0, [null], [{}], [{ code: 551, issue: p2pEew[0].issue }],
                     [{ code: 556 }], [{ code: 556, issue: { eventId: "x", time: p2pEew[0].issue.time } }],
                     [{ code: 556, issue: { eventId: p2pEew[0].issue.eventId, time: "soon" } }], [p2pEew[0], { error: 1 }]])
    assert.equal(M.eewResponseValid(bad, false), false, JSON.stringify(bad))
  // Parseable but malformed: Wolfx.
  for (const bad of [null, [], [wolfxEew], {}, { error: "not found" }, { type: "heartbeat" }, "ok",
                     { ...wolfxEew, EventID: "x" }, { ...wolfxEew, AnnouncedTime: "" }, { ...wolfxEew, EventID: undefined }])
    assert.equal(M.eewResponseValid(bad, true), false, JSON.stringify(bad))
  // Each feed's answer is not the other's.
  assert.equal(M.eewResponseValid(p2pEew, true), false)
  assert.equal(M.eewResponseValid(wolfxEew, false), false)
})
