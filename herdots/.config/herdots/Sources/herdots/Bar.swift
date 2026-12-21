import AppKit

// What sits in the menu bar: a count per status that has any, most urgent
// first. Blocked is a filled pill, as Herdr's "Needs you"; done and working a
// dot beside the count; idle a ring, as in the sidebar. No agents at all is a
// lone ring, and everything goes grey while herdr-core is out of reach
enum Bar {
    private static let font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
    private static let dot: CGFloat = 7
    private static let gap: CGFloat = 3
    private static let spacing: CGFloat = 8
    private static let pad: CGFloat = 5

    private struct Segment {
        let status: Status
        let text: NSAttributedString
        let width: CGFloat
    }

    static func image(_ herd: Herd, connected: Bool) -> NSImage {
        let height = min(18, NSStatusBar.system.thickness - 4)
        let segments: [Segment] = Status.allCases.compactMap { status in
            let count = herd.count(status)
            guard count > 0 else { return nil }
            let ink: NSColor = status == .blocked && connected
                ? Palette.popover
                : (connected ? status.colour : Palette.dim)
            let text = NSAttributedString(string: "\(count)",
                                          attributes: [.font: font, .foregroundColor: ink])
            let width = status == .blocked
                ? max(text.size().width + pad * 2, height - 3)
                : dot + gap + text.size().width
            return Segment(status: status, text: text, width: width)
        }

        let width = segments.isEmpty
            ? dot + 2
            : segments.map(\.width).reduce(0, +) + spacing * CGFloat(segments.count - 1)

        let image = NSImage(size: NSSize(width: ceil(width), height: height), flipped: false) { _ in
            let middle = height / 2
            guard !segments.isEmpty else {
                ring(at: NSPoint(x: 1, y: middle - dot / 2), colour: Palette.dim)
                return true
            }
            var x: CGFloat = 0
            for segment in segments {
                let colour = connected ? segment.status.colour : Palette.dim
                let textSize = segment.text.size()
                let textY = middle - textSize.height / 2
                switch segment.status {
                case .blocked:
                    let pill = NSRect(x: x, y: 1.5, width: segment.width, height: height - 3)
                    if connected {
                        colour.setFill()
                        NSBezierPath(roundedRect: pill, xRadius: pill.height / 2, yRadius: pill.height / 2).fill()
                    } else {
                        colour.setStroke()
                        let path = NSBezierPath(roundedRect: pill.insetBy(dx: 0.75, dy: 0.75),
                                                xRadius: pill.height / 2, yRadius: pill.height / 2)
                        path.lineWidth = 1.5
                        path.stroke()
                    }
                    segment.text.draw(at: NSPoint(x: x + (segment.width - textSize.width) / 2, y: textY))
                case .idle:
                    ring(at: NSPoint(x: x, y: middle - dot / 2), colour: colour)
                    segment.text.draw(at: NSPoint(x: x + dot + gap, y: textY))
                case .done, .working:
                    colour.setFill()
                    NSBezierPath(ovalIn: NSRect(x: x, y: middle - dot / 2, width: dot, height: dot)).fill()
                    segment.text.draw(at: NSPoint(x: x + dot + gap, y: textY))
                }
                x += segment.width + spacing
            }
            return true
        }
        image.isTemplate = false
        return image
    }

    private static func ring(at origin: NSPoint, colour: NSColor) {
        colour.setStroke()
        let path = NSBezierPath(ovalIn: NSRect(origin: origin, size: NSSize(width: dot, height: dot))
            .insetBy(dx: 0.75, dy: 0.75))
        path.lineWidth = 1.5
        path.stroke()
    }

    static func summary(_ herd: Herd, connected: Bool) -> String {
        guard connected else { return "Can't reach herdr-core, retrying" }
        let parts = Status.allCases.compactMap { status -> String? in
            let count = herd.count(status)
            return count > 0 ? "\(count) \(status.word)" : nil
        }
        return parts.isEmpty ? "No agents running" : parts.joined(separator: " · ")
    }
}
