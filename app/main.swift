// Anne Pro Lights: the light page as a Mac app.
//  - a keyboard icon in the menu bar; a click opens the page as a pop-up under it (the keyboard and every setting),
//  - a right click (or Control + click) gives a small menu: open the window, start at login, quit,
//  - opening the app itself (Finder, Spotlight, Launchpad) opens the page in a window of its own.
// The page is served by the light server (studio/serve.mjs, a login item of its own) at http://localhost:4321.
// This app only shows it: ?in=menubar in the pop-up, ?in=window in the window.
// Build and install: app/build.sh
import Cocoa
import WebKit

let server = "http://localhost:4321/"
let room = NSColor(srgbRed: 9 / 255, green: 9 / 255, blue: 10 / 255, alpha: 1) // the page's own background

// One web view showing the page. While the light server cannot be reached it says so and keeps trying.
final class Page: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    let view: WKWebView
    let mode: String
    var onMessage: ((String) -> Void)?
    private(set) var loaded = false
    private var shown = false

    init(mode: String) {
        self.mode = mode
        view = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        super.init()
        view.configuration.userContentController.add(self, name: "app")
        view.setValue(false, forKey: "drawsBackground") // see-through: the pop-up's frosted backdrop shows behind the page
        view.navigationDelegate = self
        load()
    }
    func load() { view.load(URLRequest(url: URL(string: server + "?in=" + mode)!, cachePolicy: .reloadIgnoringLocalCacheData)) }
    // The page draws and asks for nothing while it cannot be seen.
    func setShown(_ on: Bool) {
        shown = on
        if loaded { view.evaluateJavaScript("window.kbShown && window.kbShown(\(on))", completionHandler: nil) }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView.url?.absoluteString.hasPrefix(server) == true else { return }
        loaded = true
        setShown(shown)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { offline() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { offline() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loaded = false; load() }
    private func offline() {
        loaded = false
        let html = """
        <body style="margin:0;height:100vh;display:grid;place-items:center;font:13px -apple-system;color:rgba(237,237,239,.56);text-align:center">
        <div><b style="color:#ededef">The light server is not running</b><br>It starts by itself when you log in. Trying again every few seconds.</div></body>
        """
        view.loadHTMLString(html, baseURL: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in if self?.loaded == false { self?.load() } }
    }
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        if let text = message.body as? String { onMessage?(text) }
    }
    func snapshot(to path: String, done: @escaping (Bool) -> Void) {
        view.takeSnapshot(with: nil) { image, _ in
            guard let tiff = image?.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return done(false) }
            done((try? png.write(to: URL(fileURLWithPath: path))) != nil)
        }
    }
}

final class App: NSObject, NSApplicationDelegate, NSPopoverDelegate, NSWindowDelegate {
    private var item: NSStatusItem!
    private let popover = NSPopover()
    private var popPage: Page!
    private var window: NSWindow?
    private var winPage: Page?
    // Start at login is a LaunchAgent file: there, it starts with the Mac; not there, it does not.
    private let agent = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/LaunchAgents/local.annepro2.menubar.plist")

    func applicationDidFinishLaunching(_ note: Notification) {
        let mine = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "")
        if mine.count > 1 && !CommandLine.arguments.contains("--selftest") { // already in the menu bar: bring that one up instead of adding a second icon
            mine.first { $0 != .current }?.activate()
            exit(0)
        }
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        let button = item.button!
        button.image = NSImage(systemSymbolName: "keyboard", accessibilityDescription: "Anne Pro 2 lights")
        button.image?.isTemplate = true
        button.toolTip = "Anne Pro 2 lights"
        button.target = self
        button.action = #selector(clicked(_:))
        button.sendAction(on: [.leftMouseUp, .rightMouseUp])

        popPage = Page(mode: "menubar")
        popPage.onMessage = { [weak self] text in if text == "window" { self?.openWindow() } }
        let holder = NSViewController()
        holder.view = popPage.view
        popover.contentViewController = holder
        popover.contentSize = NSSize(width: 420, height: 640)
        popover.behavior = .transient // a click anywhere else closes it, like the other menu bar pop-ups
        popover.appearance = NSAppearance(named: .darkAqua) // always dark: the lights need a dark room
        popover.delegate = self

        let args = CommandLine.arguments
        if let at = args.firstIndex(of: "--selftest"), at + 1 < args.count { selftest(into: args[at + 1]) }
        else if !args.contains("--background") { openWindow() } // opened by hand: show the window
    }
    // Opened again while it is running (Finder, Spotlight, Launchpad, the Dock).
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { openWindow(); return true }

    @objc private func clicked(_ sender: NSStatusBarButton) {
        let event = NSApp.currentEvent
        if event?.type == .rightMouseUp || event?.modifierFlags.contains(.control) == true { showMenu() } else { togglePopover() }
    }
    private func togglePopover() {
        if popover.isShown { popover.performClose(nil); return }
        guard let button = item.button else { return }
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        NSApp.activate(ignoringOtherApps: true)
        popPage.view.window?.makeKey()
    }
    func popoverDidShow(_ note: Notification) { popPage.setShown(true) }
    func popoverDidClose(_ note: Notification) { popPage.setShown(false) }

    private func showMenu() {
        let menu = NSMenu()
        menu.addItem(withTitle: "Open Window", action: #selector(openWindow), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "").target = self
        let login = menu.addItem(withTitle: "Start at Login", action: #selector(toggleLogin), keyEquivalent: "")
        login.target = self
        login.state = FileManager.default.fileExists(atPath: agent.path) ? .on : .off
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Anne Pro Lights", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.menu = menu
        item.button?.performClick(nil) // shows the menu under the icon
        item.menu = nil                // and the next plain click opens the pop-up again
    }
    @objc func reload() { popPage.load(); winPage?.load() }
    @objc private func toggleLogin() {
        if FileManager.default.fileExists(atPath: agent.path) { try? FileManager.default.removeItem(at: agent); return }
        let plist: [String: Any] = [
            "Label": "local.annepro2.menubar",
            "ProgramArguments": [Bundle.main.executablePath ?? "", "--background"],
            "RunAtLoad": true,
            "ProcessType": "Interactive",
        ]
        try? FileManager.default.createDirectory(at: agent.deletingLastPathComponent(), withIntermediateDirectories: true)
        (plist as NSDictionary).write(to: agent, atomically: true)
    }

    @objc func openWindow() {
        popover.performClose(nil)
        if window == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
            w.title = "Anne Pro 2 lights"
            w.titleVisibility = .hidden
            w.titlebarAppearsTransparent = true // the page runs up to the top edge, under the three window buttons
            w.toolbar = NSToolbar()             // an empty toolbar: a slightly taller top strip, so the three buttons
            w.toolbarStyle = .unifiedCompact    // sit level with the page's own status capsule
            w.titlebarSeparatorStyle = .none
            w.appearance = NSAppearance(named: .darkAqua)
            w.backgroundColor = room
            w.isReleasedWhenClosed = false
            w.minSize = NSSize(width: 440, height: 560)
            w.delegate = self
            w.center()
            w.setFrameAutosaveName("lights") // comes back where you left it
            winPage = Page(mode: "window")
            w.contentView = winPage!.view
            window = w
        }
        NSApp.setActivationPolicy(.regular) // in the Dock and Cmd + Tab while the window is open
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        winPage?.setShown(true)
    }
    func windowWillClose(_ note: Notification) {
        winPage?.setShown(false)
        NSApp.setActivationPolicy(.accessory) // back to the menu bar only
    }

    // A check run by app/build.sh --check: open the pop-up and the window as a person would, save a picture of each
    // page and a few facts as selftest.json into the folder given, then quit.
    private func selftest(into dir: String) {
        var facts: [String: Any] = [:]
        let after = { (s: Double, work: @escaping () -> Void) in DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: work) }
        after(1.5) { self.togglePopover() }
        after(5.0) {
            facts["popoverShown"] = self.popover.isShown
            facts["popoverPageLoaded"] = self.popPage.loaded
            if let f = self.item.button?.window?.frame { facts["menuBarIcon"] = "x \(Int(f.minX)), width \(Int(f.width)), height \(Int(f.height))" }
            if let f = self.popPage.view.window?.frame { facts["popoverFrame"] = "x \(Int(f.minX)), y \(Int(f.minY)), \(Int(f.width)) by \(Int(f.height))" }
            self.popPage.view.evaluateJavaScript("document.documentElement.style.background = '#252528'") { _, _ in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                    self.popPage.snapshot(to: dir + "/popover.png") { ok in
                        facts["popoverPicture"] = ok
                        self.popPage.view.evaluateJavaScript("document.documentElement.style.background = ''", completionHandler: nil)
                    }
                }
            }
            // the "add your own color" button opens the system color picker: the pop-up has to stay open behind it
            self.popPage.view.evaluateJavaScript("document.querySelector('.add input')?.click(); !!document.querySelector('.add input')") { r, _ in facts["colorButtonFound"] = r as? Bool ?? false }
        }
        after(7.0) {
            facts["popoverStaysOpenWithColorPicker"] = self.popover.isShown
            NSColorPanel.shared.close()
            self.popPage.view.evaluateJavaScript("document.getElementById('openwin').click()", completionHandler: nil) // the pop-up's own corner button
        }
        after(8.0) {
            facts["windowOpenedByPopupButton"] = self.window?.isVisible ?? false
            if self.window == nil { self.openWindow() }
        }
        after(11.0) {
            facts["windowShown"] = self.window?.isVisible ?? false
            facts["windowPageLoaded"] = self.winPage?.loaded ?? false
            facts["popoverClosedByWindow"] = !self.popover.isShown
            self.winPage?.snapshot(to: dir + "/window.png") { ok in
                facts["windowPicture"] = ok
                if let data = try? JSONSerialization.data(withJSONObject: facts, options: [.prettyPrinted, .sortedKeys]) { try? data.write(to: URL(fileURLWithPath: dir + "/selftest.json")) }
                exit(0)
            }
        }
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.accessory) // no Dock icon: it lives in the menu bar

// The menu at the top of the screen while the window is open: Cmd + R, Cmd + W, Cmd + Q.
let menu = NSMenu(), appItem = NSMenuItem(), appMenu = NSMenu()
appMenu.addItem(NSMenuItem(title: "Reload", action: #selector(App.reload), keyEquivalent: "r"))
appMenu.addItem(NSMenuItem(title: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"))
appMenu.addItem(.separator())
appMenu.addItem(NSMenuItem(title: "Quit Anne Pro Lights", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
appItem.submenu = appMenu
menu.addItem(appItem)
app.mainMenu = menu
app.run()
