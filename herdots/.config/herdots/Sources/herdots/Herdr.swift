import AppKit

// Going to an agent: herdr-app shows it, then the Herdr window comes to the
// front. Each Herdr window is an app of its own with its own home
// (new-window.sh), so the one used is the one last in front, and herdr-app is
// pointed at that one's home
enum Herdr {
    static let bundle = "dev.herdr.app"
    private static let cli = NSHomeDirectory() + "/.local/bin/herdr-app"
    private static let queue = DispatchQueue(label: "dev.natten.herdots.herdr")
    private static var homes: [pid_t: String] = [:]

    static var lastInFront: pid_t?

    static var inFront: Bool {
        NSWorkspace.shared.frontmostApplication?.bundleIdentifier == bundle
    }

    static func focus(_ address: String) {
        go(["agent.focus", "--terminal", address])
    }

    static func peek(_ address: String) {
        go(["terminal.peek", "--terminal", address])
    }

    static func open() {
        if let app = target() {
            bringForward(app)
        } else {
            launch {}
        }
    }

    private static func go(_ command: [String]) {
        guard let app = target() else {
            // A fresh Herdr needs a moment before its socket answers
            launch { queue.asyncAfter(deadline: .now() + 2) { run(command, home: nil) } }
            return
        }
        let pid = app.processIdentifier
        queue.async {
            run(command, home: home(of: pid))
            DispatchQueue.main.async { bringForward(app) }
        }
    }

    private static func target() -> NSRunningApplication? {
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundle)
            .filter { !$0.isTerminated }
        if let pid = lastInFront, let app = running.first(where: { $0.processIdentifier == pid }) {
            return app
        }
        return running.min { ($0.launchDate ?? .distantFuture) < ($1.launchDate ?? .distantFuture) }
    }

    private static func bringForward(_ app: NSRunningApplication) {
        let windows = NSRunningApplication.runningApplications(withBundleIdentifier: bundle)
        if windows.count == 1, let url = app.bundleURL {
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = true
            NSWorkspace.shared.openApplication(at: url, configuration: configuration)
        } else {
            app.activate(options: [.activateAllWindows])
        }
    }

    private static func launch(then: @escaping () -> Void) {
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) else {
            note("Herdr is not installed")
            return
        }
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        NSWorkspace.shared.openApplication(at: url, configuration: configuration) { _, error in
            if let error { note("cannot open Herdr: \(error.localizedDescription)") } else { then() }
        }
    }

    // The window's HERDR_APP_HOME, as window-go.sh finds it: from its
    // environment, through ps. Nil is the default home
    private static func home(of pid: pid_t) -> String? {
        if let known = homes[pid] { return known.isEmpty ? nil : known }
        let output = Shell.run("/bin/ps", ["-Eww", "-o", "command=", "-p", "\(pid)"], timeout: 2)
        let found = output.stdout.split(separator: " ")
            .first { $0.hasPrefix("HERDR_APP_HOME=") }
            .map { String($0.dropFirst("HERDR_APP_HOME=".count)) } ?? ""
        homes[pid] = found
        return found.isEmpty ? nil : found
    }

    private static func run(_ command: [String], home: String?) {
        var environment: [String: String] = [:]
        if let home { environment["HERDR_APP_HOME"] = home }
        let output = Shell.run(cli, ["do"] + command, environment: environment, timeout: 5)
        if output.failed {
            note("herdr-app do \(command.joined(separator: " ")) failed: "
                + (output.stdout + output.stderr).trimmingCharacters(in: .whitespacesAndNewlines))
        }
    }
}
