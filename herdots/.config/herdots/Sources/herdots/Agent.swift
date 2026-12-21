import AppKit

// Herdr's statuses, most urgent first: a space's status is its most urgent agent's
enum Status: String, CaseIterable {
    case blocked, done, working, idle

    var rank: Int {
        switch self {
        case .blocked: return 4
        case .done: return 3
        case .working: return 2
        case .idle: return 1
        }
    }

    var colour: NSColor {
        switch self {
        case .blocked: return Palette.blocked
        case .done: return Palette.done
        case .working: return Palette.working
        case .idle: return Palette.idle
        }
    }

    var word: String {
        switch self {
        case .blocked: return "needs you"
        case .done: return "done"
        case .working: return "working"
        case .idle: return "idle"
        }
    }
}

// A live terminal whose program reports a status, read from what herdr-core
// says about it
struct Agent {
    let address: String
    let machine: String?
    let status: Status
    let kind: String?
    let message: String?
    let since: TimeInterval
    let name: String
    let space: String?
    let tab: String?
    let parent: String?
    let context: Int?

    var local: Bool { machine == nil }

    init?(_ terminal: [String: Any]) {
        guard let address = terminal["address"] as? String,
              terminal["state"] as? String == "live",
              let report = terminal["status"] as? [String: Any],
              let raw = report["state"] as? String
        else { return nil }
        let labels = terminal["labels"] as? [String: String] ?? [:]
        let turn = terminal["turn"] as? Int ?? 0
        let seen = Int(labels["herdr.seen"] ?? "") ?? 0

        switch raw {
        case "blocked", "error": status = .blocked
        case "working": status = .working
        // herdr-core keeps saying done; Herdr calls it idle once a screen has
        // shown that turn, which it records as herdr.seen
        case "done": status = turn > seen ? .done : .idle
        default: status = .idle
        }

        self.address = address
        let slash = address.firstIndex(of: "/")
        machine = slash.map { String(address[..<$0]) }
        kind = report["kind"] as? String
        message = (report["msg"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        since = (terminal["status_ms"] as? Double ?? 0) / 1000
        parent = terminal["parent"] as? String
        context = labels["claude.context"].flatMap { Int($0) }

        // "space / tab", the tab only when it has a name of its own
        let place = (labels["where"] ?? "").components(separatedBy: " / ")
        space = place.first.flatMap { $0.isEmpty ? nil : $0 }
        let tabName = place.count > 1 ? place[1...].joined(separator: " / ") : ""
        tab = tabName.isEmpty || tabName.allSatisfy(\.isNumber) ? nil : tabName

        name = Agent.name(labels: labels,
                          title: terminal["title"] as? String,
                          app: report["app"] as? String,
                          cwd: terminal["cwd"] as? String)
    }

    // jj-agents' order: the description someone gave it, else the terminal's
    // title when that says more than a path or user@host
    private static func name(labels: [String: String], title: String?, app: String?, cwd: String?) -> String {
        if let described = labels["jj.description"]?.trimmingCharacters(in: .whitespaces),
           !described.isEmpty {
            return described
        }
        let raw = title ?? ""
        let bare = String(raw.drop { !$0.isLetter && !$0.isNumber && $0 != "~" && $0 != "/" })
        let clean = String(raw.drop { !$0.isLetter && !$0.isNumber })
            .trimmingCharacters(in: .whitespaces)
        if !clean.isEmpty, !bare.hasPrefix("/"), !bare.hasPrefix("~"), !clean.contains("@") {
            return clean
        }
        if let cwd, !cwd.isEmpty {
            return (app ?? "agent") + " in " + (cwd as NSString).lastPathComponent
        }
        return app ?? "agent"
    }

    // Most urgent first. Those waiting on you longest first; the rest newest
    // first, since an agent idle for days is the least likely one wanted
    static func order(_ a: Agent, _ b: Agent) -> Bool {
        if a.status.rank != b.status.rank { return a.status.rank > b.status.rank }
        let waiting = a.status == .blocked || a.status == .done
        return waiting ? a.since < b.since : a.since > b.since
    }
}

// The agents the bar counts, each with the sub-agents it started. One whose
// starter is not an agent (a plain shell ran it) stands on its own
struct Herd {
    let agents: [Agent]
    let children: [String: [Agent]]

    init(_ terminals: [String: [String: Any]]) {
        let all = terminals.values.compactMap(Agent.init)
        let addresses = Set(all.map(\.address))
        var top: [Agent] = []
        var children: [String: [Agent]] = [:]
        for agent in all {
            if let parent = agent.parent, addresses.contains(parent) {
                children[parent, default: []].append(agent)
            } else {
                top.append(agent)
            }
        }
        agents = top.sorted(by: Agent.order)
        self.children = children.mapValues { $0.sorted(by: Agent.order) }
    }

    func count(_ status: Status) -> Int {
        agents.filter { $0.status == status }.count
    }

    var everyone: [Agent] {
        agents + children.values.flatMap { $0 }
    }

    // What the bar shows
    var tally: [Int] {
        Status.allCases.map(count)
    }

    // What the menu shows, but for the ages, which move on their own
    var fingerprint: String {
        everyone.map { agent in
            [agent.address, agent.status.rawValue, agent.name, agent.message ?? "", agent.kind ?? "",
             agent.space ?? "", agent.tab ?? "", agent.parent ?? "", agent.context.map(String.init) ?? ""]
                .joined(separator: "\u{1f}")
        }.sorted().joined(separator: "\u{1e}")
    }
}
