import SwiftUI
import MoodieCore

struct PathsRoute: Hashable {}

/// A film that reaches you through people: who loved it, their words, what you have in common with them.
/// "Not for me" sets it aside where it stands and can be taken back.
struct PathCard: View {
    @Environment(AppState.self) private var state
    let item: FilmForYou
    /// Where the card is shown and how far down, for people who agreed to measuring.
    var surface: UsageEvent.Surface = .home
    var position = 0
    @State private var aside = false
    @State private var shown = false
    @State private var busy = false
    private var lead: FilmPath { item.paths[0] }
    var body: some View {
        if item.paths.isEmpty {
            EmptyView()
        } else if aside {
            HStack(alignment: .firstTextBaseline) {
                Text("\(item.film.title) will not be offered again.").font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                Spacer(minLength: 8)
                Button("Undo") { Task { await set(hidden: false) } }.font(.text(.subheadline, weight: .medium)).frame(minHeight: 44).disabled(busy)
            }
        } else {
            HStack(alignment: .top, spacing: 16) {
                NavigationLink(value: item.film) { Poster(path: item.film.posterPath, width: 62, title: item.film.title) }
                    .buttonStyle(.plain).accessibilityLabel("Open \(item.film.title)")
                VStack(alignment: .leading, spacing: 8) {
                    NavigationLink(value: item.film) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.film.title).font(.display(.title3)).fixedSize(horizontal: false, vertical: true)
                            if !item.film.year.isEmpty { Text(item.film.year).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary) }
                        }.frame(maxWidth: .infinity, alignment: .leading)
                    }.buttonStyle(.plain)
                    NavigationLink(value: MemberRoute(username: lead.person.username)) {
                        HStack(spacing: 8) {
                            Avatar(name: lead.person.username, size: 22)
                            Text(lead.lead).font(.text(.subheadline, weight: .medium)).fixedSize(horizontal: false, vertical: true)
                        }.frame(minHeight: 30, alignment: .leading)
                    }.buttonStyle(.plain)
                    if !lead.response.feelings.isEmpty {
                        Text(lead.response.feelings.map(\.title).joined(separator: " · ")).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary)
                    }
                    if !lead.response.note.isEmpty {
                        NavigationLink(value: ActivityResponseRoute(id: lead.response.id)) {
                            Text(lead.response.note).font(.words(.body)).lineSpacing(3).lineLimit(3).frame(maxWidth: .infinity, alignment: .leading)
                        }.buttonStyle(.plain)
                    }
                    if let why = lead.reason.sentence(person: lead.person.username) {
                        Text(why).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    if let also = item.also { Text(also).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary) }
                    if let notFor = item.notFor { Text(notFor).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary) }
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 16) { actions }
                        VStack(alignment: .leading, spacing: 0) { actions }
                    }
                }
            }.accessibilityElement(children: .contain).accessibilityIdentifier("path-\(item.film.id)")
                .onAppear {
                    guard !shown else { return }
                    shown = true; state.log(.pathShown(on: surface, reason: lead.reason.usage, position: position))
                }
        }
    }
    @ViewBuilder private var actions: some View {
        KeepRecommendationButton(sourceEntryId: lead.response.id, compact: true)
        // Keep it, or say it is not for you. Someone who has seen it writes about it from the film's own page.
        Button("Not for me") { Task { await set(hidden: true) } }.font(.text(.subheadline)).frame(minHeight: 44).disabled(busy)
            .accessibilityLabel("\(item.film.title) is not for me")
    }
    private func set(hidden: Bool) async {
        guard !busy else { return }
        busy = true; defer { busy = false }
        do {
            try await state.api.mutate("discovery/for-you/\(item.film.id)/hidden", method: hidden ? "PUT" : "DELETE", body: EmptyBody())
            aside = hidden
            state.log(.pathActed(hidden ? .setAside : .offeredAgain, on: surface, reason: lead.reason.usage, position: position))
        } catch { state.handle(error) }
    }
}

/// Every film through people, a page at a time.
struct PathsView: View {
    @Environment(AppState.self) private var state
    @State private var films: [FilmForYou] = []
    @State private var next: Int?
    @State private var connected = true
    @State private var loading = false
    @State private var loaded = false
    @State private var error: String?
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 28) {
                ForEach(Array(films.enumerated()), id: \.element.id) { index, item in PathCard(item: item, surface: .list, position: index) }
                if loading && films.isEmpty { ProgressView().frame(maxWidth: .infinity).padding(24) }
                if let error { InlineError(message: error) { Task { await load(reset: true) } } }
                if loaded && films.isEmpty && error == nil {
                    Text(connected ? "Nothing new through the people you know." : "Films reach you here through people: the ones you follow, and the ones who felt the way you did about a film.")
                        .font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                    StarterFilmsSection()
                    // When no film has come through anyone yet, the people worth meeting are the next step.
                    IntroductionsSection(limit: 4)
                }
                if next != nil { Button("More films") { Task { await load(reset: false) } }.frame(maxWidth: .infinity).frame(minHeight: 44).disabled(loading) }
                if loaded { SetAsideSection() }
            }.padding(.horizontal, 20).padding(.vertical, 16).frame(maxWidth: 680).frame(maxWidth: .infinity)
        }.moodieScreen().navigationTitle("Through people").navigationBarTitleDisplayMode(.inline)
            .refreshable { await load(reset: true) }.task { if !loaded { await load(reset: true) } }
    }
    private func load(reset: Bool) async {
        guard !loading else { return }
        loading = true; error = nil; defer { loading = false }
        do {
            var query = ["limit": "12"]
            if !reset, let next { query["offset"] = String(next) }
            let page: FilmsForYou = try await state.api.get("discovery/for-you", query: query)
            let known = reset ? Set<Int>() : Set(films.map(\.id))
            films = (reset ? [] : films) + page.films.filter { !known.contains($0.id) }
            next = page.nextOffset; connected = page.connected; loaded = true
        } catch { if !(error is CancellationError) { self.error = "Films couldn’t be loaded." } }
    }
}

/// Films the person said were not for them. Shown only when asked for, and any one can be offered again.
struct SetAsideSection: View {
    @Environment(AppState.self) private var state
    @State private var open = false
    @State private var films: [Film]?
    @State private var busy = false
    @State private var error: String?
    var body: some View {
        DisclosureGroup(isExpanded: $open) {
            VStack(alignment: .leading, spacing: 4) {
                if let error { InlineError(message: error) { Task { await load() } } }
                if busy && films == nil { ProgressView().frame(maxWidth: .infinity).padding(12) }
                if let films, films.isEmpty { Text("None.").font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary).frame(minHeight: 44) }
                ForEach(films ?? []) { film in
                    HStack {
                        NavigationLink(value: film) { Text(film.title).font(.display(.headline)).multilineTextAlignment(.leading) }.buttonStyle(.plain)
                        if !film.year.isEmpty { Text(film.year).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary) }
                        Spacer()
                        Button("Offer again") { Task { await restore(film) } }.font(.text(.subheadline, weight: .medium)).frame(minHeight: 44).disabled(busy)
                            .accessibilityLabel("Offer \(film.title) again")
                    }
                }
            }.padding(.top, 6)
        } label: { Text("Films you set aside").font(.text(.subheadline, weight: .medium)).frame(minHeight: 44) }
            .tint(MoodieTheme.secondary).accessibilityIdentifier("set-aside")
            .onChange(of: open) { _, now in if now && films == nil { Task { await load() } } }
    }
    private func load() async {
        guard !busy else { return }
        busy = true; error = nil; defer { busy = false }
        do { let found: StarterFilms = try await state.api.get("discovery/for-you/hidden"); films = found.films }
        catch { if !(error is CancellationError) { self.error = "These films couldn’t be loaded." } }
    }
    private func restore(_ film: Film) async {
        guard !busy else { return }
        busy = true; defer { busy = false }
        do {
            try await state.api.mutate("discovery/for-you/\(film.id)/hidden", method: "DELETE", body: EmptyBody())
            films = films?.filter { $0.id != film.id }
            state.log(.pathActed(.offeredAgain, on: .list, reason: .none))
        } catch { state.handle(error) }
    }
}

/// People to meet, each with the reason, and Follow in place. Shows nothing when there is nobody to introduce.
struct IntroductionsSection: View {
    @Environment(AppState.self) private var state
    var limit = 3
    @State private var people: [Introduction] = []
    @State private var followed = Set<Int>()
    @State private var busy: Int?
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !people.isEmpty {
                Text("People to meet").font(.display(.title2))
                ForEach(people) { person in
                    HStack(alignment: .top, spacing: 12) {
                        NavigationLink(value: MemberRoute(username: person.username)) { Avatar(name: person.username, size: 34) }
                            .buttonStyle(.plain).accessibilityLabel("Open \(person.username)’s profile")
                        VStack(alignment: .leading, spacing: 3) {
                            NavigationLink(value: MemberRoute(username: person.username)) { Text(person.username).font(.text(.headline)) }.buttonStyle(.plain)
                            Text(person.reasons.joined(separator: " ")).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }.frame(maxWidth: .infinity, alignment: .leading)
                        Button(followed.contains(person.id) ? "Following" : "Follow") { Task { await toggle(person) } }
                            .font(.text(.caption, weight: .medium)).padding(.horizontal, 12).frame(minHeight: 44)
                            .background(MoodieTheme.ink.opacity(followed.contains(person.id) ? 0.04 : 0.08), in: RoundedRectangle(cornerRadius: 10))
                            .buttonStyle(.plain).disabled(busy != nil)
                            .accessibilityLabel(followed.contains(person.id) ? "Unfollow \(person.username)" : "Follow \(person.username)")
                    }
                }
            }
        }.task(id: state.user?.id) { await load() }
    }
    private func load() async {
        // The first list read stays: following someone does not pull them out from under a finger.
        guard people.isEmpty else { return }
        do { let result: Introductions = try await state.api.get("discovery/introductions", query: ["limit": String(limit)]); people = result.people }
        catch { /* Nobody to introduce is not an error worth a banner on Home. */ }
    }
    private func toggle(_ person: Introduction) async {
        guard busy == nil else { return }
        busy = person.id; defer { busy = nil }
        let following = followed.contains(person.id)
        do {
            try await state.api.mutate("discovery/people/\(person.id)/follow", method: following ? "DELETE" : "POST", body: EmptyBody())
            if following { followed.remove(person.id) } else { followed.insert(person.id) }
        } catch { state.handle(error) }
    }
}

/// Films many people here have written about. Tap one you have seen and say how it was.
/// That short answer is what first connects a person to others. Each answer is saved as it is given.
struct StarterFilmsSection: View {
    @Environment(AppState.self) private var state
    var limit = 12
    @State private var films: [Film] = []
    @State private var answers: [Int: Enjoyment] = [:]
    @State private var entries: [Int: Int] = [:]
    @State private var asking: Film?
    @State private var everyone = true
    @State private var busy = false
    private let columns = [GridItem(.adaptive(minimum: 96), spacing: 12, alignment: .top)]
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !films.isEmpty {
                Text("Seen any of these?").font(.display(.title2))
                Text("Tap a film and say how it was.").font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                LazyVGrid(columns: columns, alignment: .leading, spacing: 16) {
                    ForEach(films) { film in
                        Button { asking = film } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                Poster(path: film.posterPath, width: 96, title: film.title)
                                    .opacity(answers[film.id] == nil ? 1 : 0.3)
                                    .overlay {
                                        if let given = answers[film.id] {
                                            Text(given.title).font(.display(.headline)).multilineTextAlignment(.center)
                                                .rotationEffect(.degrees(-7)).padding(6)
                                        }
                                    }
                                Text(film.title).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary).lineLimit(2)
                            }.frame(width: 96, alignment: .leading)
                        }.buttonStyle(.plain).disabled(busy)
                            .accessibilityLabel(answers[film.id].map { "\(film.title): \($0.title). Change" } ?? "I have seen \(film.title)")
                            .accessibilityIdentifier("starter-\(film.id)")
                    }
                }
                Picker("Who can see these answers", selection: $everyone) {
                    Text("Everyone").tag(true); Text("Only me").tag(false)
                }.pickerStyle(.segmented).disabled(busy)
                Text("Who can see these answers").font(.text(.caption)).foregroundStyle(MoodieTheme.secondary)
            }
        }
        .task(id: state.user?.id) { await load() }
        .confirmationDialog(asking.map { "How was \($0.title)?" } ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), titleVisibility: .visible) {
            ForEach(Enjoyment.allCases) { verdict in
                Button(verdict.title) { if let film = asking { Task { await answer(film, verdict) } } }
            }
            Button("Cancel", role: .cancel) { asking = nil }
        }
    }
    private func load() async {
        guard films.isEmpty else { return }
        do { let result: StarterFilms = try await state.api.get("discovery/starter", query: ["limit": String(limit)]); films = result.films }
        catch { /* The rest of the screen stands without it. */ }
    }
    private func answer(_ film: Film, _ verdict: Enjoyment) async {
        guard !busy else { return }
        busy = true; defer { busy = false }
        do {
            if let id = entries[film.id] {
                let _: ResponseResult = try await state.api.send("diary/\(id)", method: "PATCH", body: ["enjoyment": verdict.rawValue])
            } else {
                var draft = ResponseDraft(film: film)
                draft.enjoyment = verdict; draft.visibility = everyone ? "public" : "private"
                guard let input = draft.input else { return }
                let result: ResponseResult = try await state.api.send("diary", body: input)
                entries[film.id] = result.entry.id
            }
            answers[film.id] = verdict; state.revision += 1
        } catch { state.handle(error) }
    }
}

/// On a film's page: what the people you have something in common with made of it.
struct FilmVoicesLine: View {
    @Environment(AppState.self) private var state
    let filmId: Int
    @State private var voices: FilmVoices?
    var body: some View {
        Group {
            if let voices, !voices.voices.isEmpty {
                HStack(alignment: .top, spacing: 10) {
                    HStack(spacing: -6) { ForEach(voices.voices.prefix(4)) { voice in Avatar(name: voice.person.username, size: 22) } }
                    Text(voices.sentence).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true)
                }.accessibilityElement(children: .combine)
            }
        }.task(id: "\(filmId)-\(state.revision)") {
            do { voices = try await state.api.get("discovery/films/\(filmId)/voices") } catch { voices = nil }
        }
    }
}

/// On a person's page: what connects you to them, most concrete first.
struct TieLines: View {
    @Environment(AppState.self) private var state
    let username: String
    @State private var tie: Tie?
    var body: some View {
        Group {
            if let tie, !tie.sentences(person: username).isEmpty {
                Text(tie.sentences(person: username).joined(separator: " ")).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }.task(id: username) {
            do { tie = try await state.api.get("discovery/people/\(username)/tie") } catch { tie = nil }
        }
    }
}

/// After a film someone enjoyed: the followers it might suit, each one tap from a note to them.
struct PassItOnSection: View {
    @Environment(AppState.self) private var state
    let film: Film
    var sourceEntryId: Int?
    var compose: (SuggestionComposerRequest) -> Void
    @State private var people: [Recipient] = []
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !people.isEmpty {
                Text("Who might like it?").font(.text(.headline))
                ForEach(people) { person in
                    Button { compose(SuggestionComposerRequest(film: film, recipient: Member(id: person.id, username: person.username, bio: person.bio), sourceEntryId: sourceEntryId)) } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Avatar(name: person.username, size: 30)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(person.username).font(.text(.subheadline, weight: .semibold))
                                if let why = person.why { Text(why).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true) }
                            }.frame(maxWidth: .infinity, alignment: .leading)
                            Image(systemName: "paperplane").font(.text(.caption)).foregroundStyle(MoodieTheme.secondary).padding(.top, 4)
                        }.frame(minHeight: 44).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityLabel("Recommend \(film.title) to \(person.username)")
                }
            }
        }.task(id: film.id) {
            do {
                let result: Recipients = try await state.api.get("discovery/recipients", query: ["movieId": String(film.id)])
                people = Array(result.people.filter { $0.why != nil }.prefix(3))
            } catch { people = [] }
        }
    }
}
