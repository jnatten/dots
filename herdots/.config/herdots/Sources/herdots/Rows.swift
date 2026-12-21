import AppKit

// An agent's menu row: its status mark and name, then how long it has been
// that way and how full its context is; under it, in grey, its space and tab
// and what it last said it was doing
enum Rows {
    private static let font = NSFont.menuFont(ofSize: 0)
    private static let bold = NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask)
    private static let small = NSFont.systemFont(ofSize: NSFont.smallSystemFontSize)
    private static let smallBold = NSFont.systemFont(ofSize: NSFont.smallSystemFontSize, weight: .semibold)
    private static let digits = NSFont.monospacedDigitSystemFont(ofSize: NSFont.smallSystemFontSize,
                                                                 weight: .regular)
    private static let indent: CGFloat = 16

    // Where the right-hand column goes, so every row's lines up
    static func column(_ agents: [Agent]) -> CGFloat {
        let widest = agents.map { name($0).size().width }.max() ?? 0
        return min(max(indent + widest + 72, 320), 560)
    }

    static func title(_ agent: Agent, column: CGFloat, peek: Bool = false) -> NSAttributedString {
        let style = NSMutableParagraphStyle()
        style.tabStops = [NSTextTab(textAlignment: .left, location: indent),
                          NSTextTab(textAlignment: .right, location: column)]

        let text = NSMutableAttributedString()
        text.append(NSAttributedString(string: agent.status == .idle ? "○" : "●", attributes: [
            .font: font, .foregroundColor: agent.status.colour,
        ]))
        text.append(NSAttributedString(string: "\t", attributes: [.font: font]))
        text.append(name(agent))

        var meta = age(agent.since)
        if let context = agent.context { meta += "  ·  \(context)%" }
        text.append(NSAttributedString(string: "\t" + (peek ? "peek" : meta), attributes: [
            .font: digits, .foregroundColor: NSColor.secondaryLabelColor,
        ]))

        text.append(NSAttributedString(string: "\n\t", attributes: [.font: small]))
        let place = [agent.space, agent.tab].compactMap { $0 }.joined(separator: " / ")
        if !place.isEmpty {
            text.append(NSAttributedString(string: fit(place, 40) + "  ", attributes: [
                .font: smallBold, .foregroundColor: NSColor.secondaryLabelColor,
            ]))
        }
        text.append(NSAttributedString(string: fit(detail(agent), 80), attributes: [
            .font: small, .foregroundColor: NSColor.secondaryLabelColor,
        ]))
        text.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: text.length))
        return text
    }

    static func detail(_ agent: Agent) -> String {
        switch (agent.status, agent.message, agent.kind) {
        case (_, let message?, _): return message
        case (.blocked, nil, let kind?): return "needs you: \(kind)"
        default: return agent.status.word
        }
    }

    private static func name(_ agent: Agent) -> NSAttributedString {
        let urgent = agent.status == .blocked || agent.status == .done
        return NSAttributedString(string: fit(agent.name, 56), attributes: [
            .font: urgent ? bold : font, .foregroundColor: NSColor.labelColor,
        ])
    }

    static func age(_ since: TimeInterval) -> String {
        guard since > 0 else { return "" }
        let seconds = max(0, Date().timeIntervalSince1970 - since)
        if seconds < 60 { return "<1m" }
        if seconds < 3600 { return "\(Int(seconds / 60))m" }
        if seconds < 86400 { return "\(Int(seconds / 3600))h" }
        return "\(Int(seconds / 86400))d"
    }

    private static func fit(_ text: String, _ width: Int) -> String {
        let line = text.replacingOccurrences(of: "\n", with: " ")
        return line.count > width ? String(line.prefix(width - 1)) + "…" : line
    }
}
