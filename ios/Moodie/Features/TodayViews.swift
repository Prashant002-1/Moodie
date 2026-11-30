import SwiftUI
import MoodieCore

struct DailyRoute: Hashable { let day: String }

/// The top of Home: today's question, what is waiting, a memory, and one film through people.
/// One read. Nothing here counts days.
struct TodaySection: View {
    @Environment(AppState.self) private var state
    @State private var today: Today?
    @State private var error: String?
    @State private var answering = false
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            if let today {
                if let tonight = today.tonight { TonightHomeCard(choices: tonight) }
                question(today)
                if !today.waiting.isEmpty {
                    NavigationLink(value: SuggestionsRoute()) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(Phrase.listed(today.waiting.lines).capitalizedSentence + ".").font(.text(.subheadline, weight: .medium))
                                .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                            Image(systemName: "chevron.right").font(.text(.caption2, weight: .semibold)).foregroundStyle(MoodieTheme.secondary)
                        }.frame(minHeight: 44).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityIdentifier("today-waiting")
                }
                if let memory = today.memory { MemoryRow(memory: memory) }
                if today.diary < 4 { StarterFilmsSection() }
                if let film = today.film, !film.paths.isEmpty {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack {
                            Text("Through people").font(.display(.title2))
                            Spacer()
                            NavigationLink("See all", value: PathsRoute()).font(.text(.caption, weight: .medium)).frame(minHeight: 44)
                                .accessibilityIdentifier("open-paths")
                        }
                        PathCard(item: film)
                    }
                }
                // Asked once, after a few films, and never in the way of anything.
                if today.diary >= 3, UsageChoice(state.user?.usageAnalytics) == .unset { UsageAskCard() }
            }
            if let error { InlineError(message: error) { Task { await load() } } }
        }
        .task(id: state.revision) { await load() }
        .sheet(isPresented: $answering) {
            if let today { DailyAnswerSheet(day: today.day, prompt: today.question.prompt) { state.revision += 1 } }
        }
    }
    @ViewBuilder private func question(_ today: Today) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Today’s question").font(.text(.caption, weight: .semibold)).foregroundStyle(MoodieTheme.secondary)
            Text(today.question.prompt).font(.display(.title2)).fixedSize(horizontal: false, vertical: true)
            if let mine = today.question.mine {
                NavigationLink(value: DailyRoute(day: today.day)) {
                    HStack(spacing: 12) {
                        Poster(path: mine.film.posterPath, width: 40, title: mine.film.title)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(mine.film.title).font(.display(.headline))
                            Text(today.question.total == 0 ? "You are the first to answer." : "See what everyone chose").font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.text(.caption2, weight: .semibold)).foregroundStyle(MoodieTheme.secondary)
                    }.contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityIdentifier("open-daily")
            } else {
                if !today.question.friends.isEmpty {
                    Text("\(Phrase.listed(today.question.friends.prefix(2).map(\.username), more: today.question.friends.count - 2)) \(today.question.friends.count == 1 ? "has" : "have") answered.")
                        .font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                }
                HStack(spacing: 16) {
                    Button("Answer with a film") { answering = true }.buttonStyle(MoodieActionStyle()).accessibilityIdentifier("answer-question")
                    NavigationLink("Yesterday", value: DailyRoute(day: today.day)).font(.text(.subheadline)).frame(minHeight: 44)
                }
            }
        }
    }
    private func load() async {
        do { today = try await state.api.get("today", query: ["day": Day.local()]); error = nil }
        catch { if !(error is CancellationError) && today == nil { self.error = "Today couldn’t be loaded." } }
    }
}

private extension String {
    /// "1 reminder is due and 2 films…" reads as a sentence once its first letter is a capital.
    var capitalizedSentence: String { prefix(1).uppercased() + dropFirst() }
}

/// "A year ago today": a viewing from your own diary, shown only to you.
struct MemoryRow: View {
    let memory: Memory
    var body: some View {
        NavigationLink(value: ActivityResponseRoute(id: memory.entry.id)) {
            HStack(alignment: .top, spacing: 14) {
                Poster(path: memory.entry.posterPath, width: 48, title: memory.entry.title)
                VStack(alignment: .leading, spacing: 4) {
                    Text(memory.title).font(.text(.caption, weight: .semibold)).foregroundStyle(MoodieTheme.secondary)
                    Text(memory.entry.title).font(.display(.headline))
                    if let enjoyment = memory.entry.enjoyment { Text(enjoyment.title).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary) }
                    if !memory.entry.note.isEmpty { Text(memory.entry.note).font(.display(.callout)).lineLimit(2) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityIdentifier("today-memory")
    }
}

/// The question for a day and what people chose. Before you answer you see who has, not what.
struct DailyView: View {
    @Environment(AppState.self) private var state
    let day: String
    @State private var daily: Daily?
    @State private var error: String?
    @State private var answering = false
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let daily {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Today’s question").font(.text(.caption, weight: .semibold)).foregroundStyle(MoodieTheme.secondary)
                        Text(daily.question.prompt).font(.display(.title)).fixedSize(horizontal: false, vertical: true)
                        if daily.revealed {
                            if daily.answers.isEmpty { Text("Nobody has answered yet.").font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary) }
                        } else if let waiting = daily.waitingLine {
                            Text(waiting).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                        }
                        if daily.open {
                            HStack(spacing: 16) {
                                Button(daily.mine == nil ? "Answer with a film" : "Change your answer") { answering = true }
                                    .buttonStyle(MoodieActionStyle(primary: daily.mine == nil)).accessibilityIdentifier("answer-question")
                                if daily.mine != nil { Button("Take it back") { Task { await clear() } }.font(.text(.subheadline)).frame(minHeight: 44) }
                            }
                        }
                    }
                    ForEach(daily.answers) { group in DailyGroupRow(group: group) }
                    if let previous = daily.previous, !previous.answers.isEmpty {
                        Divider()
                        VStack(alignment: .leading, spacing: 16) {
                            Text("Yesterday").font(.text(.caption, weight: .semibold)).foregroundStyle(MoodieTheme.secondary)
                            Text(previous.question.prompt).font(.display(.title3)).fixedSize(horizontal: false, vertical: true)
                            ForEach(previous.answers) { group in DailyGroupRow(group: group) }
                        }
                    }
                } else if error == nil { ProgressView().frame(maxWidth: .infinity).padding(24) }
                if let error { InlineError(message: error) { Task { await load() } } }
            }.padding(.horizontal, 20).padding(.vertical, 16).frame(maxWidth: 680).frame(maxWidth: .infinity)
        }.moodieScreen().navigationTitle("Question").navigationBarTitleDisplayMode(.inline)
            .refreshable { await load() }.task(id: state.revision) { await load() }
            .sheet(isPresented: $answering) {
                if let daily { DailyAnswerSheet(day: daily.day, prompt: daily.question.prompt) { state.revision += 1 } }
            }
    }
    private func load() async {
        do { daily = try await state.api.get("daily", query: ["day": day]); error = nil }
        catch { if !(error is CancellationError) { self.error = "The question couldn’t be loaded." } }
    }
    private func clear() async {
        do { let _: Daily = try await state.api.request("daily/answer", method: "DELETE", query: ["day": day]); state.revision += 1 }
        catch { state.handle(error) }
    }
}

/// One film and everyone who chose it.
struct DailyGroupRow: View {
    let group: DailyGroup
    var body: some View {
        NavigationLink(value: group.film) {
            HStack(alignment: .top, spacing: 14) {
                Poster(path: group.film.posterPath, width: 52, title: group.film.title)
                VStack(alignment: .leading, spacing: 5) {
                    Text(group.film.title).font(.display(.headline)).fixedSize(horizontal: false, vertical: true)
                    if !group.film.year.isEmpty { Text(group.film.year).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary) }
                    HStack(spacing: 8) {
                        HStack(spacing: -6) { ForEach(group.people.prefix(4)) { person in Avatar(name: person.username, size: 22) } }
                        Text(group.who).font(.text(.subheadline, weight: group.you ? .semibold : .regular)).fixedSize(horizontal: false, vertical: true)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.contentShape(Rectangle())
        }.buttonStyle(.plain)
    }
}

/// Choosing the film that answers the question: search, tap, done. Optionally it also goes in your diary.
struct DailyAnswerSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let day: String
    let prompt: String
    var answered: () -> Void
    @State private var query = ""
    @State private var results: [Film] = []
    @State private var searching = false
    @State private var chosen: Film?
    @State private var keep: Enjoyment?
    @State private var busy = false
    @State private var error: String?
    var body: some View {
        NavigationStack {
            List {
                Section { Text(prompt).font(.display(.title3)).listRowBackground(Color.clear) }
                if let chosen {
                    Section {
                        FilmRow(film: chosen)
                        Button("Choose another film") { self.chosen = nil }
                    }
                    Section {
                        EnjoymentPicker(value: $keep)
                    } header: { Text("Also put it in your diary") } footer: { Text("Optional. It is added as a short response everyone can see, unless the film is already in your diary.") }
                    if let error { Section { InlineError(message: error) } }
                } else {
                    Section {
                        ForEach(results.isEmpty && query.isEmpty ? state.saved.map(\.film) : results) { film in
                            Button { chosen = film } label: { FilmRow(film: film) }.buttonStyle(.plain).accessibilityIdentifier("daily-film-\(film.id)")
                        }
                        if searching { ProgressView().frame(maxWidth: .infinity) }
                        if !searching && !query.isEmpty && results.isEmpty { Text("No films found").foregroundStyle(MoodieTheme.secondary) }
                    } header: { if query.isEmpty && !state.saved.isEmpty { Text("Saved films") } }
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Film title")
            .task(id: query) { await search() }
            .navigationTitle("Your answer").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Answer") { Task { await send() } }.disabled(chosen == nil || busy).accessibilityIdentifier("send-answer") }
            }
        }
    }
    private func search() async {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty else { results = []; return }
        searching = true; defer { searching = false }
        do {
            try await Task.sleep(for: .milliseconds(300))
            let page: FilmPage = try await state.api.get("catalog/search", query: ["q": term, "page": "1"])
            if !Task.isCancelled { results = page.results }
        } catch { if !(error is CancellationError) { results = [] } }
    }
    private func send() async {
        guard let chosen, !busy else { return }
        busy = true; error = nil; defer { busy = false }
        do {
            let _: Daily = try await state.api.send("daily/answer", method: "PUT", body: DailyAnswerInput(day: day, movieId: chosen.id, enjoyment: keep))
            answered(); dismiss()
        } catch { self.error = error.localizedDescription }
    }
}
