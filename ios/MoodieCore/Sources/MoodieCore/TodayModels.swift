import Foundation

/// What there is to come back for: the day's question, what is waiting, what is new, a memory.
/// Nothing here counts days or keeps a streak.

public struct DailyQuestion: Decodable, Hashable, Sendable {
    public let id: String
    public let prompt: String
    /// What choosing a film for this question implies about it. Used only to offer a one-tap diary entry.
    public let lean: Enjoyment?
}
public struct DailyMine: Decodable, Hashable, Sendable { public let film: Film; public let createdAt: String }
public struct DailyPerson: Decodable, Hashable, Identifiable, Sendable { public let id: Int; public let username: String; public let following: Bool }
/// Everyone who chose one film.
public struct DailyGroup: Decodable, Hashable, Identifiable, Sendable {
    public let film: Film
    public let people: [DailyPerson]
    public let you: Bool
    public let more: Int
    public var id: Int { film.id }
    /// "You, ananya and hiro" / "ananya" / "You"
    public var who: String { Phrase.listed((you ? ["You"] : []) + people.map(\.username), more: more) }
}
public struct DailyAnswered: Decodable, Hashable, Sendable { public let total: Int; public let following: [PersonRef] }

public struct Daily: Decodable, Sendable {
    public let day: String
    public let question: DailyQuestion
    /// True while the day can still be answered.
    public let open: Bool
    /// Whether what others chose is shown: after you answer, or once the day is over.
    public let revealed: Bool
    public let mine: DailyMine?
    public let answered: DailyAnswered
    public let answers: [DailyGroup]
    /// The day before, always readable. Absent on the day before itself.
    public let previous: PreviousDaily?
    /// Before you answer: who has, without what. "ananya and hiro have answered." Nil when nobody has.
    public var waitingLine: String? {
        let names = answered.following.map(\.username), others = answered.total - names.count
        if names.isEmpty { return answered.total == 0 ? nil : answered.total == 1 ? "1 person has answered." : "\(answered.total) people have answered." }
        let subject = Phrase.listed(Array(names.prefix(2)), more: names.count - 2 + max(0, others))
        return "\(subject) \(names.count == 1 && others <= 0 ? "has" : "have") answered."
    }
}
public struct PreviousDaily: Decodable, Sendable {
    public let day: String
    public let question: DailyQuestion
    public let mine: DailyMine?
    public let answers: [DailyGroup]
}
public struct DailyAnswerInput: Encodable, Sendable {
    public let day: String
    public let movieId: Int
    public let enjoyment: Enjoyment?
    public init(day: String, movieId: Int, enjoyment: Enjoyment? = nil) { self.day = day; self.movieId = movieId; self.enjoyment = enjoyment }
}

public struct TodayQuestion: Decodable, Sendable {
    public let id: String
    public let prompt: String
    public let answered: Bool
    public let mine: DailyMine?
    public let friends: [PersonRef]
    public let total: Int
}
public struct Waiting: Decodable, Hashable, Sendable {
    public let toWatch: Int
    public let remindersDue: Int
    public let toReply: Int
    public var isEmpty: Bool { toWatch + remindersDue + toReply == 0 }
    /// Each thing waiting as a short phrase, the most pressing first.
    public var lines: [String] {
        var out: [String] = []
        if remindersDue > 0 { out.append(remindersDue == 1 ? "1 reminder is due" : "\(remindersDue) reminders are due") }
        if toReply > 0 { out.append(toReply == 1 ? "1 reply to write" : "\(toReply) replies to write") }
        if toWatch > 0 { out.append(toWatch == 1 ? "1 film recommended to you" : "\(toWatch) films recommended to you") }
        return out
    }
}
public struct ActivityNews: Decodable, Hashable, Sendable {
    /// Things addressed to you since you last looked.
    public let unseen: Int
    /// Responses by people you follow since then.
    public let newResponses: Int
    public let seenAt: String?
}
public struct MemoryEntry: Decodable, Hashable, Sendable {
    public let id: Int
    public let movieId: Int
    public let title: String
    public let posterPath: String?
    public let releaseDate: String?
    public let watchedOn: String
    public let enjoyment: Enjoyment?
    public let note: String
    public var film: Film { Film(id: movieId, title: title, releaseDate: releaseDate, posterPath: posterPath) }
}
public struct Memory: Decodable, Hashable, Sendable {
    public let years: Int
    public let months: Int
    public let entry: MemoryEntry
    /// "A year ago today" / "3 years ago today" / "Six months ago today" / "A month ago today"
    public var title: String {
        if years >= 1 { return years == 1 ? "A year ago today" : "\(years) years ago today" }
        return months == 6 ? "Six months ago today" : months == 1 ? "A month ago today" : "\(months) months ago today"
    }
}
public struct Today: Decodable, Sendable {
    public let day: String
    public let question: TodayQuestion
    public let waiting: Waiting
    public let activity: ActivityNews
    public let memory: Memory?
    public let film: FilmForYou?
    public let diary: Int
    public let connected: Bool
    /// How many notifications are unread. Absent on a server from before the list existed.
    public let notifications: Unread?
    /// Tonight's film and last night's. Absent on a server from before Tonight existed.
    public let tonight: TonightChoices?
}
public struct ActivitySeen: Decodable, Sendable { public let seenAt: String?; public let unseen: Int; public let unseenResponses: Int }

public struct DeviceInput: Encodable, Sendable {
    public let token: String
    public let environment: String
    /// Where the phone is, so nothing arrives in the person's night.
    public let timezone: String?
    public init(token: String, environment: String, timezone: String? = nil) { self.token = token; self.environment = environment; self.timezone = timezone }
    /// A device token as Apple hands it over, written the way the server stores it.
    public static func hex(_ token: Data) -> String { token.map { String(format: "%02x", $0) }.joined() }
}

public extension Day {
    /// The person's own calendar day, which is what "today's question" means to them.
    static func local(_ date: Date = Date(), in zone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian); calendar.timeZone = zone
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}

public extension Feelings {
    /// Feelings as a person now gives them: up to three words in order, the first the strongest.
    /// The stored numbers only carry that order; they are never shown.
    static let orderWeights: [Double] = [1, 0.6, 0.3]
    init(ordered: [Feeling]) {
        self.init()
        var seen = Set<Feeling>()
        for (index, feeling) in ordered.filter({ seen.insert($0).inserted }).prefix(Feelings.orderWeights.count).enumerated() { self[feeling] = Feelings.orderWeights[index] }
    }
    /// The three strongest, in order. An older response with more than three shows its three strongest.
    var ordered: [Feeling] { Array(strongest.prefix(Feelings.orderWeights.count)) }
    /// Tapping a word adds it at the end, or takes it out. A fourth word is not added.
    func toggling(_ feeling: Feeling) -> Feelings {
        var words = ordered
        if let index = words.firstIndex(of: feeling) { words.remove(at: index) }
        else if words.count < Feelings.orderWeights.count { words.append(feeling) }
        return Feelings(ordered: words)
    }
}
