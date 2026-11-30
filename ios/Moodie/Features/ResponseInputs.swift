import SwiftUI
import MoodieCore

struct EnjoymentPicker: View {
    @Binding var value: Enjoyment?
    var body: some View {
        WrappingLayout {
            ForEach(Enjoyment.allCases) { item in
                ChoiceButton(title: item.title, selected: value == item) { value = value == item ? nil : item }
                    .accessibilityIdentifier("enjoyment-\(item.rawValue)")
            }
        }.sensoryFeedback(.selection, trigger: value)
    }
}
struct HighlightPicker: View {
    @Binding var values: [ResponseHighlight]
    var body: some View {
        WrappingLayout {
            ForEach(ResponseHighlight.allCases) { item in
                ChoiceButton(title: item.title, selected: values.contains(item)) {
                    if values.contains(item) { values.removeAll { $0 == item } } else { values.append(item) }
                }.accessibilityIdentifier("highlight-\(item.rawValue)")
            }
        }.sensoryFeedback(.selection, trigger: values)
    }
}
struct ChoiceButton: View {
    let title: String
    let selected: Bool
    var color: Color = MoodieTheme.ink
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title).fixedSize(horizontal: false, vertical: true)
                Image(systemName: "checkmark").font(.text(.caption2, weight: .bold)).foregroundStyle(color).opacity(selected ? 1 : 0).accessibilityHidden(true)
            }.font(.text(.subheadline, weight: selected ? .medium : .regular)).padding(.vertical, 6).frame(minHeight: 44)
                .padding(.horizontal, 13)
                .foregroundStyle(selected ? MoodieTheme.ink : MoodieTheme.secondary)
                .background(selected ? color.opacity(0.10) : .clear, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(selected ? color.opacity(0.4) : MoodieTheme.rule, lineWidth: 0.8))
        }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// Up to three words, in the order they are chosen: the first is the strongest. No slider and no amount.
struct FeelingPicker: View {
    @Binding var feelings: Feelings
    var body: some View {
        let chosen = feelings.ordered
        VStack(alignment: .leading, spacing: 10) {
            WrappingLayout {
                ForEach(Feeling.allCases) { feeling in
                    let position = chosen.firstIndex(of: feeling)
                    ChoiceButton(title: position.map { "\($0 + 1)  \(feeling.title)" } ?? feeling.title, selected: position != nil) {
                        feelings = feelings.toggling(feeling)
                    }
                    .disabled(position == nil && chosen.count >= Feelings.orderWeights.count)
                    .accessibilityIdentifier("feeling-\(feeling.rawValue)")
                    .accessibilityLabel(position.map { "\(feeling.title), \(["strongest", "second", "third"][min($0, 2)])" } ?? feeling.title)
                }
            }
            Text("Up to three. The first is the strongest.").font(.text(.caption)).foregroundStyle(MoodieTheme.secondary)
        }.sensoryFeedback(.selection, trigger: feelings)
    }
}

struct ResponseDetails: View {
    let enjoyment: Enjoyment?
    let highlights: [ResponseHighlight]
    var body: some View {
        if enjoyment != nil || !highlights.isEmpty {
            VStack(alignment: .leading, spacing: 5) {
                if let enjoyment { Text(enjoyment.title).font(.text(.subheadline, weight: .medium)) }
                if !highlights.isEmpty { Text(highlights.map(\.title).joined(separator: " · ")).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary) }
            }
        }
    }
}
