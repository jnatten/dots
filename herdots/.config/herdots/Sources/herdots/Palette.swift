// Herdr's jj theme (its dark one), as theme() gives it to mods, so the dots
// say the same as the sidebar. Copied rather than asked for: only a mod can
// call theme(), and these change only with the theme
import AppKit

enum Palette {
    static let popover = srgb(0x1b_1c_21)
    static let foreground = srgb(0xee_ee_ef)
    static let dim = srgb(0x6b_6d_74)
    static let working = srgb(0xd8_be_87)
    static let blocked = srgb(0xdc_8c_95)
    static let done = srgb(0x96_b2_d7)
    static let idle = srgb(0x69_6a_6d)

    private static func srgb(_ rgb: Int) -> NSColor {
        NSColor(srgbRed: CGFloat((rgb >> 16) & 0xff) / 255,
                green: CGFloat((rgb >> 8) & 0xff) / 255,
                blue: CGFloat(rgb & 0xff) / 255,
                alpha: 1)
    }
}
