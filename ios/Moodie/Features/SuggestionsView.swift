import SwiftUI
import MoodieCore

struct SuggestionsView: View {
    @Environment(AppState.self) private var state
    var personId: Int?
    var personName: String?
    @State private var box = "received"
    @State private var query = ""
    @State private var items: [FilmSuggestion] = []
    @State private var offset: Int?
    @State private var loading = false
    @State private var error: String?
    private var key: String { "\(box)-\(query)-\(state.revision)" }
    private var boxTitle: String { box == "sent" ? "From you" : box == "reminders" ? "Reminders" : box == "archived" ? "Archived" : "For you" }
    var body: some View {
        List {
            ForEach(items) { item in
                NavigationLink(value: SuggestionRoute(id: item.id)) { SuggestionRow(suggestion: item) }
                    .listRowBackground(Color.clear).accessibilityIdentifier("suggestion-\(item.id)")
            }
            if let offset { Button("More recommendations") { Task { await load(offset: offset) } }.disabled(loading).listRowBackground(Color.clear) }
            // Films sent as a link, for people who are not on Moodie yet, live beside the ones sent to followers.
            if box == "sent" && query.isEmpty && personId == nil {
                NavigationLink(value: LinksRoute()) { Text("Links you made").font(.text(.subheadline, weight: .medium)).frame(minHeight: 44) }
                    .listRowBackground(Color.clear).accessibilityIdentifier("open-links")
            }
            if loading { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear) }
            if let error { InlineError(message: error) { Task { await load() } }.listRowBackground(Color.clear) }
            if !loading && error == nil && items.isEmpty {
                ContentUnavailableView {
                    Label(query.isEmpty ? (box == "sent" ? "A film made you think of someone?" : box == "archived" ? "Nothing set aside" : box == "reminders" ? "No reminders" : "A film, with someone behind it") : "No matching recommendations", systemImage: "text.bubble")
                } description: {
                    Text(query.isEmpty ? (box == "sent" ? "Recommend a film with a reason just for them. Their reply will come back here." : box == "archived" ? "Set a recommendation aside whenever you like. You can return to it here." : box == "reminders" ? "Ask to be reminded of a recommendation from its own page." : "Recommendations people send you and films you keep through their responses live here, with the reason you wanted to watch.") : "Search a title, person, or reason.")
                } actions: {
                    if box == "sent" { RecommendFilmButton() }
                    else if box == "received" { Button("Explore people") { state.selectedTab = .people } }
                }.listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
        }.listStyle(.plain).scrollContentBackground(.hidden).moodieScreen()
            .navigationTitle(personName.map { "You & \($0)" } ?? "Recommendations")
            .navigationBarTitleDisplayMode(.inline).searchable(text: $query, prompt: "Title, person, or reason")
            .toolbar { ToolbarItemGroup(placement: .topBarTrailing) {
                // Which recommendations are shown is a filter, for someone who wants one. Not tabs, and no counts.
                Menu {
                    Picker("Show", selection: $box) {
                        Text("For you").tag("received")
                        Text("From you").tag("sent")
                        Text("Reminders").tag("reminders")
                        Text("Archived").tag("archived")
                    }
                } label: { Label("Show: \(boxTitle)", systemImage: "line.3.horizontal.decrease").labelStyle(.iconOnly) }
                    .accessibilityIdentifier("recommendations-show")
                RecommendFilmButton(iconOnly: true)
            } }
            .task(id: key) { await load() }.refreshable { await load() }
    }
    private func load(offset: Int = 0) async {
        let current = key
        loading = true; error = nil
        defer { if current == key { loading = false } }
        do {
            if offset == 0 { try await Task.sleep(for: .milliseconds(200)) }
            var params = ["box": box, "q": query, "offset": String(offset)]
            if let personId { params["personId"] = String(personId) }
            let page: SuggestionsPage = try await state.api.get("suggestions", query: params)
            try Task.checkCancellation(); guard current == key else { return }
            if offset == 0 { items = page.suggestions }
            else { let ids = Set(items.map(\.id)); items += page.suggestions.filter { !ids.contains($0.id) } }
            self.offset = page.nextOffset
        } catch { if !Task.isCancelled && current == key { self.error = error.localizedDescription } }
    }
}

struct SuggestionRow: View {
    @Environment(AppState.self) private var state
    let suggestion: FilmSuggestion
    private var received: Bool { suggestion.recipientId == state.user?.id }
    var body: some View {
        HStack(alignment: .top, spacing: 18) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 7) {
                    Avatar(name: received ? suggestion.senderUsername : suggestion.recipientUsername, size: 24)
                    Text(received ? (suggestion.origin == "sent" ? "From \(suggestion.senderUsername)" : "Through \(suggestion.senderUsername)") : "For \(suggestion.recipientUsername)")
                        .font(.text(.caption, weight: .medium)).foregroundStyle(MoodieTheme.secondary)
                }
                Text(suggestion.title).font(.display(.title2)).fixedSize(horizontal: false, vertical: true)
                Text(suggestion.context).font(.text(.subheadline)).lineSpacing(3).lineLimit(3)
                if let reply = suggestion.reply {
                    HStack(spacing: 5) {
                        Image(systemName: "bubble.left.and.bubble.right").font(.text(.caption2))
                        Text("\(received ? "You" : suggestion.recipientUsername): \(reply.enjoyment.title.lowercased())")
                    }.font(.text(.caption)).foregroundStyle(MoodieTheme.secondary)
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
            Poster(path: suggestion.posterPath, width: 64, title: suggestion.title).padding(.top, 3)
        }.foregroundStyle(MoodieTheme.ink).padding(.vertical, 10)
    }
}

struct KeepRecommendationButton: View {
    @Environment(AppState.self) private var state
    let sourceEntryId: Int
    var compact = false
    private var keptId: Int? { state.keptRecommendations[sourceEntryId] }
    @State private var busy = false
    var body: some View {
        if let keptId {
            NavigationLink(value: SuggestionRoute(id: keptId)) {
                Label(compact ? "Saved" : "Recommendation saved", systemImage: "bookmark.fill")
                    .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
            }.font(.text(.subheadline))
                .accessibilityLabel("Open saved recommendation")
        } else {
            Button { Task { await keep() } } label: {
                Label(compact ? "Keep" : "Keep recommendation", systemImage: "bookmark")
                    .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
            }.font(.text(.subheadline)).disabled(busy)
                .accessibilityLabel("Keep recommendation")
                .accessibilityIdentifier("keep-recommendation-\(sourceEntryId)")
        }
    }
    private func keep() async {
        busy = true; defer { busy = false }
        do {
            let result: SuggestionResult = try await state.api.send("suggestions", body: SuggestionInput(sourceEntryId: sourceEntryId))
            state.keptRecommendations[sourceEntryId] = result.suggestion.id; await state.refreshSaved(); state.revision += 1
        } catch { state.handle(error) }
    }
}

/// Embedded on films and responses so attribution remains reachable outside the inbox.
struct SuggestionsForFilm: View {
    @Environment(AppState.self) private var state
    let movieId: Int
    var entryId: Int?
    @State private var items: [FilmSuggestion] = []
    @State private var error: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !items.isEmpty {
                Text(entryId == nil ? "People behind this film" : "How this film found you").font(.text(.headline))
                ForEach(items) { item in
                    NavigationLink(value: SuggestionRoute(id: item.id)) {
                        HStack(alignment: .top, spacing: 12) {
                            Avatar(name: item.senderUsername)
                            VStack(alignment: .leading, spacing: 5) {
                                Text(item.origin == "sent" ? "\(item.senderUsername) recommended this" : "Found through \(item.senderUsername)").font(.text(.subheadline, weight: .medium))
                                Text(item.context).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary).lineLimit(3)
                            }
                        }
                    }.buttonStyle(.plain)
                }
            }
            if let error { InlineError(message: error) { Task { await load() } } }
        }.task(id: "\(movieId)-\(entryId ?? 0)-\(state.revision)") { await load() }
    }
    private func load() async {
        do {
            var params = ["movieId": String(movieId)]
            if let entryId { params["entryId"] = String(entryId) }
            let result: SuggestionsPage = try await state.api.get("suggestions", query: params)
            try Task.checkCancellation(); items = result.suggestions; error = nil
        } catch { if !Task.isCancelled { self.error = "Recommendations couldn’t be loaded. Try again." } }
    }
}

struct LinksRoute: Hashable {}

/// The links the person made: what each is for, what came of it, and a way to take it back. The address itself is not kept.
struct OwnLinksView: View {
    @Environment(AppState.self) private var state
    @State private var links: [OwnLink] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var asking: OwnLink?
    @State private var busy = false
    var body: some View {
        List {
            ForEach(links) { link in
                HStack(alignment: .top, spacing: 14) {
                    Poster(path: link.film.posterPath, width: 48, title: link.film.title)
                    VStack(alignment: .leading, spacing: 5) {
                        Text(link.film.title).font(.display(.headline)).fixedSize(horizontal: false, vertical: true)
                        Text(link.reason).font(.words(.callout)).foregroundStyle(MoodieTheme.secondary).lineLimit(2)
                        Text("\(link.state.title) · \(link.outcome)").font(.text(.caption, weight: link.state == .open ? .medium : .regular)).foregroundStyle(MoodieTheme.secondary)
                        if link.state == .open {
                            Button("Take it back") { asking = link }.font(.text(.subheadline, weight: .medium)).frame(minHeight: 44).disabled(busy)
                                .accessibilityLabel("Take back the link to \(link.film.title)")
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }.listRowBackground(Color.clear)
            }
            if let error { InlineError(message: error) { Task { await load() } }.listRowBackground(Color.clear) }
            if !loaded && error == nil { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear) }
            if loaded && links.isEmpty && error == nil {
                ContentUnavailableView("No links yet", systemImage: "link", description: Text("A link is how a film reaches someone who is not on Moodie. Make one when you recommend a film."))
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
        }.listStyle(.plain).scrollContentBackground(.hidden).moodieScreen()
            .navigationTitle("Links").navigationBarTitleDisplayMode(.inline)
            .task { await load() }.refreshable { await load() }
            .confirmationDialog("Take this link back?", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), titleVisibility: .visible) {
                Button("Take it back", role: .destructive) { if let link = asking { Task { await takeBack(link) } } }
                Button("Keep it open", role: .cancel) { asking = nil }
            } message: { Text("It will open nothing from now on. Anyone who already kept the film through it keeps it.") }
    }
    private func load() async {
        do { let found: OwnLinks = try await state.api.get("links"); links = found.links; error = nil; loaded = true }
        catch { if !(error is CancellationError) { self.error = "Your links couldn’t be loaded." } }
    }
    private func takeBack(_ link: OwnLink) async {
        guard !busy else { return }
        busy = true; defer { busy = false }
        do { try await state.api.mutate("links/\(link.id)", method: "DELETE", body: EmptyBody()); await load() }
        catch { state.handle(error) }
    }
}
