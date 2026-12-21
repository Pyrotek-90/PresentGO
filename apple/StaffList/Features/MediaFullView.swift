import SwiftUI

/// Full view of a picture or a PDF's slides: black, as large as the screen allows.
/// Swipe (or ← →) between slides; tap × or swipe down to close. Saved offline copies are used
/// when there's no internet (OfflineImage).
struct MediaFullView: View {
    struct Start: Identifiable { let index: Int; var id: Int { index } }

    let urls: [String]
    var title: String = ""
    @State var index: Int
    @Environment(\.dismiss) private var dismiss

    init(urls: [String], start: Int = 0, title: String = "") {
        self.urls = urls
        self.title = title
        _index = State(initialValue: min(max(0, start), max(0, urls.count - 1)))
    }

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            TabView(selection: $index) {
                ForEach(Array(urls.enumerated()), id: \.offset) { i, url in
                    OfflineImage(url: url)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .tag(i)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .ignoresSafeArea()
            HStack(spacing: 12) {
                Text(title).font(.subheadline.weight(.medium)).lineLimit(1)
                Spacer()
                if urls.count > 1 { Text("\(index + 1) / \(urls.count)").font(.subheadline).monospacedDigit().foregroundStyle(.white.opacity(0.7)) }
                Button { dismiss() } label: {
                    Image(systemName: "xmark").font(.body.weight(.semibold))
                        .frame(width: 36, height: 36).background(.white.opacity(0.15), in: Circle())
                }
                .accessibilityLabel("Close full view")
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 16).padding(.top, 8)
        }
        .gesture(DragGesture(minimumDistance: 40).onEnded { v in
            if v.translation.height > 120 && abs(v.translation.width) < 80 { dismiss() }
        })
        .focusable()
        .onKeyPress(.rightArrow) { index = min(urls.count - 1, index + 1); return .handled }
        .onKeyPress(.leftArrow) { index = max(0, index - 1); return .handled }
        .onKeyPress(.escape) { dismiss(); return .handled }
        .statusBarHidden()
    }
}

/// A picture from the web that uses the offline copy when one was saved (set media; see
/// OfflineStore.cacheMedia), and the network otherwise.
struct OfflineImage: View {
    let url: String
    var fill = false
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                if fill { Image(uiImage: image).resizable().scaledToFill() } else { Image(uiImage: image).resizable().scaledToFit() }
            } else if failed {
                Image(systemName: "photo").font(.title).foregroundStyle(.white.opacity(0.4))
            } else {
                ProgressView().tint(.white)
            }
        }
        .task(id: url) {
            failed = false
            if let img = await OfflineStore.image(url) { image = img } else { failed = true }
        }
    }
}

/// The small corner mark on a preview that opens full view.
struct FullViewBadge: View {
    var body: some View {
        Image(systemName: "arrow.up.left.and.arrow.down.right")
            .font(.caption2.weight(.bold)).foregroundStyle(.white)
            .padding(5).background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 5))
            .padding(4)
            .accessibilityHidden(true)
    }
}
