import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// Japan Earthquake Alerts: Earthquake Early Warnings (緊急地震速報) in the
// bar, and the latest quakes in a popup.
//
// Network use, all read-only HTTPS GETs, each through its own curl process
// with a fixed argv and a byte budget curl enforces while receiving:
//   - every 2 s while `eewPolling` is on (default): the newest EEW, from
//     P2P地震情報 (warnings, 警報, only; ~1 KB), or from Wolfx when
//     `eewForecast` is on (forecasts, 予報, as well; ~1 KB)
//   - every 1 min while `quakePolling` is on (default), and when the popup
//     opens: P2P地震情報 quake reports (~17 KB)
// NIED's Kyoshin Monitor (強震モニタ) is never fetched: the popup only opens
// NIED's own page as a browser web app, in a small pinned floating window.
//
// When an EEW arrives, or a new quake report reaches `quakeAlertScale`, the
// widget plays an alert sound and opens the popup. An auto-opened popup does
// not take the keyboard, and closes itself a while after the warning ends.
BarWidget {
  id: root
  moduleName: "io.github.shignax.japan-eq"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  // shell.json settings, on this widget's entry:
  //   { "eewPolling": true, "eewForecast": false, "quakePolling": true,
  //     "notifications": true, "sound": true, "soundFile": "/path/to/sound.oga",
  //     "soundVolume": 0.5, "autoOpen": true, "kmoniOnAlert": false,
  //     "eewForecastScale": "3", "quakeAlertScale": "3" }
  readonly property bool eewPolling: setting("eewPolling", true) !== false
  // Forecasts (予報) too, from Wolfx, instead of P2P地震情報's warnings only.
  readonly property bool eewForecast: setting("eewForecast", false) === true
  // Lowest forecast maximum intensity of a forecast that alerts ("" never);
  // smaller forecasts only show in the bar and popup. Warnings always alert.
  readonly property string eewForecastScale: String(setting("eewForecastScale", "3"))
  readonly property bool quakePolling: setting("quakePolling", true) !== false
  readonly property bool notificationsEnabled: setting("notifications", true) !== false
  readonly property bool soundEnabled: setting("sound", true) !== false
  // 0.0-1.0, relative to the system volume. Anything unusable falls back to 0.5.
  readonly property real soundVolume: Model.clampVolume(setting("soundVolume", 0.5), 0.5)
  readonly property bool autoOpenEnabled: setting("autoOpen", true) !== false
  // Also open the Kyoshin Monitor window on an EEW. Off by default: every
  // user opening NIED's page at once is load on it when it matters most.
  readonly property bool kmoniOnAlert: setting("kmoniOnAlert", false) === true
  // Development only: replay P2P地震情報's sandbox (real 2023 bulletins, one
  // about every 30 s) to exercise the alerts without waiting for a quake.
  // Everything it shows is labeled as the sandbox.
  readonly property bool sandbox: setting("sandbox", false) === true
  // Wolfx has no sandbox, so the sandbox always uses P2P地震情報.
  readonly property bool useWolfx: eewForecast && !sandbox
  // Minimum max-intensity of a quake report (no EEW) that still alerts; "" turns that off.
  readonly property string quakeAlertScale: String(setting("quakeAlertScale", "3"))
  readonly property string soundFile: {
    var custom = String(setting("soundFile", ""))
    if (custom !== "") return custom
    return decodeURIComponent(String(Qt.resolvedUrl("sounds/alert.oga")).replace(/^file:\/\//, ""))
  }

  // Current EEW report, or null; kept only while Model.eewIsCurrent.
  property var eew: null
  property real now: Date.now()
  property var quakes: []
  property bool quakesLoaded: false
  property bool quakesFailed: false
  property bool popupOpen: false
  // Opened by an alert rather than a click: passive, and closes on its own.
  property bool autoOpened: false
  // When an EEW last sounded: its quake's report (a minute or more later)
  // then notifies without sounding again.
  property real lastEewAlertAt: 0
  // The last EEW report that alerted, for Model.eewShouldAlert.
  property var eewAlerted: null
  // Quakes already known (origin time -> highest intensity rank seen, see
  // Model.quakesToAlert), so a quake alerts once unless a later report raises
  // its intensity. Primed on first load so starting the shell doesn't replay
  // the last hour.
  property var seenQuakes: ({})
  property bool quakesPrimed: false
  // Sandbox only: { key, at } of the report it is showing (Model.sandboxTrack).
  property var sandboxLast: null
  // EEW feed health (Model.eewFeedState): when a poll last returned usable
  // data, and when polling (re)started. A failed poll changes neither, so an
  // outage shows as "stale" instead of looking like a quiet day.
  property real eewOkAt: 0
  property real eewStartedAt: Date.now()
  readonly property string eewFeed: Model.eewFeedState(eewPolling, eewOkAt, eewStartedAt, now)
  function restartEewFeed() {
    eewOkAt = 0
    eewStartedAt = Date.now()
    now = eewStartedAt
  }
  onEewPollingChanged: restartEewFeed()
  onUseWolfxChanged: restartEewFeed()
  // Switching to or from the sandbox starts over, so neither side's reports
  // count as new on the other.
  onSandboxChanged: {
    eew = null
    eewAlerted = null
    sandboxLast = null
    restartEewFeed()
    seenQuakes = ({})
    quakesPrimed = false
    quakes = []
    quakesLoaded = false
    refreshQuakes()
  }
  // A popup asked for while the shell is still starting (an EEW in progress
  // at login) never maps; hold it until the bar has settled.
  property bool settled: false
  Timer { interval: 3000; running: true; onTriggered: root.settled = true }

  readonly property bool eewActive: eew !== null && !eew.cancelled && Model.eewIsCurrent(eew, now)
  readonly property bool eewStrong: eewActive && (eew.warning || Model.intensityRank(eew.intensity) >= 5)

  // Shape the shell's summon/hide/toggle routing looks for on a bar widget,
  // so `omarchy-shell shell toggle io.github.shignax.japan-eq` works from a keybinding.
  readonly property bool opened: popupOpen
  function open() { popupOpen = true }
  function close() { popupOpen = false }

  // Sound and popup, for the first instance only.
  function alert() {
    if (soundEnabled && soundFile !== "")
      Quickshell.execDetached(["pw-play", "--volume", soundVolume.toFixed(2), "--", soundFile])
    if (autoOpenEnabled && !popupOpen) {
      autoOpened = true
      popupOpen = true
    }
  }

  // Only one bar instance per widget speaks up, so two monitors don't mean
  // two notifications.
  function isPrimary() {
    if (!bar || typeof bar.moduleWidgets !== "function") return true
    var items = bar.moduleWidgets(moduleName)
    return items.length === 0 || items[0] === root
  }

  // ---- Kyoshin Monitor window ------------------------------------------

  // Opens NIED's page as a web app (or brings back the one already open) and
  // turns it into a small floating window, pinned to every workspace, in the
  // corner at the end of the bar.
  //
  // `fromAlert`: opened by an EEW rather than the button. Then the popup stays
  // open, an open window is left where the user put it, and keyboard focus
  // goes back to whatever had it once the browser has mapped the window.
  property string kmoniOpenedFor: ""
  property string kmoniReturnFocus: ""

  function openKyoshinMonitor(fromAlert) {
    if (!fromAlert) popupOpen = false
    listClients(function(clients) {
      var open = Model.kmoniWindows(clients)
      if (open.length > 0) {
        if (!fromAlert) root.placeKmoniWindow(open[0], true)
        return
      }
      root.kmoniReturnFocus = fromAlert ? Model.focusedWindow(clients) : ""
      Quickshell.execDetached(["omarchy-launch-webapp", Model.KMONI_PAGE_URL])
      root.kmoniWaitStarted = Date.now()
      kmoniWait.start()
    })
  }

  function listClients(done) {
    var fetcher = fetchers["clients"]
    if (!fetcher || fetcher.running) return
    fetcher.command = ["hyprctl", "clients", "-j"]
    fetcher.done = function(text) { done(Model.parseJson(text, 4 * 1024 * 1024)) }
    fetcher.running = true
  }

  function placeKmoniWindow(address, focus) {
    var win = root.QsWindow.window
    var screen = win ? win.screen : null
    if (!screen) return
    var size = Model.KMONI_WINDOW
    // The popup is in the bar window's coordinates, which start at the screen's corner.
    var avoid = popupOpen && settled
      ? { left: screen.x + popup.anchor.rect.x, right: screen.x + popup.anchor.rect.x + popup.implicitWidth } : null
    var pos = Model.kmoniWindowPosition({ x: screen.x, y: screen.y, width: screen.width, height: screen.height },
                                        bar ? bar.position : "top", barSize, size, avoid)
    var steps = Model.kmoniWindowDispatches(address, pos, size)
    for (var i = 0; i < steps.length; i++) Hyprland.dispatch(steps[i])
    if (steps.length === 0) return
    var target = focus || kmoniReturnFocus === "" ? address : kmoniReturnFocus
    Hyprland.dispatch('hl.dsp.focus({ window = "address:' + target + '" })')
    kmoniReturnFocus = ""
  }

  // Waits for the browser to map the new window, for up to 10 s.
  property real kmoniWaitStarted: 0
  Timer {
    id: kmoniWait
    interval: 250
    repeat: true
    onTriggered: {
      if (Date.now() - root.kmoniWaitStarted > 10000) { stop(); return }
      root.listClients(function(clients) {
        var open = Model.kmoniWindows(clients)
        if (open.length === 0 || !kmoniWait.running) return
        kmoniWait.stop()
        root.placeKmoniWindow(open[open.length - 1], root.kmoniReturnFocus === "")
      })
    }
  }

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  // ---- networking -------------------------------------------------------

  component Fetcher: Process {
    id: fetcher
    required property string slot
    property var done: null
    stdout: StdioCollector { id: out; waitForEnd: true }
    onExited: function(exitCode) {
      var callback = fetcher.done
      fetcher.done = null
      if (exitCode === 63) console.warn("japan-eq: " + slot + " aborted, over its size limit")
      if (callback) callback(exitCode === 0 ? String(out.text || "") : "")
    }
  }

  property var fetchers: ({})

  Instantiator {
    model: ["eew", "quakes", "clients"]
    delegate: Fetcher {
      required property string modelData
      slot: modelData
    }
    onObjectAdded: function(index, object) { root.fetchers[object.slot] = object }
  }

  // GETs `url` as JSON into `done(value)`, null on any failure. Skipped while
  // that slot's previous request still runs; curl's --max-time ends it.
  function fetchJson(slot, url, maxBytes, maxTime, done) {
    var fetcher = fetchers[slot]
    if (!fetcher || fetcher.running) return
    fetcher.command = Model.curlArgs(url, maxBytes, maxTime)
    fetcher.done = function(text) { done(text ? Model.parseJson(text, maxBytes) : null) }
    fetcher.running = true
  }

  function pollEew() {
    var forecast = useWolfx
    var inSandbox = sandbox
    var url = inSandbox ? Model.P2P_SANDBOX_EEW_URL : forecast ? Model.WOLFX_EEW_URL : Model.P2P_EEW_URL
    fetchJson("eew", url, Model.LIMITS.eew, 5, function(obj) {
      root.now = Date.now()
      // A stale answer from before a switch, or a failure: the feed state
      // turns "stale" if failures go on.
      if (inSandbox !== root.sandbox || forecast !== root.useWolfx) return
      // Parseable but not the feed's schema (an error object, say) is a
      // failure too: only a well-formed answer counts as the feed being up.
      if (!Model.eewResponseValid(obj, forecast)) return
      var next = forecast ? Model.parseWolfxEew(obj) : Model.parseP2pEew(obj)
      root.eewOkAt = root.now
      if (inSandbox && next) {
        root.sandboxLast = Model.sandboxTrack(root.sandboxLast, next, root.now)
        next.issuedAt = root.sandboxLast.at
      }
      // Both sources keep answering with the last EEW long after it is over.
      if (next && !Model.eewIsCurrent(next, root.now)) next = null
      if (next && Model.eewShouldAlert(root.eewAlerted, next, root.eewForecastScale) && root.isPrimary()) {
        root.eewAlerted = next
        if (root.notificationsEnabled) root.notify(next)
        if (!next.cancelled) {
          root.lastEewAlertAt = root.now
          root.alert()
          // Once per event, so a user who closed it isn't pestered by each update.
          if (root.kmoniOnAlert && root.kmoniOpenedFor !== next.id) {
            root.kmoniOpenedFor = next.id
            root.openKyoshinMonitor(true)
          }
        }
      }
      root.eew = next
    })
  }

  function refreshQuakes() {
    var inSandbox = sandbox
    fetchJson("quakes", inSandbox ? Model.P2P_SANDBOX_HISTORY_URL : Model.P2P_HISTORY_URL,
              Model.LIMITS.quakes, 15, function(obj) {
      if (inSandbox !== root.sandbox) return  // a stale answer from before a switch
      if (obj === null) { root.quakesFailed = true; return }
      var list = Model.parseQuakes(obj, 6)
      // The sandbox's quakes are from 2023 and out of order: any it newly
      // shows counts as recent.
      var now = inSandbox ? null : Date.now()
      var fresh = root.quakesPrimed
        ? Model.quakesToAlert(list, root.seenQuakes, root.quakeAlertScale, now) : []
      root.seenQuakes = Model.markQuakesSeen(list, root.seenQuakes)
      root.quakesPrimed = true
      root.quakes = list
      root.quakesLoaded = true
      root.quakesFailed = false
      if (fresh.length > 0 && root.isPrimary()) {
        if (root.notificationsEnabled) root.notifyQuake(fresh[0])
        // The EEW for this quake likely sounded already. Not in the sandbox,
        // whose EEWs and quakes are unrelated.
        if (inSandbox || Date.now() - root.lastEewAlertAt > 10 * 60 * 1000) root.alert()
      }
    })
  }

  // ---- text -------------------------------------------------------------

  // One line on whether EEWs are being received; never claims "no EEW" when
  // the feed is down or off.
  function feedText() {
    if (eewFeed === "stale")
      return eewOkAt > 0 ? strings.t("feed.stale").arg(Model.jstClock(eewOkAt)) : strings.t("feed.down")
    if (eewFeed === "off") return strings.t("feed.off")
    if (eewFeed === "starting") return strings.t("feed.starting")
    return strings.t("tooltip.idle")
  }

  function sandboxPrefix() { return sandbox ? strings.t("sandbox.prefix") + " " : "" }

  function eewHeadline(r) {
    if (r.cancelled) return strings.t("eew.cancelled")
    return r.warning ? strings.t("eew.warning") : strings.t("eew.forecast")
  }

  function eewSerial(r) {
    return r.final ? strings.t("eew.final") : r.serial > 0 ? strings.t("eew.serial").arg(r.serial) : ""
  }

  function eewSummary(r) {
    var parts = []
    if (r.region) parts.push(r.region + (r.assumed ? " " + strings.t("eew.assumed") : ""))
    if (r.intensity) parts.push(strings.t("intensity.max").arg(r.intensity))
    if (!isNaN(r.magnitude)) parts.push("M" + Commons.I18n.formatNumber(r.magnitude, 1))
    if (!isNaN(r.depth)) parts.push(root.depthText(r.depth))
    return parts.join("  ")
  }

  function depthText(km) {
    return km === 0 ? strings.t("depth.shallow") : strings.t("depth").arg(Commons.I18n.formatNumber(km))
  }

  function notify(r) {
    var title = (sandboxPrefix() + eewHeadline(r) + " " + eewSerial(r)).trim()
    // argv, never a shell string: region names come from the network.
    Quickshell.execDetached(["omarchy-notification-send", "--app-name", "Japan Earthquake Alerts", "-g", "󰀦",
                             "-u", (r.warning || Model.intensityRank(r.intensity) >= 5) ? "critical" : "normal",
                             title, eewSummary(r)])
  }

  function notifyQuake(q) {
    var body = [q.region || strings.t("quake.unknownRegion")]
    if (!isNaN(q.magnitude)) body.push("M" + Commons.I18n.formatNumber(q.magnitude, 1))
    if (!isNaN(q.depth)) body.push(depthText(q.depth))
    if (q.tsunami === "warning" || q.tsunami === "watch") body.push(strings.t("tsunami." + q.tsunami))
    Quickshell.execDetached(["omarchy-notification-send", "--app-name", "Japan Earthquake Alerts", "-g", "󱑽",
                             "-u", Model.intensityRank(String(q.scale).replace("以上", "")) >= 5 ? "critical" : "normal",
                             sandboxPrefix() + strings.t("quake.notify").arg(q.scale), body.join("  ")])
  }

  function quakeLine(q) {
    var parts = [Model.jstDate(q.time) + " " + Model.jstClock(q.time)]
    parts.push(q.region || strings.t("quake.unknownRegion"))
    if (q.scale) parts.push(strings.t("intensity.max").arg(q.scale))
    if (!isNaN(q.magnitude)) parts.push("M" + Commons.I18n.formatNumber(q.magnitude, 1))
    return parts.join("  ")
  }

  // ---- timers -----------------------------------------------------------

  // EEWs: always with eewPolling, otherwise while the popup is open.
  Timer {
    interval: 2000
    repeat: true
    running: root.eewPolling || root.popupOpen
    triggeredOnStart: true
    onTriggered: root.pollEew()
  }

  // Lets a shown EEW expire, and the feed state go stale, even when no poll
  // comes back.
  Timer {
    interval: 5000
    repeat: true
    running: true
    onTriggered: {
      root.now = Date.now()
      if (!Model.eewIsCurrent(root.eew, root.now)) root.eew = null
    }
  }

  Timer {
    interval: 60 * 1000
    repeat: true
    running: root.quakePolling
    triggeredOnStart: true
    onTriggered: root.refreshQuakes()
  }

  onPopupOpenChanged: {
    if (popupOpen) refreshQuakes()
    else autoOpened = false
  }

  // An alert's popup goes away 90 s after the warning is over.
  Timer {
    interval: 90 * 1000
    running: root.autoOpened && root.popupOpen && !root.eewActive
    onTriggered: root.popupOpen = false
  }

  // ---- bar --------------------------------------------------------------

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    active: root.eewActive
    // Not checking for EEWs (off, or the feed is down): dimmed, and "!" when down.
    dimmed: !root.eewActive && (root.eewFeed === "off" || root.eewFeed === "stale")
    text: root.eewActive
      ? "󰀦 " + (root.eew.intensity ? strings.t("intensity.short").arg(root.eew.intensity) : strings.t("eew.short"))
      : root.eewFeed === "stale" ? "󱑽 !" : "󱑽"
    tooltipText: root.popupOpen ? ""
      : root.eewActive ? root.sandboxPrefix() + root.eewHeadline(root.eew) + "\n" + root.eewSummary(root.eew)
      : root.feedText() + (root.quakes.length > 0 ? "\n" + strings.t("tooltip.latest").arg(root.quakeLine(root.quakes[0])) : "")
    onPressed: function(mouseButton) {
      if (mouseButton === Qt.MiddleButton) root.refreshQuakes()
      else root.popupOpen = !root.popupOpen
    }
  }

  // ---- popup ------------------------------------------------------------

  component Label: Text {
    textFormat: Text.PlainText
    color: Commons.Color.popups.text
    font.family: Style.font.family
    font.pixelSize: Style.font.body
    elide: Text.ElideRight
  }

  component ScaleBadge: Rectangle {
    property string scale: ""
    readonly property int rank: Model.intensityRank(scale.replace("以上", ""))
    readonly property bool filled: rank >= 4
    width: Style.space(40)
    height: Style.font.body + Style.space(6)
    radius: Style.space(3)
    color: rank >= 5 ? Commons.Color.urgent : rank >= 4 ? Commons.Color.warning : "transparent"
    border.width: 1
    border.color: Commons.Color.popups.border
    Label {
      anchors.centerIn: parent
      font.pixelSize: Style.font.bodySmall
      font.bold: true
      color: parent.filled ? Commons.Color.background : Commons.Color.popups.text
      text: parent.scale || "-"
    }
  }

  PopupCard {
    id: popup
    anchorItem: root
    bar: root.bar
    owner: root
    open: root.popupOpen && root.settled
    // Auto-opened: don't grab focus away from whatever the user is typing in.
    triggerMode: root.autoOpened ? "hover" : "click"
    contentWidth: popup.fittedContentWidth(Style.space(320))
    contentHeight: popup.fittedContentHeight(column.implicitHeight)

    Column {
      id: column
      width: parent.width
      spacing: Style.space(8)

      Label {
        width: parent.width
        text: root.sandbox ? strings.t("title") + "  " + strings.t("sandbox.prefix") : strings.t("title")
        font.pixelSize: Style.font.subtitle
        font.bold: true
      }

      // Whether EEWs are being received. Highlighted when the feed is down.
      Rectangle {
        visible: !root.eewActive
        width: parent.width
        height: visible ? feedLabel.implicitHeight + Style.space(8) : 0
        radius: Style.space(4)
        color: root.eewFeed === "stale" ? Commons.Color.warning : "transparent"
        border.width: root.eewFeed === "stale" ? 0 : 1
        border.color: Commons.Color.popups.border
        Label {
          id: feedLabel
          anchors.fill: parent
          anchors.margins: Style.space(4)
          wrapMode: Text.Wrap
          elide: Text.ElideNone
          font.bold: root.eewFeed === "stale"
          color: root.eewFeed === "stale" ? Commons.Color.background : Commons.Color.popups.text
          text: root.feedText()
        }
      }

      // EEW banner.
      Rectangle {
        visible: root.eewActive || (root.eew !== null && root.eew.cancelled)
        width: parent.width
        height: visible ? eewColumn.implicitHeight + Style.space(12) : 0
        radius: Style.space(4)
        color: root.eewStrong ? Commons.Color.urgent : Commons.Color.warning

        Column {
          id: eewColumn
          anchors.fill: parent
          anchors.margins: Style.space(6)
          spacing: Style.space(2)
          Label {
            width: parent.width
            color: Commons.Color.background
            font.bold: true
            text: root.eew ? (root.eewHeadline(root.eew) + "  " + root.eewSerial(root.eew)).trim() : ""
          }
          Label {
            width: parent.width
            color: Commons.Color.background
            wrapMode: Text.Wrap
            elide: Text.ElideNone
            text: root.eew ? root.eewSummary(root.eew) : ""
          }
        }
      }

      // Areas the EEW expects strong shaking in.
      Column {
        visible: root.eewActive && root.eew.areas.length > 0
        width: parent.width
        spacing: Style.space(4)

        Label {
          text: root.eew && root.eew.warning ? strings.t("areas.warning") : strings.t("areas.forecast")
          font.bold: true
        }
        Repeater {
          model: root.eewActive ? root.eew.areas.slice(0, 8) : []
          delegate: Row {
            required property var modelData
            width: column.width
            spacing: Style.space(6)
            ScaleBadge { scale: modelData.scale; anchors.verticalCenter: parent.verticalCenter }
            Label {
              width: parent.width - Style.space(46)
              anchors.verticalCenter: parent.verticalCenter
              text: modelData.name
            }
          }
        }
        Label {
          visible: root.eewActive && root.eew.areaCount > 8
          opacity: 0.6
          font.pixelSize: Style.font.caption
          text: root.eewActive ? strings.t("areas.more").arg(root.eew.areaCount - 8) : ""
        }
      }

      Label {
        text: strings.t("recent")
        font.bold: true
      }

      Label {
        visible: root.quakes.length === 0
        width: parent.width
        opacity: 0.6
        text: root.quakesFailed ? strings.t("recent.failed")
          : root.quakesLoaded ? strings.t("recent.none") : strings.t("recent.loading")
      }

      Repeater {
        model: root.quakes
        delegate: Row {
          required property var modelData
          width: column.width
          spacing: Style.space(6)

          ScaleBadge { scale: modelData.scale; anchors.verticalCenter: parent.verticalCenter }

          Column {
            width: parent.width - Style.space(46)
            Label {
              width: parent.width
              text: modelData.region || strings.t("quake.unknownRegion")
            }
            Label {
              width: parent.width
              opacity: 0.6
              font.pixelSize: Style.font.caption
              text: {
                var parts = [Model.jstDate(modelData.time) + " " + Model.jstClock(modelData.time)]
                if (!isNaN(modelData.magnitude)) parts.push("M" + Commons.I18n.formatNumber(modelData.magnitude, 1))
                if (!isNaN(modelData.depth)) parts.push(root.depthText(modelData.depth))
                if (modelData.tsunami === "warning" || modelData.tsunami === "watch") parts.push(strings.t("tsunami." + modelData.tsunami))
                return parts.join("  ")
              }
            }
          }
        }
      }

      Button {
        width: parent.width
        bordered: true
        iconText: "󰖟"
        text: strings.t("kmoni.open")
        onClicked: root.openKyoshinMonitor(false)
      }

      Label {
        width: parent.width
        opacity: 0.5
        font.pixelSize: Style.font.caption
        wrapMode: Text.Wrap
        elide: Text.ElideNone
        text: (root.sandbox ? strings.t("credit.sandbox")
          : root.useWolfx ? strings.t("credit.wolfx") : strings.t("credit"))
          + " " + strings.t("supplement")
      }
    }
  }
}
