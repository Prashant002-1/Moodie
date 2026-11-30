import Foundation

/// What the app may tell the server about how it is used, for a person who agreed.
///
/// The list is closed and is the same list the server keeps (docs/api/account.openapi.json; a test holds
/// the two together). An event carries fixed names and values only: never words a person wrote, a film,
/// another person, or anything that identifies this phone.
public enum UsageValue: Encodable, Hashable, Sendable {
    case text(String), flag(Bool), number(Int)
    public func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case .text(let text): try value.encode(text)
        case .flag(let flag): try value.encode(flag)
        case .number(let number): try value.encode(number)
        }
    }
}

public struct UsageEvent: Encodable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let at: String
    public let properties: [String: UsageValue]

    init(_ name: String, _ properties: [String: UsageValue?], at: Date = Date()) {
        id = UUID().uuidString.lowercased(); self.name = name
        self.at = ISO8601DateFormatter().string(from: at)
        self.properties = properties.compactMapValues { $0 }
    }

    public enum Source: String, Sendable { case icon, notification, link }
    public enum Screen: String, CaseIterable, Sendable { case home, diary, people, activity, notifications, film, member, search, recommendations, suggestions, daily, start, send, respond, account, tonight }
    public enum Surface: String, CaseIterable, Sendable { case home, list, film, member, notification, search, afterResponse = "after_response" }
    public enum Reason: String, CaseIterable, Sendable { case shared, landed, following, friend, returned, none }
    public enum PathAction: String, CaseIterable, Sendable { case opened, saved, seen, setAside = "set_aside", offeredAgain = "offered_again" }
    public enum IntroductionAction: String, Sendable { case opened, followed }
    public enum IntroductionReason: String, Sendable { case shared, mutual, followsYou = "follows_you", none }
    public enum DailySource: String, Sendable { case home, notification, reminder }
    public enum AskedAfter: String, Sendable { case recommendation, daily, settings }
    public enum PermissionResult: String, Sendable { case granted, provisional, denied }
    public enum ComposerKind: String, Sendable { case response, recommendation }
    public enum ComposerStep: String, Sendable { case film, feelings, words, recipient, reason }
    public enum SearchKind: String, Sendable { case films, people, feelings }
    public enum TonightAction: String, Sendable { case chose, passed, told, cleared, logged }
    public enum TonightFrom: String, Sendable { case friend, found, people, saved, none }

    public static func appOpened(_ source: Source) -> UsageEvent { .init("app_opened", ["source": .text(source.rawValue)]) }
    public static func screenViewed(_ screen: Screen) -> UsageEvent { .init("screen_viewed", ["screen": .text(screen.rawValue)]) }
    public static func pathShown(on surface: Surface, reason: Reason, position: Int) -> UsageEvent {
        .init("path_shown", ["surface": .text(surface.rawValue), "reason": .text(reason.rawValue), "position": .number(min(50, max(0, position)))])
    }
    public static func pathActed(_ action: PathAction, on surface: Surface, reason: Reason, position: Int? = nil) -> UsageEvent {
        .init("path_acted", ["action": .text(action.rawValue), "surface": .text(surface.rawValue), "reason": .text(reason.rawValue), "position": position.map { .number(min(50, max(0, $0))) }])
    }
    public static func introductionActed(_ action: IntroductionAction, reason: IntroductionReason) -> UsageEvent {
        .init("introduction_acted", ["action": .text(action.rawValue), "reason": .text(reason.rawValue)])
    }
    public static func recipientChosen(suggested: Bool, position: Int? = nil) -> UsageEvent {
        .init("recipient_chosen", ["suggested": .flag(suggested), "position": position.map { .number(min(50, max(0, $0))) }])
    }
    public static func dailyOpened(from source: DailySource, answered: Bool) -> UsageEvent { .init("daily_opened", ["source": .text(source.rawValue), "answered": .flag(answered)]) }
    public static func notificationPermissionAnswered(after: AskedAfter, result: PermissionResult) -> UsageEvent {
        .init("notification_permission_answered", ["asked_after": .text(after.rawValue), "result": .text(result.rawValue)])
    }
    public static func notificationListOpened(unread: Int) -> UsageEvent { .init("notification_list_opened", ["unread": .number(min(999, max(0, unread)))]) }
    public static func composerLeft(_ kind: ComposerKind, at step: ComposerStep) -> UsageEvent { .init("composer_left", ["kind": .text(kind.rawValue), "step": .text(step.rawValue)]) }
    public static func tonightActed(_ action: TonightAction, from source: TonightFrom, position: Int? = nil) -> UsageEvent {
        .init("tonight_acted", ["action": .text(action.rawValue), "source": .text(source.rawValue), "position": position.map { .number(min(50, max(0, $0))) }])
    }
    public static func searchDone(_ kind: SearchKind, found: Bool) -> UsageEvent { .init("search_done", ["kind": .text(kind.rawValue), "found": .flag(found)]) }
}
public extension PathReason {
    /// The reason's name for measuring. Says what kind of reason it was, never which film or person.
    var usage: UsageEvent.Reason {
        switch self {
        case .shared: .shared
        case .landed: .landed
        case .returned: .returned
        case .following: .following
        case .friend: .friend
        case .other: .none
        }
    }
}

struct UsageBatch: Encodable, Sendable { let session: String; let events: [UsageEvent] }
struct UsageReply: Decodable, Sendable { let recording: Bool; let accepted: Int }

/// The person's answer to "May Moodie measure how you use it?".
public enum UsageChoice: String, Sendable {
    case unset, on, off
    public init(_ raw: String?) { self = UsageChoice(rawValue: raw ?? "") ?? .unset }
}

/// Holds events until there are enough to send, and sends nothing unless the person agreed.
///
/// Nothing is written to the phone: events wait in memory and are lost if the app is closed first,
/// which is the right way round. The session name is made up at launch and says nothing about the device.
public actor UsageLog {
    private let api: APIClient
    private let session = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    private var enabled = false
    private var waiting: [UsageEvent] = []
    private var sending = false
    /// Send once this many are waiting. The app also sends when it goes to the background.
    static let batch = 20, most = 200

    public init(api: APIClient) { self.api = api }

    /// Follow the account's choice. Anything waiting is dropped the moment the answer is not yes.
    public func follow(_ choice: UsageChoice) {
        enabled = choice == .on
        if !enabled { waiting = [] }
    }
    public func record(_ event: UsageEvent) async {
        guard enabled else { return }
        waiting.append(event)
        if waiting.count > Self.most { waiting.removeFirst(waiting.count - Self.most) }
        if waiting.count >= Self.batch { await send() }
    }
    public var count: Int { waiting.count }

    public func send() async {
        guard enabled, !sending, !waiting.isEmpty else { return }
        sending = true; defer { sending = false }
        let batch = Array(waiting.prefix(50)), ids = Set(batch.map(\.id))
        do {
            let reply: UsageReply = try await api.send("events", body: UsageBatch(session: session, events: batch))
            waiting.removeAll { ids.contains($0.id) }
            // The server is the one that knows the person's choice. If it says no, stop.
            if !reply.recording { enabled = false; waiting = [] }
        } catch APIError.server(let status, _) where status == 400 {
            // The server will never take these; do not keep trying.
            waiting.removeAll { ids.contains($0.id) }
        } catch { /* Kept for the next try. */ }
    }
}
