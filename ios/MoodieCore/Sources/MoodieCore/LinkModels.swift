import Foundation

/// A recommendation as a link: one film and the sender's words, for someone who is not on Moodie yet.
/// Whoever is given it reads the sender's name, the film and the reason, with or without an account.

public struct LinkInput: Encodable, Sendable {
    public let movieId: Int
    public let reason: String
    public init(movieId: Int, reason: String) { self.movieId = movieId; self.reason = reason }
}
/// A link just made. The address is in this answer only: the server keeps a hash of it.
public struct NewLink: Decodable, Sendable {
    public let id: Int
    public let token: String
    /// The path of the page that reads the link, to be put after the site's address.
    public let path: String
    public let film: Film
    public let reason: String
    public let expiresAt: String
}
public struct NewLinkResult: Decodable, Sendable { public let link: NewLink }

public enum LinkState: String, Decodable, Sendable {
    case open, takenBack = "taken_back", expired
    /// A state this version does not know reads as closed.
    public init(from decoder: Decoder) throws { self = LinkState(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .expired }
    public var title: String { self == .open ? "Open" : self == .takenBack ? "Taken back" : "Expired" }
}
/// A link the person made, with what came of it. Never who read it.
public struct OwnLink: Decodable, Identifiable, Sendable {
    public let id: Int
    public let film: Film
    public let reason: String
    public let createdAt: String
    public let expiresAt: String
    public let state: LinkState
    public let opened: Int
    public let accepted: Int
    /// "2 readings · 1 person kept it"
    public var outcome: String {
        "\(opened) \(opened == 1 ? "reading" : "readings") · \(accepted) \(accepted == 1 ? "person kept it" : "people kept it")"
    }
}
public struct OwnLinks: Decodable, Sendable { public let links: [OwnLink] }

public enum LinkAddress {
    /// The whole address of a link: the site the API belongs to, then the link's path.
    /// The API lives under the site ("https://moodie.example/api"), so the site is its origin.
    public static func url(api: URL, path: String) -> URL? {
        guard path.hasPrefix("/r/"), !path.contains(".."), !path.contains("?"), !path.contains("#"),
              var parts = URLComponents(url: api, resolvingAgainstBaseURL: false), parts.host != nil else { return nil }
        parts.path = path; parts.query = nil; parts.fragment = nil
        return parts.url
    }
}
