import SwiftUI

/// The song's Worship Leader notes in the Song Viewer (like LeaderNotesButton.jsx): a small
/// see-through button in the corner, above the recording's play button when there is one.
/// Tapping it opens the notes in a small panel; × closes it.
struct LeaderNotesButton: View {
    let notes: String
    var aboveAudio = false
    @State private var open = false

    var body: some View {
        Group {
            if open {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 8) {
                        Image(systemName: "note.text").foregroundStyle(.yellow.opacity(0.85))
                        Text("WORSHIP LEADER NOTES").font(.caption.weight(.semibold)).foregroundStyle(.white.opacity(0.8))
                        Spacer()
                        Button { withAnimation(.snappy) { open = false } } label: {
                            Image(systemName: "xmark").font(.caption.weight(.bold)).frame(width: 28, height: 28)
                        }
                        .buttonStyle(.plain).foregroundStyle(.white.opacity(0.7))
                        .accessibilityLabel("Close notes")
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    Divider().overlay(Color.white.opacity(0.15))
                    ScrollView {
                        Text(notes).font(.callout).foregroundStyle(.white)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                    }
                    .frame(maxHeight: 260)
                }
                .frame(maxWidth: 360)
                .background(.black.opacity(0.82), in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.12)))
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Worship Leader notes")
            } else {
                Button { withAnimation(.snappy) { open = true } } label: {
                    Image(systemName: "note.text")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.yellow.opacity(0.85))
                        .frame(width: 40, height: 40)
                        .background(.black.opacity(0.35), in: Circle())
                        .overlay(Circle().stroke(.white.opacity(0.15)))
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Worship Leader notes")
            }
        }
        .padding(.trailing, 10)
        .padding(.bottom, aboveAudio ? 60 : 10)
    }
}
