import Foundation

/// What Moodie has told a person: a list they can read in the app, whether or not it reached their phone.
/// The server writes the words; nothing here composes a sentence about another person.

/// Where a notification leads. A kind this version does not know opens Home, so a newer server never breaks an older app.
public enum NotificationLink: Decodable, Hashable, Sendable {
    case suggestion(Int), response(Int), film(Int), member(String), daily(String), suggestions, starter, home

    private enum Keys: String, CodingKey { case kind, id, username, day }
    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: Keys.self)
        self.init(kind: (try? values.decode(String.self, forKey: .kind)) ?? "", id: try? values.decode(Int.self, forKey: .id),
                  username: try? values.decode(String.self, forKey: .username), day: try? values.decode(String.self, forKey: .day))
    }
    public init(kind: String, id: Int? = nil, username: String? = nil, day: String? = nil) {
        switch (kind, id, username, day) {
        case ("suggestion", let id?, _, _): self = .suggestion(id)
        case ("response", let id?, _, _): self = .response(id)
        case ("film", let id?, _, _): self = .film(id)
        case ("member", _, let username?, _): self = .member(username)
        case ("daily", _, _, let day?): self = .daily(day)
        case ("suggestions", _, _, _): self = .suggestions
        case ("starter", _, _, _): self = .starter
        default: self = .home
        }
    }
}

public struct AppNotification: Decodable, Identifiable, Hashable, Sendable {
    public let id: Int
    public let kind: String
    public let category: String
    public let title: String
    public let body: String
    public let link: NotificationLink
    /// How many things this one notification stands for: three likes, two messages.
    public let count: Int
    public var read: Bool
    public let createdAt: String
    public let actor: PersonRef?
    public let film: Film?
}
public struct NotificationList: Decodable, Sendable {
    public let notifications: [AppNotification]
    /// Pass as `before` for the next page. Nil at the end.
    public let next: Int?
    public let unread: Int
}
public struct Unread: Decodable, Hashable, Sendable { public let unread: Int }

/// What arrives when a person taps a notification on their phone: which one, and where it leads.
public struct PushPayload: Hashable, Sendable {
    public let id: Int
    public let kind: String
    public let link: NotificationLink
    public let film: Film?

    /// Reads the `moodie` part of a notification. Nil for anything Moodie's server did not send.
    public init?(userInfo: [AnyHashable: Any]) {
        guard let data = userInfo["moodie"] as? [String: Any], let id = Self.number(data["id"]) else { return nil }
        self.id = id
        kind = data["kind"] as? String ?? ""
        let link = data["link"] as? [String: Any] ?? [:]
        self.link = NotificationLink(kind: link["kind"] as? String ?? "", id: Self.number(link["id"]),
                                     username: link["username"] as? String, day: link["day"] as? String)
        if let film = data["film"] as? [String: Any], let filmId = Self.number(film["id"]), let title = film["title"] as? String {
            self.film = Film(id: filmId, title: title, posterPath: film["poster_path"] as? String)
        } else { film = nil }
    }
    private static func number(_ value: Any?) -> Int? { value as? Int ?? (value as? NSNumber)?.intValue }
}

/// The five kinds of thing Moodie may send to a phone, each with its own switch.
public enum NotificationCategory: String, CaseIterable, Identifiable, Sendable {
    case direct, reactions, circle, forYou = "for_you", comeBack = "return"
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .direct: "Sent to you"
        case .reactions: "Follows, likes and comments"
        case .circle: "People you follow"
        case .forYou: "Films through people"
        case .comeBack: "When you have been away"
        }
    }
    /// Exactly what the switch covers, so nobody has to guess.
    public var explanation: String {
        switch self {
        case .direct: "A film someone sends you, a reply to a film you sent, a message, and reminders you set."
        case .reactions: "Someone follows you, likes a response or comments on it. Likes are collected, and at most three of these arrive in a day."
        case .circle: "Someone you follow writes about a film that is waiting for you, or friends answer the day’s question."
        case .forYou: "A film someone you trust loved, with the reason, and a film you watched a year ago. At most one a day."
        case .comeBack: "After a few days away, what is waiting for you. Four at most, then nothing until you come back."
        }
    }
}
public struct QuietHours: Codable, Hashable, Sendable {
    public var start: Int
    public var end: Int
    public init(start: Int, end: Int) { self.start = start; self.end = end }
    /// The same hour twice means no quiet hours.
    public var isOff: Bool { start == end }
    /// "22:00 to 08:00"
    public var label: String { isOff ? "Off" : String(format: "%02d:00 to %02d:00", start, end) }
    public func contains(hour: Int) -> Bool {
        if isOff { return false }
        return start < end ? (hour >= start && hour < end) : (hour >= start || hour < end)
    }
}
public struct CategorySwitch: Decodable, Hashable, Sendable { public let key: String; public let push: Bool }
public struct NotificationPreferences: Decodable, Sendable {
    public let push: Bool
    public let categories: [CategorySwitch]
    public let quiet: QuietHours
    public let timezone: String?
    /// On unless the server says it is off, so a category added later starts on.
    public func allows(_ category: NotificationCategory) -> Bool { categories.first { $0.key == category.rawValue }?.push ?? true }
}
/// Only what is being changed is sent.
public struct NotificationPreferencesChange: Encodable, Sendable {
    public var categories: [String: Bool]?
    public var quiet: QuietHours?
    public var timezone: String?
    public init(category: NotificationCategory, on: Bool) { categories = [category.rawValue: on] }
    public init(quiet: QuietHours) { self.quiet = quiet }
    public init(timezone: String) { self.timezone = timezone }
}
public struct ReadInput: Encodable, Sendable {
    public let ids: [Int]?
    /// Nil marks everything read.
    public init(ids: [Int]? = nil) { self.ids = ids }
}
