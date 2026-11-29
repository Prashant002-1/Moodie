import Foundation

/// Discovery through people: films, people to meet, who to send a film to, and where a newcomer starts.
/// The server decides the order. Nothing here is a score, and nothing is shown as one.

public struct PersonRef: Codable, Hashable, Identifiable, Sendable {
    public let id: Int
    public let username: String
    public init(id: Int, username: String) { self.id = id; self.username = username }
}

/// What two people have in common on one film.
public struct SharedFilm: Codable, Hashable, Sendable {
    public let film: Film
    /// Words both chose, strongest first.
    public let feelings: [Feeling]
    public let ownResponseId: Int?
    public let theirResponseId: Int?
    public let ownEnjoyment: Enjoyment?
    public let theirEnjoyment: Enjoyment?
    /// Films both have responded to. Present on a person, absent on a film's path.
    public let count: Int?

    /// "You both felt tension and wonder after Whiplash."
    public var sentence: String {
        if !feelings.isEmpty { return "You both felt \(Phrase.listed(feelings.map { $0.title.lowercased() })) after \(film.title)." }
        if let own = ownEnjoyment, own == theirEnjoyment {
            switch own {
            case .loved: return "You both loved \(film.title)."
            case .liked: return "You both liked \(film.title)."
            case .notForMe: return "Neither of you took to \(film.title)."
            case .mixed: break
            }
        }
        return "You both wrote about \(film.title)."
    }
}

/// Why a film, or a person, reaches you. Decoded by `kind`; a kind this build does not know is kept as `.other` and says nothing.
public enum PathReason: Decodable, Hashable, Sendable {
    /// A film both of you responded to.
    case shared(SharedFilm)
    /// A film they sent you, or you kept through them, that you then enjoyed.
    case landed(film: Film, enjoyment: Enjoyment)
    /// A film you sent them that they enjoyed.
    case returned(film: Film, enjoyment: Enjoyment)
    /// You follow them.
    case following
    /// Someone you follow follows them.
    case friend(through: [PersonRef])
    case other

    private enum Keys: String, CodingKey { case kind, film, enjoyment, through }
    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: Keys.self)
        switch try values.decode(String.self, forKey: .kind) {
        case "shared": self = .shared(try SharedFilm(from: decoder))
        case "landed": self = .landed(film: try values.decode(Film.self, forKey: .film), enjoyment: try values.decode(Enjoyment.self, forKey: .enjoyment))
        case "returned": self = .returned(film: try values.decode(Film.self, forKey: .film), enjoyment: try values.decode(Enjoyment.self, forKey: .enjoyment))
        case "following": self = .following
        case "friend": self = .friend(through: try values.decodeIfPresent([PersonRef].self, forKey: .through) ?? [])
        default: self = .other
        }
    }

    /// The reason as one sentence, or nil when none is needed: following someone explains itself.
    public func sentence(person: String) -> String? {
        switch self {
        case .shared(let shared): return shared.sentence
        case .landed(let film, let enjoyment): return "You \(Phrase.enjoyed(enjoyment)) \(film.title), which came from \(person)."
        case .returned(let film, let enjoyment): return "\(Phrase.enjoyed(enjoyment).capitalized) \(film.title) when you sent it."
        case .friend(let through):
            guard !through.isEmpty else { return nil }
            return "\(Phrase.listed(through.prefix(2).map(\.username), more: through.count - 2)) \(through.count == 1 ? "follows" : "follow") \(person)."
        case .following, .other: return nil
        }
    }
    /// The film a reason points at, when it has one.
    public var film: Film? {
        switch self {
        case .shared(let shared): shared.film
        case .landed(let film, _), .returned(let film, _): film
        case .following, .friend, .other: nil
        }
    }
}

public struct PathResponse: Decodable, Hashable, Sendable {
    public let id: Int
    public let note: String
    public let enjoyment: Enjoyment?
    public let feelings: [Feeling]
}

/// One person a film reaches you through.
public struct FilmPath: Decodable, Hashable, Identifiable, Sendable {
    public let person: PersonRef
    public let response: PathResponse
    public let reason: PathReason
    public var id: Int { response.id }
    /// "clara loved it"
    public var lead: String { "\(person.username) \(Phrase.madeOfIt(response.enjoyment))" }
}

/// A film that reaches you through people.
public struct FilmForYou: Decodable, Hashable, Identifiable, Sendable {
    public let film: Film
    /// Strongest first. Never empty.
    public let paths: [FilmPath]
    /// Further people beyond those in `paths`.
    public let more: Int
    /// Sources who said it was not for them.
    public let against: [PersonRef]
    public var id: Int { film.id }
    /// "Also mina, elena and 2 more." Nil when the lead is the only voice.
    public var also: String? {
        let names = paths.dropFirst().map(\.person.username)
        guard !names.isEmpty || more > 0 else { return nil }
        return "Also \(Phrase.listed(names, more: more))."
    }
    /// "Not for tariq."
    public var notFor: String? { against.isEmpty ? nil : "Not for \(Phrase.listed(against.map(\.username)))." }
}

public struct FilmsForYou: Decodable, Sendable {
    public let films: [FilmForYou]
    public let nextOffset: Int?
    public let total: Int
    /// False when there is nobody to go through yet.
    public let connected: Bool
    /// Films the viewer has responded to.
    public let diary: Int
}

public struct LatestResponse: Decodable, Hashable, Sendable {
    public let responseId: Int
    public let film: Film
    public let enjoyment: Enjoyment?
}

/// Someone you do not follow and have a reason to.
public struct Introduction: Decodable, Hashable, Identifiable, Sendable {
    public let id: Int
    public let username: String
    public let bio: String
    public let followsYou: Bool
    public let shared: SharedFilm?
    public let mutuals: [PersonRef]
    public let latest: LatestResponse?
    /// Every reason, most concrete first, as sentences.
    public var reasons: [String] {
        var out: [String] = []
        if let shared { out.append(shared.sentence) }
        if !mutuals.isEmpty { out.append("\(Phrase.listed(mutuals.prefix(2).map(\.username), more: mutuals.count - 2)) \(mutuals.count == 1 ? "follows" : "follow") them.") }
        if followsYou { out.append("Follows you.") }
        return out
    }
}
public struct Introductions: Decodable, Sendable { public let people: [Introduction] }

/// A follower a film might suit, with the reason when there is one.
public struct Recipient: Decodable, Hashable, Identifiable, Sendable {
    public let id: Int
    public let username: String
    public let bio: String
    public let reason: PathReason?
    public var why: String? {
        switch reason {
        case .returned(let film, let enjoyment): "\(Phrase.enjoyed(enjoyment).capitalized) \(film.title) when you sent it."
        case .shared(let shared): shared.sentence
        default: nil
        }
    }
}
public struct Recipients: Decodable, Sendable {
    public let people: [Recipient]
    /// Followers who have already written about the film in public.
    public let wrote: [PersonRef]
}

public struct StarterFilms: Decodable, Sendable { public let films: [Film] }
public struct FilmVoices: Decodable, Sendable {
    public let voices: [FilmPath]
    /// "hiro loved it. ananya and chloe liked it. tariq had mixed feelings."
    public var sentence: String {
        let order: [(Enjoyment?, String)] = [(.loved, "loved it"), (.liked, "liked it"), (.mixed, "had mixed feelings"), (.notForMe, "did not take to it"), (nil, "wrote about it")]
        return order.compactMap { verdict, words in
            let names = voices.filter { $0.response.enjoyment == verdict }.map(\.person.username)
            return names.isEmpty ? nil : "\(Phrase.listed(Array(names.prefix(3)), more: names.count - 3)) \(words)."
        }.joined(separator: " ")
    }
}

public struct LandedPick: Decodable, Hashable, Sendable { public let film: Film; public let enjoyment: Enjoyment }
/// What connects you to one person.
public struct Tie: Decodable, Sendable {
    public let shared: SharedFilm?
    public let mutuals: [PersonRef]
    public let landed: LandedPick?
    public let returned: LandedPick?
    /// Most concrete first: their pick that landed, a shared film, your pick that landed with them, friends in common.
    public func sentences(person: String) -> [String] {
        var out: [String] = []
        if let landed { out.append("You \(Phrase.enjoyed(landed.enjoyment)) \(landed.film.title), which came from \(person).") }
        if let shared { out.append(shared.sentence) }
        if let returned { out.append("\(person) \(Phrase.enjoyed(returned.enjoyment)) \(returned.film.title) when you sent it.") }
        if !mutuals.isEmpty { out.append("\(Phrase.listed(mutuals.prefix(2).map(\.username), more: mutuals.count - 2)) \(mutuals.count == 1 ? "follows" : "follow") them.") }
        return out
    }
}

/// Small pieces of sentence shared by every screen, so the phone and the web say the same thing.
public enum Phrase {
    /// "a", "a and b", "a, b and c", with "and 2 more" when there are others.
    public static func listed<S: Sequence>(_ words: S, more: Int = 0) -> String where S.Element == String {
        var all = Array(words)
        if more > 0 { all.append("\(more) more") }
        guard all.count > 1 else { return all.first ?? "" }
        return "\(all.dropLast().joined(separator: ", ")) and \(all[all.count - 1])"
    }
    public static func enjoyed(_ enjoyment: Enjoyment) -> String { enjoyment == .loved ? "loved" : "liked" }
    /// What a person made of a film, as the end of a sentence that starts with their name.
    public static func madeOfIt(_ enjoyment: Enjoyment?) -> String {
        switch enjoyment {
        case .loved: "loved it"; case .liked: "liked it"; case .mixed: "was mixed on it"
        case .notForMe: "did not take to it"; case nil: "wrote about it"
        }
    }
}
