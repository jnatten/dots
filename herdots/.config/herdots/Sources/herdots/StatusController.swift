import AppKit

final class StatusController: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let feed = Feed()
    private let menu = NSMenu()
    private var statusItem: NSStatusItem?
    private var herd = Herd([:])
    private var connected = false
    private var menuIsOpen = false
    private var known: [String: Status]?
    private var listed: String?
    private let debug = ProcessInfo.processInfo.environment["HERDOTS_DEBUG"] != nil
    private let log = NSHomeDirectory() + "/Library/Logs/herdots.log"

    func applicationDidFinishLaunching(_: Notification) {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.autosaveName = "herdots"
        item.button?.imagePosition = .imageOnly
        menu.delegate = self
        menu.autoenablesItems = false
        item.menu = menu
        statusItem = item

        let workspace = NSWorkspace.shared.notificationCenter
        workspace.addObserver(self, selector: #selector(activated(_:)),
                              name: NSWorkspace.didActivateApplicationNotification, object: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(redraw),
            name: NSApplication.didChangeScreenParametersNotification, object: nil)
        if Herdr.inFront {
            Herdr.lastInFront = NSWorkspace.shared.frontmostApplication?.processIdentifier
        }

        feed.onUpdate = { [weak self] terminals, connected in
            self?.apply(terminals, connected: connected)
        }
        feed.start()
        redraw()
    }

    func applicationWillTerminate(_: Notification) {
        feed.stop()
    }

    @objc private func activated(_ notification: Notification) {
        let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
        if app?.bundleIdentifier == Herdr.bundle {
            Herdr.lastInFront = app?.processIdentifier
        }
    }

    // Working agents relabel their terminals several times a second, so the
    // bar and an open menu are redrawn only when what they show has changed:
    // rebuilding an open menu loses the row under the pointer
    private func apply(_ terminals: [String: [String: Any]], connected: Bool) {
        let was = (tally: herd.tally, connected: self.connected)
        self.connected = connected
        if connected {
            herd = Herd(terminals)
            announce()
        }
        if was.tally != herd.tally || was.connected != connected { redraw() }
        if menuIsOpen, shown != listed { rebuild() }
    }

    // A toast for each agent that has just come to need you or finished,
    // while Herdr is not in front to show it. Not for the first snapshot, or
    // starting up would raise one for every agent at once; and a sub-agent's
    // done is its parent's news, so only its blocked is
    private func announce() {
        let everyone = herd.everyone
        let now = Dictionary(everyone.map { ($0.address, $0.status) }, uniquingKeysWith: { a, _ in a })
        defer { known = now }
        guard let before = known else { return }
        let top = Set(herd.agents.map(\.address))
        let inFront = Herdr.inFront
        for agent in everyone where before[agent.address] != agent.status {
            let news = agent.status == .blocked || (agent.status == .done && top.contains(agent.address))
            guard news else { continue }
            if debug {
                note("\(inFront ? "no toast, Herdr in front" : "toast"): \(agent.name) "
                    + "\(before[agent.address]?.rawValue ?? "new") -> \(agent.status.rawValue)")
            }
            if !inFront { Toast.show(agent) { address in Herdr.focus(address) } }
        }
    }

    private var shown: String { "\(connected)" + herd.fingerprint }

    @objc private func redraw() {
        guard let item = statusItem else { return }
        item.button?.image = Bar.image(herd, connected: connected)
        item.button?.toolTip = Bar.summary(herd, connected: connected)
        if debug {
            let frame = item.button?.window?.frame ?? .zero
            let screen = NSScreen.main
            note("\(herd.agents.count) agents, connected=\(connected), frame=\(frame)\n"
                + "  screen=\(screen?.frame ?? .zero)\n"
                + "  free left of notch=\(screen?.auxiliaryTopLeftArea ?? .zero)\n"
                + "  free right of notch=\(screen?.auxiliaryTopRightArea ?? .zero)")
        }
    }

    func menuNeedsUpdate(_: NSMenu) {
        rebuild()
    }

    func menuWillOpen(_: NSMenu) { menuIsOpen = true }

    func menuDidClose(_: NSMenu) { menuIsOpen = false }

    // By machine, this one first; within one, by space, the space with the
    // most urgent agent first; each agent's sub-agents under it
    private func rebuild() {
        listed = shown
        menu.removeAllItems()
        menu.addItem(disabled(Bar.summary(herd, connected: connected)))

        let column = Rows.column(herd.everyone)
        let machines = Dictionary(grouping: herd.agents) { $0.machine ?? "" }
        let names = machines.keys.sorted()
        var shortcut = 0
        for machine in names {
            if names.count > 1 || !machine.isEmpty {
                menu.addItem(.separator())
                menu.addItem(.sectionHeader(title: machine.isEmpty ? "This machine" : machine))
            } else {
                menu.addItem(.separator())
            }
            for agent in bySpace(machines[machine] ?? []) {
                add(agent, depth: 0, column: column, shortcut: &shortcut)
            }
        }

        if herd.agents.isEmpty {
            menu.addItem(.separator())
            menu.addItem(disabled(connected ? "Agents Herdr starts show up here" : "See the log for why"))
        }

        menu.addItem(.separator())
        menu.addItem(action("Open Herdr", #selector(openHerdr), key: "o"))
        menu.addItem(action("Reconnect", #selector(reconnect), key: "r"))
        menu.addItem(action("Open Log", #selector(openLog), key: "l"))
        menu.addItem(NSMenuItem(title: "Quit herdots",
                                action: #selector(NSApplication.terminate(_:)),
                                keyEquivalent: "q"))
    }

    private func bySpace(_ agents: [Agent]) -> [Agent] {
        var order: [String] = []
        var spaces: [String: [Agent]] = [:]
        for agent in agents {
            let space = agent.space ?? ""
            if spaces[space] == nil { order.append(space) }
            spaces[space, default: []].append(agent)
        }
        return order.flatMap { spaces[$0] ?? [] }
    }

    // A row, and behind it the same row held with ⌥, which peeks
    private func add(_ agent: Agent, depth: Int, column: CGFloat, shortcut: inout Int) {
        let key = depth == 0 && shortcut < 9 ? String(shortcut + 1) : ""
        if depth == 0 { shortcut += 1 }

        let row = NSMenuItem(title: agent.name, action: #selector(pick(_:)), keyEquivalent: key)
        row.keyEquivalentModifierMask = []
        row.attributedTitle = Rows.title(agent, column: column)
        row.indentationLevel = depth
        row.target = self
        row.representedObject = agent.address
        row.toolTip = agent.message
        menu.addItem(row)

        let peek = NSMenuItem(title: agent.name, action: #selector(peek(_:)), keyEquivalent: key)
        peek.keyEquivalentModifierMask = [.option]
        peek.attributedTitle = Rows.title(agent, column: column, peek: true)
        peek.indentationLevel = depth
        peek.isAlternate = true
        peek.target = self
        peek.representedObject = agent.address
        menu.addItem(peek)

        guard depth < 3 else { return }
        for child in herd.children[agent.address] ?? [] {
            add(child, depth: depth + 1, column: column, shortcut: &shortcut)
        }
    }

    private func disabled(_ title: String) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.isEnabled = false
        return item
    }

    private func action(_ title: String, _ selector: Selector, key: String) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: selector, keyEquivalent: key)
        item.target = self
        return item
    }

    @objc private func pick(_ sender: NSMenuItem) {
        guard let address = sender.representedObject as? String else { return }
        Herdr.focus(address)
    }

    @objc private func peek(_ sender: NSMenuItem) {
        guard let address = sender.representedObject as? String else { return }
        Herdr.peek(address)
    }

    @objc private func openHerdr() { Herdr.open() }

    @objc private func reconnect() { feed.restart() }

    @objc private func openLog() {
        NSWorkspace.shared.open(URL(fileURLWithPath: log))
    }
}
