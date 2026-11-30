import SwiftUI
import UIKit

/// Moodie's two voices, the same as on the web. Cormorant for film titles, page titles and what people
/// wrote; Jost for everything the interface says. Both are bundled (SIL Open Font License) and scale
/// with the person's text size. A face that fails to load falls back to the system's.
enum Typeface {
    static func display(_ weight: Font.Weight, italic: Bool = false) -> String {
        if italic { return weight == .regular || weight == .medium ? "Cormorant-MediumItalic" : "Cormorant-SemiBoldItalic" }
        switch weight {
        case .bold, .heavy, .black: return "Cormorant-Bold"
        case .regular, .medium, .light, .thin, .ultraLight: return "Cormorant-Medium"
        default: return "Cormorant-SemiBold"
        }
    }
    static func text(_ weight: Font.Weight) -> String {
        switch weight {
        case .bold, .heavy, .black: return "Jost-Bold"
        case .semibold: return "Jost-SemiBold"
        case .medium: return "Jost-Medium"
        default: return "Jost-Regular"
        }
    }
    /// The size each text style has at the default text size.
    static func size(_ style: Font.TextStyle) -> CGFloat {
        switch style {
        case .largeTitle: return 34
        case .title: return 28
        case .title2: return 22
        case .title3: return 20
        case .headline, .body: return 17
        case .callout: return 16
        case .subheadline: return 15
        case .footnote: return 13
        case .caption: return 12
        case .caption2: return 11
        @unknown default: return 17
        }
    }
    static func isTitle(_ style: Font.TextStyle) -> Bool {
        style == .largeTitle || style == .title || style == .title2 || style == .title3 || style == .headline
    }
    /// The serif is drawn small for its size, so it is set a little larger to sit level with the sans.
    static let displayScale: CGFloat = 1.2

    /// Bars are drawn by the system: give them the same two faces.
    @MainActor static func applyToBars() {
        let ink = UIColor(named: "Ink") ?? .label
        let bar = UINavigationBar.appearance()
        if let large = UIFont(name: display(.semibold), size: 36) { bar.largeTitleTextAttributes = [.font: UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: large), .foregroundColor: ink] }
        if let inline = UIFont(name: display(.semibold), size: 21) { bar.titleTextAttributes = [.font: UIFontMetrics(forTextStyle: .headline).scaledFont(for: inline), .foregroundColor: ink] }
        if let item = UIFont(name: text(.medium), size: 17) {
            UIBarButtonItem.appearance().setTitleTextAttributes([.font: item], for: .normal)
            UIBarButtonItem.appearance().setTitleTextAttributes([.font: item], for: .highlighted)
        }
        if let tab = UIFont(name: text(.medium), size: 10.5) {
            UITabBarItem.appearance().setTitleTextAttributes([.font: tab], for: .normal)
            UITabBarItem.appearance().setTitleTextAttributes([.font: tab], for: .selected)
        }
    }
}

extension Font {
    /// Cormorant: a film's title, a page's title, a person's words. Titles are heavy; words are not.
    static func display(_ style: Font.TextStyle, weight: Font.Weight? = nil, italic: Bool = false) -> Font {
        let chosen = weight ?? (Typeface.isTitle(style) ? Font.Weight.semibold : Font.Weight.medium)
        return .custom(Typeface.display(chosen, italic: italic), size: (Typeface.size(style) * Typeface.displayScale).rounded(), relativeTo: style)
    }
    /// Jost: everything the interface says.
    static func text(_ style: Font.TextStyle, weight: Font.Weight? = nil) -> Font {
        let chosen = weight ?? (style == .headline ? Font.Weight.semibold : Font.Weight.regular)
        return .custom(Typeface.text(chosen), size: Typeface.size(style), relativeTo: style)
    }
}

/// Dark is Moodie's own look and where it starts. Light and following the phone are choices made in Account.
enum Appearance: String, CaseIterable, Identifiable {
    case dark, light, system
    static let key = "appearance"
    var id: String { rawValue }
    var title: String { self == .dark ? "Dark" : self == .light ? "Light" : "Match this iPhone" }
    var scheme: ColorScheme? { self == .dark ? .dark : self == .light ? .light : nil }
    static func stored(_ raw: String) -> Appearance { Appearance(rawValue: raw) ?? .dark }
}
