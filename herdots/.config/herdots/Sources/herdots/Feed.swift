import Foundation

// herdr-core's terminals, kept current from `hc events`: a snapshot of every
// terminal on every machine, then one line per change, a heartbeat every 15 s,
// and a fresh snapshot after a subscriber falls behind. One long-lived child
// in place of polling, restarted when it ends or goes quiet
final class Feed {
    // Called on the main queue, at most every `settle` seconds
    var onUpdate: ((_ terminals: [String: [String: Any]], _ connected: Bool) -> Void)?

    private static let hc = NSHomeDirectory() + "/.local/bin/hc"
    private static let quiet: TimeInterval = 45
    private static let settle: TimeInterval = 0.12

    private let queue = DispatchQueue(label: "dev.natten.herdots.feed")
    private var process: Process?
    private var generation = 0
    private var buffer = Data()
    private var terminals: [String: [String: Any]] = [:]
    private var synced = false
    private var heard = Date.distantPast
    private var backoff: TimeInterval = 1
    private var pending = false
    private var watchdog: DispatchSourceTimer?
    private let debug = ProcessInfo.processInfo.environment["HERDOTS_DEBUG"] != nil

    func start() {
        queue.async { self.launch() }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 5, repeating: 5, leeway: .seconds(1))
        timer.setEventHandler { [weak self] in self?.check() }
        timer.resume()
        watchdog = timer
    }

    func restart() {
        queue.async {
            self.backoff = 1
            self.drop("restart asked for")
        }
    }

    func stop() {
        queue.sync {
            generation += 1
            process?.terminate()
            process = nil
        }
    }

    private func launch() {
        generation += 1
        let mine = generation
        buffer = Data()
        heard = Date()

        let task = Process()
        task.executableURL = URL(fileURLWithPath: Feed.hc)
        task.arguments = ["events", "--json"]
        let out = Pipe()
        let err = Pipe()
        task.standardOutput = out
        task.standardError = err
        task.standardInput = FileHandle.nullDevice

        out.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            self?.queue.async {
                guard let self, mine == self.generation, !data.isEmpty else { return }
                self.consume(data)
            }
        }
        err.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            guard !data.isEmpty else { return }
            note("hc events: " + String(decoding: data, as: UTF8.self)
                .trimmingCharacters(in: .whitespacesAndNewlines))
        }
        task.terminationHandler = { [weak self] ended in
            out.fileHandleForReading.readabilityHandler = nil
            err.fileHandleForReading.readabilityHandler = nil
            self?.queue.async {
                guard let self, mine == self.generation else { return }
                self.lost("hc events ended (status \(ended.terminationStatus))")
            }
        }

        do {
            try task.run()
            process = task
        } catch {
            lost("cannot run \(Feed.hc): \(error.localizedDescription)")
        }
    }

    // A quiet stream is a stuck one: the core sends a heartbeat every 15 s
    private func check() {
        guard process != nil, Date().timeIntervalSince(heard) > Feed.quiet else { return }
        drop("hc events silent for \(Int(Feed.quiet)) s")
    }

    private func drop(_ reason: String) {
        generation += 1
        process?.terminate()
        process = nil
        lost(reason)
    }

    private func lost(_ reason: String) {
        process = nil
        note(reason + ", again in \(Int(backoff)) s")
        if synced {
            synced = false
            publish()
        }
        let mine = generation
        queue.asyncAfter(deadline: .now() + backoff) { [weak self] in
            guard let self, mine == self.generation, self.process == nil else { return }
            self.launch()
        }
        backoff = min(backoff * 2, 30)
    }

    private func consume(_ data: Data) {
        buffer.append(data)
        while let newline = buffer.firstIndex(of: 0x0a) {
            let line = buffer[buffer.startIndex..<newline]
            buffer = Data(buffer[buffer.index(after: newline)...])
            guard !line.isEmpty else { continue }
            heard = Date()
            handle(line)
        }
    }

    private func handle(_ line: Data) {
        guard let object = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else {
            note("hc events: unreadable line " + String(decoding: line.prefix(200), as: UTF8.self))
            return
        }
        let params = object["params"] as? [String: Any]
        if let list = (object["terminals"] ?? params?["terminals"]) as? [[String: Any]] {
            replace(list)
            return
        }
        switch object["method"] as? String {
        case "event":
            if let params { apply(params) }
        case "heartbeat":
            break
        case let method?:
            note("hc events: \(method)")
        case nil:
            break
        }
    }

    private func replace(_ list: [[String: Any]]) {
        var fresh: [String: [String: Any]] = [:]
        for terminal in list {
            if let address = terminal["address"] as? String { fresh[address] = terminal }
        }
        terminals = fresh
        if !synced { note("hc events: \(fresh.count) terminals") }
        synced = true
        backoff = 1
        publish()
    }

    private func apply(_ params: [String: Any]) {
        guard let address = params["terminal"] as? String,
              let type = params["type"] as? String
        else { return }
        let data = params["data"] as? [String: Any] ?? [:]
        if debug { note("event \(type) \(address)") }

        if type == "created" {
            var terminal = data
            terminal["address"] = address
            terminals[address] = terminal
            publish()
            return
        }
        if type == "removed" {
            terminals[address] = nil
            publish()
            return
        }
        guard var terminal = terminals[address] else { return }
        switch type {
        case "finished":
            terminal.merge(data) { _, new in new }
            terminal["state"] = "finished"
        // Its state is the agent's status there, not the terminal's
        case "turn":
            terminal["turn"] = data["turn"]
        case "lost":
            terminal.merge(data) { _, new in new }
            terminal["status"] = NSNull()
        case "restarted":
            terminal.merge(data) { _, new in new }
            terminal["state"] = "live"
        case "doc", "size", "foreground":
            return
        default:
            terminal.merge(data) { _, new in new }
        }
        terminals[address] = terminal
        publish()
    }

    // Changes come in bursts (a turn ending sends status, turn and labels at
    // once), so they are gathered into one redraw
    private func publish() {
        guard !pending else { return }
        pending = true
        queue.asyncAfter(deadline: .now() + Feed.settle) { [weak self] in
            guard let self else { return }
            self.pending = false
            let copy = self.terminals
            let connected = self.synced
            DispatchQueue.main.async { self.onUpdate?(copy, connected) }
        }
    }
}

func note(_ message: String) {
    let stamp = ISO8601DateFormatter().string(from: Date())
    FileHandle.standardError.write(Data("\(stamp) herdots: \(message)\n".utf8))
}
