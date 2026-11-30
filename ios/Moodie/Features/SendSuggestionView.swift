import SwiftUI
import MoodieCore

struct RecommendFilmButton: View {
    var title = "Recommend a film"
    var film: Film?
    var recipient: Member?
    var sourceEntryId: Int?
    var iconOnly = false
    @State private var presented = false
    var body: some View {
        Button { presented = true } label: {
            Group {
                if iconOnly { Image(systemName: "paperplane").font(.system(size: 21)) }
                else { Label(title, systemImage: "paperplane") }
            }.frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }.accessibilityLabel(title)
            .sheet(isPresented: $presented) {
                SendSuggestionView(request: SuggestionComposerRequest(film: film, recipient: recipient, sourceEntryId: sourceEntryId))
            }
    }
}

struct SendSuggestionView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let request: SuggestionComposerRequest
    @State private var film: Film?
    @State private var recipient: Member?
    @State private var reason = ""
    @State private var chooseFilm = false
    @State private var choosePerson = false
    @State private var discard = false
    @State private var busy = false
    @State private var error: String?
    @State private var sent: FilmSuggestion?
    /// For someone who is not on Moodie yet: the same film and words, as a link to hand to them.
    @State private var link: MadeLink?
    private var written: Bool { film != nil && !reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && reason.count <= 1000 }
    private var valid: Bool { film != nil && recipient != nil && !reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && reason.count <= 1000 }
    var body: some View {
        NavigationStack {
            if let link {
                LinkMadeView(link: link) { dismiss() }
            } else if let sent {
                VStack(alignment: .leading, spacing: 24) {
                    PageHeading(title: "A film for \(sent.recipientUsername)", subtitle: sent.reason == reason.trimmingCharacters(in: .whitespacesAndNewlines) ? "Your recommendation is sent." : "You’ve already recommended this film. Your original note is below.")
                    FilmRow(film: sent.film)
                    Text(sent.reason).font(.words(.body))
                    NavigationLink("Open your recommendation", value: SuggestionRoute(id: sent.id)).buttonStyle(.borderedProminent)
                    Spacer()
                }.padding(24).moodieScreen().navigationTitle("Sent").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
                    .appDestinations().accessibilityIdentifier("suggestion-sent")
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 28) {
                        if let film {
                            HStack(alignment: .center, spacing: 18) {
                                Poster(path: film.posterPath, width: 78, title: film.title)
                                VStack(alignment: .leading, spacing: 8) {
                                    Text(film.title).font(.display(.title2))
                                    Text(film.year).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary)
                                    Button("Change film") { chooseFilm = true }.font(.text(.subheadline)).frame(minHeight: 44)
                                }
                                Spacer(minLength: 0)
                            }
                        } else {
                            Button("Choose a film", systemImage: "magnifyingglass") { chooseFilm = true }.buttonStyle(MoodieActionStyle(primary: false))
                        }
                        Divider()
                        HStack(spacing: 12) {
                            Text("To").font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                            if let recipient {
                                Avatar(name: recipient.username, size: 30)
                                Button { choosePerson = true } label: {
                                    HStack { Text(recipient.username).fontWeight(.medium); Image(systemName: "chevron.down").font(.text(.caption2)) }
                                }.tint(MoodieTheme.ink).frame(minHeight: 44).accessibilityLabel("Choose someone else")
                            } else { Button("Who is this for?") { choosePerson = true }.frame(minHeight: 44) }
                            Spacer()
                        }
                        WritingSection(title: "Why this film, for them?") {
                            TextField("Thought of you because…", text: $reason, axis: .vertical).lineLimit(6...12)
                                .font(.text(.body)).lineSpacing(5).padding(18)
                                .background(MoodieTheme.surface, in: RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(MoodieTheme.rule, lineWidth: 0.6))
                                .accessibilityIdentifier("suggestion-reason")
                            HStack {
                                Text("A note between you two.")
                                Spacer()
                                if reason.count > 900 { Text("\(reason.count)/1,000").foregroundStyle(reason.count > 1000 ? .red : MoodieTheme.secondary) }
                            }.font(.text(.caption)).foregroundStyle(MoodieTheme.secondary)
                        }
                        if let error { InlineError(message: error) }
                        VStack(alignment: .leading, spacing: 6) {
                            Button("Not on Moodie yet? Send it as a link") { Task { await makeLink() } }
                                .font(.text(.subheadline, weight: .medium)).frame(minHeight: 44).disabled(!written || busy)
                                .accessibilityIdentifier("suggestion-link")
                            Text("Anyone you give the link to can read your name, the film and these words, without an account.")
                                .font(.text(.caption)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true)
                        }
                    }.padding(24).frame(maxWidth: 620).frame(maxWidth: .infinity)
                }.disabled(busy).moodieScreen().scrollDismissesKeyboard(.interactively)
                    .navigationTitle("Recommend a film").navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { if reason.isEmpty { dismiss() } else { discard = true } }.disabled(busy) }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Send") { Task { await send() } }.bold().disabled(!valid || busy).accessibilityIdentifier("send-suggestion")
                        }
                    }.interactiveDismissDisabled(!reason.isEmpty || busy)
                    .confirmationDialog("Discard this recommendation?", isPresented: $discard, titleVisibility: .visible) {
                        Button("Discard", role: .destructive) { dismiss() }; Button("Keep writing", role: .cancel) { }
                    }
                    .sheet(isPresented: $chooseFilm) {
                        NavigationStack {
                            SearchView(selectFilm: { film = $0; chooseFilm = false })
                                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { chooseFilm = false } } }
                        }
                    }
                    .sheet(isPresented: $choosePerson) { SuggestionRecipientPicker(filmId: film?.id) { recipient = $0; choosePerson = false } }
                    .onAppear { if film == nil { film = request.film }; if recipient == nil { recipient = request.recipient } }
            }
        }
    }
    private func makeLink() async {
        guard let film, written, !busy else { return }
        busy = true; error = nil; defer { busy = false }
        do {
            let result: NewLinkResult = try await state.api.send("links", body: LinkInput(movieId: film.id, reason: reason.trimmingCharacters(in: .whitespacesAndNewlines)))
            guard let address = LinkAddress.url(api: state.api.baseURL, path: result.link.path) else { error = "The link was made but its address could not be read."; return }
            link = MadeLink(film: result.link.film, reason: result.link.reason, address: address)
        } catch { self.error = error.localizedDescription }
    }
    private func send() async {
        guard let film, let recipient, valid, !busy else { return }
        busy = true; error = nil; defer { busy = false }
        do {
            let result: SuggestionResult = try await state.api.send("suggestions", body: SuggestionInput(movieId: film.id, recipientId: recipient.id, reason: reason,
                sourceEntryId: film.id == request.film?.id ? request.sourceEntryId : nil))
            sent = result.suggestion; state.revision += 1
        } catch { self.error = error.localizedDescription }
    }
}

struct MadeLink { let film: Film; let reason: String; let address: URL }

/// A link that was just made: what it is, the way to hand it over, and what whoever has it can read.
private struct LinkMadeView: View {
    let link: MadeLink
    var done: () -> Void
    @State private var copied = false
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                PageHeading(title: "A link to \(link.film.title)", subtitle: "Give it to the person it is for.")
                FilmRow(film: link.film)
                Text(link.reason).font(.words(.body)).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 12) {
                    ShareLink(item: link.address, subject: Text(link.film.title), message: Text(link.reason)) {
                        Label("Share the link", systemImage: "square.and.arrow.up")
                    }.buttonStyle(MoodieActionStyle()).accessibilityIdentifier("link-share")
                    Button(copied ? "Copied" : "Copy") { UIPasteboard.general.url = link.address; copied = true }
                        .buttonStyle(MoodieActionStyle(primary: false)).accessibilityIdentifier("link-copy")
                }
                Text("They can read it without an account, and joining puts the film in their recommendations with your words. It opens for 60 days, for up to 25 people. Whoever has it can read your name, the film and your words, and nothing else of yours.")
                    .font(.text(.caption)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true)
            }.padding(24).frame(maxWidth: 620).frame(maxWidth: .infinity)
        }.moodieScreen().navigationTitle("Your link").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done", action: done) } }
            .sensoryFeedback(.success, trigger: copied)
            .accessibilityIdentifier("link-made")
    }
}

struct SuggestionRecipientPicker: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    /// With a film chosen, the followers it suits come first, each with the reason.
    var filmId: Int?
    let select: (Member) -> Void
    @State private var query = ""
    @State private var people: [Member] = []
    @State private var reasons: [Int: String] = [:]
    @State private var wrote: [String] = []
    @State private var loading = false
    @State private var error: String?
    var body: some View {
        NavigationStack {
            List {
                ForEach(people) { person in
                    Button { select(person) } label: {
                        HStack(spacing: 12) {
                            Avatar(name: person.username)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(person.username).foregroundStyle(MoodieTheme.ink)
                                if let why = reasons[person.id] { Text(why).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true) }
                            }
                        }.frame(minHeight: 44)
                    }.listRowBackground(Color.clear).accessibilityIdentifier("recipient-\(person.username)")
                }
                if !wrote.isEmpty && query.isEmpty {
                    Text("\(Phrase.listed(Array(wrote.prefix(3)), more: wrote.count - 3)) \(wrote.count == 1 ? "has" : "have") already written about it.")
                        .font(.text(.caption)).foregroundStyle(MoodieTheme.secondary).listRowBackground(Color.clear)
                }
                if loading { ProgressView() }
                if let error { InlineError(message: error) { Task { await load() } } }
                if !loading && error == nil && people.isEmpty && wrote.isEmpty {
                    ContentUnavailableView("No people to show", systemImage: "person.2", description: Text("People who follow you can receive recommendations. You can also keep a film through any shared response."))
                }
            }.listStyle(.plain).scrollContentBackground(.hidden).moodieScreen()
                .navigationTitle("Choose a person").navigationBarTitleDisplayMode(.inline).searchable(text: $query, prompt: "Find a follower")
                .task(id: query) { await load() }
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
    private func load() async {
        loading = true; error = nil; defer { if !Task.isCancelled { loading = false } }
        do {
            try await Task.sleep(for: .milliseconds(200))
            if let filmId {
                let result: Recipients = try await state.api.get("discovery/recipients", query: ["movieId": String(filmId), "q": query])
                try Task.checkCancellation()
                people = result.people.map { Member(id: $0.id, username: $0.username, bio: $0.bio) }
                reasons = Dictionary(uniqueKeysWithValues: result.people.compactMap { person in person.why.map { (person.id, $0) } })
                wrote = result.wrote.map(\.username)
            } else {
                let result: PeopleResult = try await state.api.get("suggestions/recipients", query: ["q": query])
                try Task.checkCancellation(); people = result.people; reasons = [:]; wrote = []
            }
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}
