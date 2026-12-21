import AppKit

// A panel that shows an agent's new status for a few seconds and then fades.
// Ours rather than a Notification Center banner: no authorisation prompt, no
// notification history to clear afterwards, and the five seconds are ours to
// set rather than a system preference
final class Toast {
    private static let lifetime: TimeInterval = 5
    private static let size = NSSize(width: 360, height: 58)
    private static let margin: CGFloat = 12
    private static let gap: CGFloat = 8
    private static var live: [Toast] = []

    private let panel: NSPanel
    private let address: String
    private let pick: (String) -> Void
    private var timer: Timer?

    static func show(_ agent: Agent, pick: @escaping (String) -> Void) {
        let toast = Toast(agent, pick: pick)
        live.append(toast)
        layout()
        toast.panel.alphaValue = 0
        toast.panel.orderFrontRegardless()
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.15
            toast.panel.animator().alphaValue = 1
        }
        let timer = Timer(timeInterval: lifetime, repeats: false) { _ in toast.dismiss() }
        RunLoop.main.add(timer, forMode: .common)
        toast.timer = timer
    }

    // Newest at the top, the rest pushed down by however many are still up
    private static func layout() {
        guard let screen = NSScreen.main else { return }
        var top = screen.visibleFrame.maxY - margin
        for toast in live.reversed() {
            let origin = NSPoint(x: screen.visibleFrame.maxX - size.width - margin,
                                 y: top - size.height)
            toast.panel.setFrameOrigin(origin)
            top -= size.height + gap
        }
    }

    private init(_ agent: Agent, pick: @escaping (String) -> Void) {
        address = agent.address
        self.pick = pick

        panel = NSPanel(contentRect: NSRect(origin: .zero, size: Toast.size),
                        styleMask: [.borderless, .nonactivatingPanel],
                        backing: .buffered,
                        defer: false)
        panel.isFloatingPanel = true
        panel.level = .statusBar
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        // Over full-screen apps and on whichever space you are on, since the
        // whole point is that you are somewhere else when this fires
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary,
                                    .stationary, .ignoresCycle]

        let colour = agent.status.colour
        let body = ClickView(frame: NSRect(origin: .zero, size: Toast.size))
        body.wantsLayer = true
        body.layer?.cornerRadius = 10
        body.layer?.backgroundColor = Palette.popover.withAlphaComponent(0.97).cgColor
        body.layer?.borderWidth = 1
        body.layer?.borderColor = colour.withAlphaComponent(0.5).cgColor
        body.onClick = { [weak self] in
            guard let self else { return }
            self.pick(self.address)
            self.dismiss()
        }
        panel.contentView = body

        let dot = NSView(frame: NSRect(x: 14, y: Toast.size.height / 2 - 4, width: 8, height: 8))
        dot.wantsLayer = true
        dot.layer?.cornerRadius = 4
        dot.layer?.backgroundColor = colour.cgColor
        body.addSubview(dot)

        let place = [agent.space, agent.tab, agent.machine].compactMap { $0 }.joined(separator: " / ")
        let said = [agent.message, place.isEmpty ? nil : place].compactMap { $0 }.joined(separator: " · ")

        let heading = label(NSFont.systemFont(ofSize: 12, weight: .semibold))
        let head = NSMutableAttributedString(
            string: agent.status.word.prefix(1).uppercased() + agent.status.word.dropFirst(),
            attributes: [.foregroundColor: colour,
                         .font: NSFont.systemFont(ofSize: 12, weight: .bold)])
        head.append(NSAttributedString(
            string: "  " + agent.name,
            attributes: [.foregroundColor: Palette.foreground,
                         .font: NSFont.systemFont(ofSize: 12, weight: .semibold)]))
        heading.attributedStringValue = head
        let headingY = said.isEmpty ? (Toast.size.height - 16) / 2 : 31
        heading.frame = NSRect(x: 32, y: headingY, width: Toast.size.width - 44, height: 16)
        body.addSubview(heading)

        guard !said.isEmpty else { return }
        let detail = label(NSFont.systemFont(ofSize: 11, weight: .regular))
        detail.stringValue = said
        detail.textColor = Palette.dim
        detail.frame = NSRect(x: 32, y: 12, width: Toast.size.width - 44, height: 15)
        body.addSubview(detail)
    }

    private func label(_ font: NSFont) -> NSTextField {
        let field = NSTextField(labelWithString: "")
        field.font = font
        field.lineBreakMode = .byTruncatingTail
        field.isSelectable = false
        return field
    }

    private func dismiss() {
        timer?.invalidate()
        timer = nil
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.2
            panel.animator().alphaValue = 0
        } completionHandler: { [weak self] in
            guard let self else { return }
            self.panel.close()
            Toast.live.removeAll { $0 === self }
            Toast.layout()
        }
    }
}

private final class ClickView: NSView {
    var onClick: (() -> Void)?

    override func mouseDown(with event: NSEvent) {
        onClick?()
    }
}
