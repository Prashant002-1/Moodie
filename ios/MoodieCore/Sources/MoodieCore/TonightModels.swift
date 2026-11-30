import Foundation

/// Tonight: a few films to choose one from, each with the person it came through.
/// The hand turns over each day and is the same within one. Nothing here is a score or a streak.

/// Where a film in the hand came from.
public enum TonightSource: String, Decodable, Sendable {
    /// Someone sent it to you.
    case friend
    /// You kept it from someone's response.
    case found
    /// Found through people.
    case people
    /// You saved it on your own.
    case saved
    /// A source this version does not know reads as saved, so a newer server never breaks an older app.
    public init(from decoder: Decoder) throws { self = TonightSource(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .saved }
}

public struct TonightCandidate: Decodable, Identifiable, Sendable {
    public let film: Film
    public let source: TonightSource
    /// Who it comes through. Nobody, for a film you saved on your own.
    public let person: PersonRef?
    /// That person's own words: why they recommended it, or what they wrote after watching.
    public let words: String
    /// Why it reaches you through them, for a film found through people.
    public let why: String
    public let suggestionId: Int?
    /// You asked to be reminded of it, and the time has come.
    public let due: Bool
    public var id: Int { film.id }
    /// "hiro thought of you" / "Found through elena" / "Through clara" / "You saved this"
    public var through: String {
        guard let person else { return "You saved this" }
        switch source {
        case .friend: return "\(person.username) thought of you"
        case .found: return "Found through \(person.username)"
        case .people: return "Through \(person.username)"
        case .saved: return "You saved this"
        }
    }
}

public struct TonightPick: Decodable, Sendable {
    public let day: String
    public let film: Film
    public let suggestionId: Int?
    public let person: PersonRef?
    /// A friend sent this film, so there is someone to tell.
    public let canTell: Bool
    /// You chose to tell them. Nobody is told otherwise.
    public let told: Bool
    public let words: String
    /// The film is in your diary.
    public let logged: Bool
    public var through: String? {
        guard let person else { return nil }
        return canTell ? "\(person.username) thought of you" : "Found through \(person.username)"
    }
}

public struct Tonight: Decodable, Sendable {
    public let day: String
    public let pick: TonightPick?
    /// The most recent choice of the last week that is not in the diary yet.
    public let last: TonightPick?
    /// At most five, without the film already chosen.
    public let films: [TonightCandidate]
    /// The length limit that was asked for, in minutes. Absent when none was, and on an older server.
    public let within: Int?
    /// "3 films are waiting, through hiro, clara and one you saved."
    public var waitingLine: String? {
        guard !films.isEmpty else { return nil }
        var names: [String] = []
        for film in films { if let name = film.person?.username, !names.contains(name) { names.append(name) } }
        let own = films.filter { $0.person == nil }.count
        var from = Array(names.prefix(2))
        if names.count > 2 { from.append("\(names.count - 2) more") }
        if own > 0 { from.append(own == 1 ? "one you saved" : "\(own) you saved") }
        let count = films.count == 1 ? "One film is waiting" : "\(films.count) films are waiting"
        return from.isEmpty ? "\(count)." : "\(count), \(names.isEmpty ? "" : "through ")\(Phrase.listed(from))."
    }
}
/// Tonight's choice and last night's, as Today carries them.
/// "How long have you got?": films known to run longer are left out of the hand.
public enum TonightLength: Int, CaseIterable, Identifiable, Sendable {
    case any = 0, twoHours = 120, ninetyMinutes = 90
    public var id: Int { rawValue }
    public var title: String { self == .any ? "Any length" : self == .twoHours ? "Under 2 hours" : "Under 90 minutes" }
    /// What to ask the server for: nothing when any length will do.
    public var query: [String: String] { self == .any ? [:] : ["within": String(rawValue)] }
}
public struct TonightChoices: Decodable, Sendable { public let pick: TonightPick?; public let last: TonightPick? }

public struct TonightChoiceInput: Encodable, Sendable {
    public let day: String
    public let movieId: Int
    public let suggestionId: Int?
    public let tell: Bool
    public init(day: String, movieId: Int, suggestionId: Int? = nil, tell: Bool = false) { self.day = day; self.movieId = movieId; self.suggestionId = suggestionId; self.tell = tell }
}

public extension Film {
    /// "1h 46m", or nothing when the length is not known.
    var length: String? {
        guard let runtime, runtime > 0 else { return nil }
        return runtime < 60 ? "\(runtime)m" : "\(runtime / 60)h \(String(format: "%02d", runtime % 60))m"
    }
}
