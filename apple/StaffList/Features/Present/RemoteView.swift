import SwiftUI
import Supabase

/// The phone remote, in the app: control a set that an iPad, a Mac or the web is presenting.
/// Opened from a set's Remote button, or by scanning the presenter's QR code with the camera
/// (stafflist.app/sets/<id>/remote opens here when the app is installed).
///
/// It joins the same live channel as every screen (`presentgo-<set id>`): it says HELLO with
/// role "remote" (the presenter answers with SYNC and knows a phone is connected), sends GOTO /
/// SYNC when you move, and follows GOTO / SYNC / STATUS from the presenter. The presenting device
/// stays in charge: if the phone drops off, nothing changes on the screens.
@MainActor
@Observable
final class RemoteModel {
    private(set) var title = ""
    private(set) var slides: [PresentSlide] = []
    private(set) var index = 0
    private(set) var blank = false
    /// Heard from the presenting device.
    private(set) var linked = false
    private(set) var loading = true
    private(set) var error: String?

    struct Group: Identifiable {
        let id: String
        let title: String
        let type: String
        let range: Range<Int>
    }
    private(set) var groups: [Group] = []

    private var setID: UUID?
    private var channel: RealtimeChannelV2?
    private var listeners: [Task<Void, Never>] = []
    private var seen: [String] = []

    var current: PresentSlide? { slides.indices.contains(index) ? slides[index] : nil }
    var next: PresentSlide? { slides.indices.contains(index + 1) ? slides[index + 1] : nil }
    var currentGroup: Group? { groups.first { $0.range.contains(index) } }
    var sections: [(label: String, index: Int)] {
        guard let g = currentGroup else { return [] }
        return g.range.compactMap { i in slides[i].label.map { ($0, i) } }
    }

    func start(setID: UUID) async {
        self.setID = setID
        loading = true
        defer { loading = false }
        do {
            let (p, _) = try await OfflineStore.presentation(for: setID)
            title = p.set.name
            slides = p.slides
            buildGroups()
        } catch {
            self.error = "Couldn't open this set: \(error.localizedDescription)"
            return
        }
        await connect()
    }

    func stop() async {
        listeners.forEach { $0.cancel() }
        listeners = []
        if let channel { await supabase.removeChannel(channel) }
        channel = nil
    }

    func go(to i: Int) {
        guard !slides.isEmpty else { return }
        index = min(max(i, 0), slides.count - 1)
        send("control", ["type": .string("GOTO"), "index": .integer(index)])
    }

    func toggleBlank() {
        blank.toggle()
        send("control", ["type": .string("SYNC"), "index": .integer(index), "blank": .bool(blank)])
    }

    /// Ask the presenter where it is (again when the app comes back to the front).
    func hello() { send("status", ["type": .string("HELLO"), "role": .string("remote")]) }

    private func buildGroups() {
        var out: [Group] = []
        var start = 0
        for i in slides.indices where i == slides.count - 1 || slides[i + 1].itemId != slides[i].itemId {
            let first = slides[start]
            out.append(Group(id: first.itemId ?? "item-\(start)", title: first.itemTitle ?? first.type.capitalized,
                             type: first.type, range: start..<(i + 1)))
            start = i + 1
        }
        groups = out
    }

    private func connect() async {
        guard let setID else { return }
        let ch = supabase.channel("presentgo-\(setID.uuidString.lowercased())")
        let controls = ch.broadcastStream(event: "control")
        let statuses = ch.broadcastStream(event: "status")
        channel = ch
        listeners.append(Task { [weak self] in
            for await m in controls { self?.receive(Self.payload(m)) }
        })
        listeners.append(Task { [weak self] in
            for await m in statuses { self?.receive(Self.payload(m)) }
        })
        do {
            try await ch.subscribeWithError()
            hello()
            // Once more, in case the presenter was still joining.
            try? await Task.sleep(for: .seconds(2))
            if !linked { hello() }
        } catch {
            self.error = "Couldn't connect. Check the internet connection."
        }
    }

    private static func payload(_ m: JSONObject) -> JSONObject { m["payload"]?.objectValue ?? m }

    private func receive(_ p: JSONObject) {
        if let id = p["id"]?.stringValue {
            if seen.contains(id) { return }
            seen.append(id)
            if seen.count > 200 { seen.removeFirst(50) }
        }
        switch p["type"]?.stringValue {
        case "GOTO":
            if let i = p["index"]?.intValue { index = clamp(i); linked = true }
        case "SYNC":
            if let i = p["index"]?.intValue { index = clamp(i) }
            if case .bool(let b)? = p["blank"] { blank = b }
            linked = true
        case "STATUS":
            if let i = p["current"]?.intValue { index = clamp(i) }
            if case .bool(let b)? = p["blank"] { blank = b }
            linked = true
        case "NEXT": index = clamp(index + 1)
        case "PREV": index = clamp(index - 1)
        case "BLANK": blank.toggle()
        case "EXIT": linked = false
        default: break
        }
    }

    private func send(_ event: String, _ payload: JSONObject) {
        guard let channel else { return }
        var message = payload
        let id = UUID().uuidString.lowercased()
        message["id"] = .string(id)
        seen.append(id)
        Task { await channel.broadcast(event: event, message: message) }
    }

    private func clamp(_ i: Int) -> Int { slides.isEmpty ? 0 : min(max(i, 0), slides.count - 1) }
}

struct RemoteView: View {
    let setID: UUID
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var model = RemoteModel()

    var body: some View {
        VStack(spacing: 0) {
            header
            if let error = model.error {
                ContentUnavailableView("Remote unavailable", systemImage: "wifi.exclamationmark", description: Text(error))
            } else if model.loading {
                ProgressView("Opening the program…").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                content
                controls
            }
        }
        .background(Theme.background.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .task { await model.start(setID: setID) }
        .onDisappear { Task { await model.stop() } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { model.hello() } }
        .sensoryFeedback(.selection, trigger: model.index)
    }

    private var header: some View {
        HStack(spacing: 8) {
            Circle().fill(model.linked ? Theme.green : Color(white: 0.4)).frame(width: 8, height: 8)
            Text("REMOTE").font(.caption.weight(.bold)).foregroundStyle(Theme.muted).tracking(0.5)
            Text(model.title).font(.subheadline.weight(.medium)).lineLimit(1)
            Spacer(minLength: 8)
            if !model.slides.isEmpty {
                Text("\(model.index + 1) / \(model.slides.count)").font(.caption).foregroundStyle(Theme.muted).monospacedDigit()
            }
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.body.weight(.semibold)).frame(width: 36, height: 36)
            }
            .buttonStyle(.plain).foregroundStyle(Theme.muted)
            .accessibilityLabel("Close remote")
        }
        .padding(.horizontal, 16).frame(height: 50)
        .overlay(alignment: .bottom) { Theme.border.frame(height: 1) }
    }

    private var content: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if !model.linked {
                        Label("Waiting for the presenting iPad, Mac or computer. Start presenting this set there; the remote connects by itself.",
                              systemImage: "antenna.radiowaves.left.and.right")
                            .font(.footnote).foregroundStyle(.orange)
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.orange.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
                    }

                    HStack(alignment: .top, spacing: 10) {
                        preview(model.blank ? "● Screen Blanked" : "● Now Showing", color: Theme.red,
                                slide: model.current, live: true)
                        preview(upNext, color: Theme.muted, slide: model.next, live: false)
                            .onTapGesture { model.go(to: model.index + 1) }
                    }

                    if !model.sections.isEmpty {
                        Text("Song structure").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                let active = model.sections.last { $0.index <= model.index }?.index
                                ForEach(Array(model.sections.enumerated()), id: \.offset) { _, sec in
                                    Button { model.go(to: sec.index) } label: {
                                        Text(PresenterView.abbreviate(sec.label))
                                            .font(.subheadline.weight(.semibold))
                                            .padding(.horizontal, 12).frame(minWidth: 46, minHeight: 40)
                                            .foregroundStyle(active == sec.index ? Theme.accentLight : Theme.muted)
                                            .background(active == sec.index ? Theme.accent.opacity(0.25) : .clear, in: RoundedRectangle(cornerRadius: 8))
                                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(active == sec.index ? Theme.accent : Theme.border))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }

                    Text("Program").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                    VStack(spacing: 0) {
                        ForEach(Array(model.groups.enumerated()), id: \.offset) { n, g in
                            let active = model.currentGroup?.id == g.id
                            Button { model.go(to: g.range.lowerBound) } label: {
                                HStack(spacing: 12) {
                                    Text("\(n + 1)").font(.caption).foregroundStyle(Theme.muted).frame(width: 18)
                                    Image(systemName: icon(g.type)).foregroundStyle(active ? Theme.red : Theme.accentLight).frame(width: 20)
                                    Text(g.title).font(.body.weight(active ? .semibold : .regular)).lineLimit(1)
                                        .foregroundStyle(active ? .white : Color(white: 0.8))
                                    Spacer(minLength: 4)
                                    if active {
                                        Text("\(model.index - g.range.lowerBound + 1)/\(g.range.count)")
                                            .font(.caption).foregroundStyle(Theme.red).monospacedDigit()
                                    }
                                }
                                .padding(.horizontal, 12).padding(.vertical, 13)
                                .background(active ? Color(white: 0.17) : .clear)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .id(g.id)
                            Theme.border.frame(height: 1)
                        }
                    }
                    .background(Theme.panel, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .padding(16)
            }
            .onChange(of: model.currentGroup?.id) { _, id in
                if let id { withAnimation { proxy.scrollTo(id, anchor: .center) } }
            }
        }
    }

    private var upNext: String {
        guard let next = model.next else { return "Up Next" }
        if let label = next.label { return "Up Next · \(label)" }
        if next.itemId != model.current?.itemId, let t = next.itemTitle { return "Up Next · \(t)" }
        return "Up Next"
    }

    private func preview(_ title: String, color: Color, slide: PresentSlide?, live: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(color).lineLimit(1)
            SlideView(slide: slide, blank: live && model.blank, fit: nil)
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(live ? Theme.red.opacity(0.7) : Theme.border, lineWidth: 2))
        }
        .frame(maxWidth: .infinity)
    }

    private var controls: some View {
        HStack(spacing: 10) {
            Button { model.go(to: model.index - 1) } label: {
                Image(systemName: "chevron.left").font(.title.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 64)
                    .foregroundStyle(Theme.muted)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.border))
            }
            .disabled(model.index == 0).opacity(model.index == 0 ? 0.35 : 1)
            .accessibilityLabel("Back")
            Button { model.toggleBlank() } label: {
                VStack(spacing: 2) {
                    Image(systemName: model.blank ? "eye" : "eye.slash").font(.title3)
                    Text(model.blank ? "Show" : "Blank").font(.caption2.weight(.semibold))
                }
                .frame(width: 72, height: 64)
                .foregroundStyle(model.blank ? .white : Theme.muted)
                .background(model.blank ? Color.white.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(model.blank ? .white : Theme.border))
            }
            Button { model.go(to: model.index + 1) } label: {
                Image(systemName: "chevron.right").font(.largeTitle.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 64)
                    .foregroundStyle(Theme.accentLight)
                    .background(Theme.accent.opacity(0.25), in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.accent))
            }
            .disabled(model.index >= model.slides.count - 1).opacity(model.index >= model.slides.count - 1 ? 0.35 : 1)
            .accessibilityLabel("Next")
            .layoutPriority(1)
        }
        .buttonStyle(.plain)
        .padding(12)
        .background(Theme.panel)
        .overlay(alignment: .top) { Theme.border.frame(height: 1) }
    }

    private func icon(_ type: String) -> String {
        switch type {
        case "song": return "music.note"
        case "welcome": return "star"
        case "announcement": return "megaphone"
        case "media", "image", "pdf": return "photo"
        case "blank": return "square"
        default: return "rectangle"
        }
    }
}

/// A set id from a stafflist.app/sets/<id>/remote link (the presenter's QR code).
enum RemoteLink {
    static func setID(from url: URL) -> UUID? {
        let parts = url.pathComponents.filter { $0 != "/" }
        guard parts.count >= 3, parts[0] == "sets", parts[2] == "remote" else { return nil }
        return UUID(uuidString: parts[1])
    }
}

/// Identifiable wrapper for presenting the remote from a link.
struct RemoteTarget: Identifiable, Hashable {
    let id: UUID
}
