import SwiftUI
import MoodieCore

/// Tonight: a few films, one at a time, each with the person it came through. Choose one, or pass.
/// Nothing is lost by passing: the hand is the same all day, and every film is still on its own list.
struct TonightView: View {
    @Environment(AppState.self) private var state
    @State private var hand: Tonight?
    @State private var at = 0
    @State private var busy = false
    @State private var error: String?
    @State private var chosenCount = 0
    /// How long the person has. Films known to run longer are left out.
    @State private var length = TonightLength.any
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                if let hand {
                    if let last = hand.last, hand.pick == nil { LastNightRow(last: last) { self.hand = $0 } }
                    if let pick = hand.pick { chosen(pick) }
                    else if hand.films.isEmpty { if length == .any { nothingWaiting } else { nothingThatShort } }
                    else if at >= hand.films.count { endOfHand }
                    else { stage(hand.films, front: hand.films[at]) }
                    TonightEverything()
                } else if error == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(40)
                }
                if let error { InlineError(message: error) { Task { await load() } } }
            }
            .padding(.horizontal, 20).padding(.vertical, 12).frame(maxWidth: 680).frame(maxWidth: .infinity)
        }
        .moodieScreen().navigationTitle("Tonight")
        .refreshable { await load() }
        .task(id: "\(state.revision)-\(length.rawValue)") { await load() }
        .onAppear { state.log(.screenViewed(.tonight)) }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("How long have you got?", selection: $length) {
                        ForEach(TonightLength.allCases) { choice in Text(choice.title).tag(choice) }
                    }
                } label: { Label("How long have you got?", systemImage: length == .any ? "clock" : "clock.fill") }
                    .accessibilityIdentifier("tonight-length")
            }
        }
        .onChange(of: length) { _, _ in at = 0 }
        .sensoryFeedback(.selection, trigger: at)
        .sensoryFeedback(.success, trigger: chosenCount)
    }

    private func stage(_ films: [TonightCandidate], front: TonightCandidate) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            TonightDeck(films: films, at: $at)
            TonightDots(count: films.count, at: at)
            TonightWords(item: front).id(front.id)
            HStack(spacing: 12) {
                Button("This one tonight") { Task { await choose(front) } }
                    .buttonStyle(MoodieActionStyle()).disabled(busy).accessibilityIdentifier("tonight-choose")
                Button("Not tonight") { pass(front) }
                    .buttonStyle(MoodieActionStyle(primary: false)).accessibilityIdentifier("tonight-pass")
                if at > 0 {
                    Button("Back") { withAnimation(.snappy) { at -= 1 } }
                        .font(.text(.subheadline, weight: .medium)).frame(minHeight: 44).accessibilityIdentifier("tonight-back")
                }
            }
        }
    }

    private func chosen(_ pick: TonightPick) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            TonightStill(path: pick.film.backdropPath)
            HStack(alignment: .bottom, spacing: 18) {
                NavigationLink(value: pick.film) { Poster(path: pick.film.posterPath, width: 124, title: pick.film.title) }.buttonStyle(.plain)
                VStack(alignment: .leading, spacing: 6) {
                    QuietLabel(text: "Tonight")
                    Text(pick.film.title).font(.display(.title)).fixedSize(horizontal: false, vertical: true)
                    TonightMeta(film: pick.film)
                    if let through = pick.through { Text(through).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.accessibilityElement(children: .combine).accessibilityIdentifier("tonight-chosen")
            if !pick.words.isEmpty {
                Text(pick.words).font(.words(.title3)).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
            }
            if pick.canTell, let person = pick.person {
                if pick.told {
                    Text("\(person.username) knows it is tonight.").font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                } else {
                    VStack(alignment: .leading, spacing: 6) {
                        Button("Tell \(person.username) it’s tonight") { Task { await tell(pick) } }
                            .buttonStyle(MoodieActionStyle(primary: false)).disabled(busy).accessibilityIdentifier("tonight-tell")
                        Text("Nobody is told unless you say so.").font(.text(.caption)).foregroundStyle(MoodieTheme.secondary)
                    }
                }
            }
            HStack(spacing: 16) {
                Button("I watched it") {
                    state.log(.tonightActed(.logged, from: pick.canTell ? .friend : pick.person == nil ? .none : .found))
                    state.composer = ComposerRequest(film: pick.film)
                }.buttonStyle(MoodieActionStyle()).accessibilityIdentifier("tonight-watched")
                Button("Choose another") { Task { await clear() } }
                    .font(.text(.subheadline, weight: .medium)).frame(minHeight: 44).disabled(busy).accessibilityIdentifier("tonight-clear")
            }
        }
    }

    private var nothingWaiting: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Nothing is waiting yet. Films arrive here when a friend sends you one, when someone you follow loves something, or when you save one.")
                .font(.text(.body)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 12) {
                Button("Find people") { state.selectedTab = .people }.buttonStyle(MoodieActionStyle())
                Button("Search films") { state.selectedTab = .search }.buttonStyle(MoodieActionStyle(primary: false))
            }
        }
    }

    private var nothingThatShort: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Nothing waiting is that short.").font(.text(.body)).foregroundStyle(MoodieTheme.secondary)
            Button("Any length") { length = .any }.buttonStyle(MoodieActionStyle(primary: false))
        }
    }

    private var endOfHand: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("That is today’s hand. Nothing in it is lost: every film is still where it came from.")
                .font(.text(.body)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true)
            Button("Look again") { withAnimation(.snappy) { at = 0 } }.buttonStyle(MoodieActionStyle(primary: false))
        }
    }

    private func pass(_ item: TonightCandidate) {
        state.log(.tonightActed(.passed, from: item.usage, position: at))
        withAnimation(.snappy) { at += 1 }
    }
    private func load() async {
        do {
            let next: Tonight = try await state.api.get("tonight", query: ["day": Day.local()].merging(length.query) { _, new in new })
            if at > next.films.count { at = 0 }
            hand = next; error = nil
        } catch { if !(error is CancellationError) && hand == nil { self.error = "Tonight couldn’t be loaded." } }
    }
    private func choose(_ item: TonightCandidate) async {
        guard !busy else { return }
        busy = true; defer { busy = false }
        do {
            let next: Tonight = try await state.api.send("tonight/pick", method: "PUT", body: TonightChoiceInput(day: Day.local(), movieId: item.film.id, suggestionId: item.suggestionId))
            state.log(.tonightActed(.chose, from: item.usage, position: at))
            withAnimation(.snappy) { hand = next; at = 0 }
            chosenCount += 1; state.revision += 1
        } catch { state.handle(error) }
    }
    private func tell(_ pick: TonightPick) async {
        guard !busy else { return }
        busy = true; defer { busy = false }
        do {
            let next: Tonight = try await state.api.send("tonight/pick", method: "PUT", body: TonightChoiceInput(day: Day.local(), movieId: pick.film.id, suggestionId: pick.suggestionId, tell: true))
            state.log(.tonightActed(.told, from: .friend))
            hand = next; chosenCount += 1
        } catch { state.handle(error) }
    }
    private func clear() async {
        guard !busy else { return }
        busy = true; defer { busy = false }
        do {
            let next: Tonight = try await state.api.request("tonight/pick", method: "DELETE", query: ["day": Day.local()])
            state.log(.tonightActed(.cleared, from: .none))
            withAnimation(.snappy) { hand = next; at = 0 }
            state.revision += 1
        } catch { state.handle(error) }
    }
}

private extension TonightCandidate {
    var usage: UsageEvent.TonightFrom {
        switch source {
        case .friend: return .friend
        case .found: return .found
        case .people: return .people
        case .saved: return .saved
        }
    }
}

/// A film's wide still, dimmed evenly: the screen in the room. Nothing is drawn when the film has none.
private struct TonightStill: View {
    let path: String?
    var height: CGFloat = 150
    var body: some View {
        if let url = Artwork.url(path: path, width: 780) {
            Color.clear.frame(maxWidth: .infinity).frame(height: height)
                .overlay { AsyncImage(url: url) { image in image.resizable().scaledToFill() } placeholder: { MoodieTheme.surface } }
                .clipShape(RoundedRectangle(cornerRadius: 18)).opacity(0.5).accessibilityHidden(true)
        }
    }
}

/// The hand, held like cards: the front film large, the next two behind it. Tapping one behind brings it forward.
private struct TonightDeck: View {
    let films: [TonightCandidate]
    @Binding var at: Int
    private let width: CGFloat = 188
    /// The front film's still stands behind the top of the deck. Without one, the deck starts where the page does.
    private var hasStill: Bool { at < films.count && Artwork.url(path: films[at].film.backdropPath) != nil }
    private var lift: CGFloat { hasStill ? 44 : 0 }
    var body: some View {
        ZStack(alignment: .topLeading) {
            if at < films.count { TonightStill(path: films[at].film.backdropPath, height: 224).id(films[at].id).transition(.opacity) }
            ZStack(alignment: .topLeading) {
                ForEach(Array(films.enumerated()), id: \.element.id) { index, item in
                    card(item, index: index)
                }
            }.padding(.top, lift).padding(.leading, hasStill ? 16 : 0)
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .frame(height: lift + width * 1.5, alignment: .top)
    }
    private func card(_ item: TonightCandidate, index: Int) -> some View {
        let place = max(-1, min(3, index - at))
        return Poster(path: item.film.posterPath, width: width, title: item.film.title)
            .brightness(place <= 0 ? 0 : -0.16 * Double(place))
            .scaleEffect(scale(place), anchor: .bottom)
            .rotationEffect(.degrees(place < 0 ? -9 : 0))
            .offset(x: offset(place))
            .opacity(place < 0 || place > 2 ? 0 : 1)
            .zIndex(Double(10 - place))
            .allowsHitTesting(place > 0)
            .onTapGesture { withAnimation(.snappy) { at = index } }
    }
    private func scale(_ place: Int) -> CGFloat { place <= 0 ? 1 : place == 1 ? 0.84 : place == 2 ? 0.7 : 0.58 }
    private func offset(_ place: Int) -> CGFloat {
        if place < 0 { return -width * 1.4 }
        if place == 0 { return 0 }
        return place == 1 ? width * 0.46 : place == 2 ? width * 0.82 : width * 1.08
    }
}

private struct TonightDots: View {
    let count: Int
    let at: Int
    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<count, id: \.self) { index in
                Circle().fill(index == at ? MoodieTheme.ink : MoodieTheme.rule).frame(width: index == at ? 8 : 6, height: index == at ? 8 : 6)
            }
        }.accessibilityElement().accessibilityLabel("Film \(at + 1) of \(count)")
    }
}

private struct TonightMeta: View {
    let film: Film
    var body: some View {
        let parts = [film.year, film.length ?? ""].filter { !$0.isEmpty }
        if !parts.isEmpty { Text(parts.joined(separator: " · ")).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary) }
    }
}

/// Who the front film came through, its title, and their words.
private struct TonightWords: View {
    let item: TonightCandidate
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                if let person = item.person { Avatar(name: person.username, size: 24) }
                Text(item.through).font(.text(.subheadline))
                if item.due {
                    Text("Reminder due").font(.text(.caption2, weight: .semibold)).padding(.horizontal, 8).padding(.vertical, 3)
                        .background(MoodieTheme.surface, in: Capsule())
                }
            }
            NavigationLink(value: item.film) {
                Text(item.film.title).font(.display(.largeTitle)).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            }.buttonStyle(.plain).accessibilityIdentifier("tonight-title")
            TonightMeta(film: item.film)
            if !item.words.isEmpty {
                Text(item.words).font(.words(.title3)).lineSpacing(3).lineLimit(5).fixedSize(horizontal: false, vertical: true)
            } else if let overview = item.film.overview, !overview.isEmpty {
                Text(overview).font(.words(.body)).foregroundStyle(MoodieTheme.secondary).lineLimit(3)
            }
            if !item.why.isEmpty {
                Text(item.why).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Everything the hand was drawn from, one step away.
private struct TonightEverything: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            QuietLabel(text: "Everything waiting").padding(.bottom, 6)
            NavigationLink(value: SuggestionsRoute()) { row("Recommended to you") }.buttonStyle(.plain).accessibilityIdentifier("tonight-recommendations")
            NavigationLink(value: PathsRoute()) { row("Through people") }.buttonStyle(.plain).accessibilityIdentifier("tonight-paths")
        }.padding(.top, 12)
    }
    private func row(_ title: String) -> some View {
        HStack {
            Text(title).font(.display(.title3))
            Spacer()
            Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(MoodieTheme.secondary)
        }.frame(minHeight: 48).contentShape(Rectangle())
    }
}

/// The film chosen on an earlier evening that has not been written about: asked, and easy to dismiss.
struct LastNightRow: View {
    @Environment(AppState.self) private var state
    let last: TonightPick
    var changed: (Tonight) -> Void = { _ in }
    @State private var busy = false
    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Poster(path: last.film.posterPath, width: 64, title: last.film.title)
            VStack(alignment: .leading, spacing: 5) {
                QuietLabel(text: "You chose")
                Text(last.film.title).font(.display(.title2)).fixedSize(horizontal: false, vertical: true)
                Text(question).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 14) {
                    Button("Write about it") {
                        state.log(.tonightActed(.logged, from: last.canTell ? .friend : last.person == nil ? .none : .found))
                        state.composer = ComposerRequest(film: last.film)
                    }.buttonStyle(MoodieActionStyle()).accessibilityIdentifier("lastnight-write")
                    Button("I didn’t watch it") { Task { await dismiss() } }
                        .font(.text(.subheadline, weight: .medium)).frame(minHeight: 44).disabled(busy).accessibilityIdentifier("lastnight-dismiss")
                }.padding(.top, 4)
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
    }
    private var question: String {
        if last.canTell, let person = last.person { return "How did it land? \(person.username) would like to know." }
        return "How did it land?"
    }
    private func dismiss() async {
        guard !busy else { return }
        busy = true; defer { busy = false }
        do {
            let next: Tonight = try await state.api.request("tonight/pick", method: "DELETE", query: ["day": last.day, "today": Day.local()])
            state.log(.tonightActed(.cleared, from: .none))
            changed(next); state.revision += 1
        } catch { state.handle(error) }
    }
}

/// The way into Tonight from Home: tonight's film once chosen, the film still to write about, or the invitation.
struct TonightHomeCard: View {
    @Environment(AppState.self) private var state
    let choices: TonightChoices
    var body: some View {
        if let pick = choices.pick {
            Button { state.selectedTab = .tonight } label: {
                HStack(alignment: .center, spacing: 14) {
                    Poster(path: pick.film.posterPath, width: 56, title: pick.film.title)
                    VStack(alignment: .leading, spacing: 4) {
                        QuietLabel(text: "Tonight")
                        Text(pick.film.title).font(.display(.title2)).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                        if let through = pick.through { Text(through).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary) }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityIdentifier("home-tonight")
        } else if let last = choices.last {
            LastNightRow(last: last)
        } else {
            Button { state.selectedTab = .tonight } label: {
                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 4) {
                        QuietLabel(text: "Tonight")
                        Text("What are you watching?").font(.display(.title2))
                        Text("A few films are waiting, each through someone.").font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(MoodieTheme.secondary)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityIdentifier("home-tonight")
        }
    }
}
