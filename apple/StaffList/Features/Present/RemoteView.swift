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
    /// The presenter is looping the current item (announcements).
    private(set) var looping = false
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

    func setLoop(_ on: Bool) {
        looping = on
        send("control", ["type": .string("LOOP"), "on": .bool(on)])
    }

    /// The section labels of one program item, with their slide numbers.
    func sections(of g: Group) -> [(label: String, index: Int)] {
        g.range.compactMap { i in slides[i].label.map { ($0, i) } }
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
            if case .bool(let l)? = p["looping"] { looping = l }
            linked = true
        case "NEXT": index = clamp(index + 1)
        case "PREV": index = clamp(index - 1)
        case "BLANK": blank.toggle()
        case "LOOP": if case .bool(let l)? = p["on"] { looping = l }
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
    /// Each person picks the layout that suits them; Program first is the default.
    @AppStorage("remoteLayout") private var layout = Style.program.rawValue
    @State private var showingProgram = false

    enum Style: String, CaseIterable, Identifiable {
        case program, preview, big, lyrics
        var id: String { rawValue }
        var title: String {
            switch self {
            case .program: return "Program First"
            case .preview: return "Slide Previews"
            case .big: return "Big Buttons"
            case .lyrics: return "Lyrics Prompter"
            }
        }
        var icon: String {
            switch self {
            case .program: return "list.bullet.rectangle"
            case .preview: return "rectangle.on.rectangle"
            case .big: return "hand.tap"
            case .lyrics: return "text.alignleft"
            }
        }
    }
    private var current: Style { Style(rawValue: layout) ?? .program }

    var body: some View {
        VStack(spacing: 0) {
            header
            if let error = model.error {
                ContentUnavailableView("Remote unavailable", systemImage: "wifi.exclamationmark", description: Text(error))
            } else if model.loading {
                ProgressView("Opening the program…").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                if !model.linked { waiting }
                switch current {
                case .program: programLayout
                case .preview: previewLayout
                case .big: bigLayout
                case .lyrics: lyricsLayout
                }
                if current != .big { controls }
            }
        }
        .background(Theme.background.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .task { await model.start(setID: setID) }
        .onDisappear { Task { await model.stop() } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { model.hello() } }
        .sensoryFeedback(.selection, trigger: model.index)
        .sheet(isPresented: $showingProgram) {
            NavigationStack {
                ScrollView { programList(compact: false).padding(16) }
                    .background(Theme.background)
                    .navigationTitle("Program")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showingProgram = false } } }
            }
            .presentationDetents([.medium, .large])
            .preferredColorScheme(.dark)
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 8) {
            Circle().fill(model.linked ? Theme.green : Color(white: 0.4)).frame(width: 8, height: 8)
                .accessibilityLabel(model.linked ? "Connected" : "Waiting for the presenter")
            Text("REMOTE").font(.caption.weight(.bold)).foregroundStyle(Theme.muted).tracking(0.5)
            Text(model.title).font(.subheadline.weight(.medium)).lineLimit(1)
            Spacer(minLength: 8)
            if !model.slides.isEmpty {
                Text("\(model.index + 1)/\(model.slides.count)").font(.caption).foregroundStyle(Theme.muted).monospacedDigit()
            }
            Menu {
                Picker("Layout", selection: $layout) {
                    ForEach(Style.allCases) { l in Label(l.title, systemImage: l.icon).tag(l.rawValue) }
                }
            } label: {
                Image(systemName: current.icon).font(.body).frame(width: 36, height: 36)
            }
            .foregroundStyle(Theme.accentLight)
            .accessibilityLabel("Remote layout")
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.body.weight(.semibold)).frame(width: 36, height: 36)
            }
            .buttonStyle(.plain).foregroundStyle(Theme.muted)
            .accessibilityLabel("Close remote")
        }
        .padding(.leading, 16).padding(.trailing, 8).frame(height: 50)
        .overlay(alignment: .bottom) { Theme.border.frame(height: 1) }
    }

    private var waiting: some View {
        Label("Waiting for the presenting iPad, Mac or computer. Start presenting this set there; the remote connects by itself.",
              systemImage: "antenna.radiowaves.left.and.right")
            .font(.footnote).foregroundStyle(.orange)
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.orange.opacity(0.1))
    }

    // MARK: 1. Program first — every item with its song structure

    /// Program first: the set list (collapsible; tap an item to open it), then the open item's
    /// song structure and its lyrics as large text cards. Tap a section or a card to put it on screen.
    private var programLayout: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    programSelector
                    if let g = selectedGroup {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text(g.title).font(.headline).lineLimit(1)
                                Spacer()
                                if g.id != model.currentGroup?.id {
                                    Text("Not on screen").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                                }
                            }
                            let secs = model.sections(of: g)
                            if !secs.isEmpty {
                                let live: Int? = g.id == model.currentGroup?.id ? secs.last(where: { $0.index <= model.index })?.index : nil
                                FlowChips(items: secs.map { ($0.index, PresenterView.abbreviate($0.label)) }, active: live) { model.go(to: $0) }
                            }
                        }
                        lyricCards(g)
                    }
                }
                .padding(16)
            }
            .onChange(of: model.index) { _, i in
                withAnimation { proxy.scrollTo("card-\(i)", anchor: .center) }
            }
        }
        .onAppear { if selectedID == nil { selectedID = model.currentGroup?.id } }
        .onChange(of: model.currentGroup?.id) { _, id in if let id { selectedID = id } }   // follow the service
    }

    @State private var selectedID: String?
    @AppStorage("remoteProgramOpen") private var programOpen = true
    private var selectedGroup: RemoteModel.Group? {
        model.groups.first { $0.id == selectedID } ?? model.currentGroup ?? model.groups.first
    }

    /// The set list: tap a heading to fold it; tap an item to open its lyrics below.
    private var programSelector: some View {
        VStack(spacing: 0) {
            Button { withAnimation(.snappy) { programOpen.toggle() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.down").rotationEffect(.degrees(programOpen ? 0 : -90))
                        .font(.caption.weight(.bold)).foregroundStyle(Theme.muted)
                    Text("Program").font(.subheadline.weight(.semibold))
                    Text("\(model.groups.count)").font(.caption).foregroundStyle(Theme.muted)
                    Spacer()
                    if !programOpen, let g = selectedGroup {
                        Text(g.title).font(.subheadline).foregroundStyle(Theme.accentLight).lineLimit(1)
                    }
                }
                .padding(.horizontal, 12).padding(.vertical, 11)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(programOpen ? "Hides the program" : "Shows the program")
            if programOpen {
                ForEach(Array(model.groups.enumerated()), id: \.offset) { n, g in
                    let live = model.currentGroup?.id == g.id
                    let open = selectedGroup?.id == g.id
                    Theme.border.frame(height: 1)
                    Button { selectedID = g.id } label: {
                        HStack(spacing: 12) {
                            Text("\(n + 1)").font(.caption).foregroundStyle(Theme.muted).frame(width: 18)
                            Image(systemName: icon(g.type)).foregroundStyle(live ? Theme.red : Theme.accentLight).frame(width: 20)
                            Text(g.title).font(.body.weight(open ? .semibold : .regular)).lineLimit(1)
                                .foregroundStyle(open ? .white : Color(white: 0.8))
                            Spacer(minLength: 4)
                            if live {
                                Text("● \(model.index - g.range.lowerBound + 1)/\(g.range.count)")
                                    .font(.caption).foregroundStyle(Theme.red).monospacedDigit()
                            }
                        }
                        .padding(.horizontal, 12).padding(.vertical, 12)
                        .background(open ? Theme.accent.opacity(0.18) : .clear)
                        .overlay(alignment: .leading) { if open { Theme.accentLight.frame(width: 3) } }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(open ? .isSelected : [])
                }
            }
        }
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border))
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    /// The item's slides as lyric cards (large white text); the one on screen outlined in red.
    private func lyricCards(_ g: RemoteModel.Group) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10),
                                 count: UIDevice.current.userInterfaceIdiom == .phone ? 1 : 2), spacing: 10) {
            ForEach(Array(g.range), id: \.self) { i in
                let slide = model.slides[i]
                let live = i == model.index
                Button { model.go(to: i) } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            if let label = slide.label {
                                Text(label.uppercased()).font(.caption.weight(.bold)).tracking(0.4)
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 7).padding(.vertical, 2)
                                    .background(Theme.accent.opacity(0.9), in: RoundedRectangle(cornerRadius: 5))
                            }
                            Spacer()
                            if live { Text(model.blank ? "BLANKED" : "ON SCREEN").font(.caption2.weight(.bold)).foregroundStyle(Theme.red) }
                            Text("\(i - g.range.lowerBound + 1)").font(.caption).foregroundStyle(Theme.muted)
                        }
                        VStack(spacing: 6) {
                            if slide.lines.isEmpty {
                                Text(slide.title ?? (slide.image != nil ? "Picture" : "Blank"))
                                    .font(.title3.weight(.bold)).foregroundStyle(Color(white: 0.6))
                            }
                            ForEach(Array(slide.lines.enumerated()), id: \.offset) { n, line in
                                VStack(spacing: 2) {
                                    Text(line).font(.title3.weight(.bold)).foregroundStyle(.white)
                                    if let sub = slide.subs?[safe: n] ?? nil, !sub.isEmpty {
                                        Text(sub).font(.subheadline.weight(.semibold)).foregroundStyle(Color(white: 0.65))
                                    }
                                }
                            }
                        }
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                    }
                    .padding(12)
                    .background(live ? Theme.red.opacity(0.12) : Theme.panel, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(live ? Theme.red : Theme.border, lineWidth: live ? 2 : 1))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .id("card-\(i)")
            }
        }
    }

    private func programList(compact: Bool) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(model.groups.enumerated()), id: \.offset) { n, g in
                let active = model.currentGroup?.id == g.id
                let sections = model.sections(of: g)
                VStack(alignment: .leading, spacing: 10) {
                    Button { model.go(to: g.range.lowerBound); showingProgram = false } label: {
                        HStack(spacing: 12) {
                            Text("\(n + 1)").font(.caption).foregroundStyle(Theme.muted).frame(width: 18)
                            Image(systemName: icon(g.type)).foregroundStyle(active ? Theme.red : Theme.accentLight).frame(width: 20)
                            Text(g.title).font(.body.weight(active ? .semibold : .regular)).lineLimit(1)
                                .foregroundStyle(active ? .white : Color(white: 0.82))
                            Spacer(minLength: 4)
                            if active {
                                Text("\(model.index - g.range.lowerBound + 1)/\(g.range.count)")
                                    .font(.caption).foregroundStyle(Theme.red).monospacedDigit()
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if !sections.isEmpty {
                        let live: Int? = active ? sections.last(where: { $0.index <= model.index })?.index : nil
                        FlowChips(items: sections.map { ($0.index, PresenterView.abbreviate($0.label)) }, active: live) {
                            model.go(to: $0); showingProgram = false
                        }
                        .padding(.leading, 50)
                    }
                }
                .padding(.horizontal, 12).padding(.vertical, 12)
                .background(active ? Color(white: 0.16) : .clear)
                .id(g.id)
                Theme.border.frame(height: 1)
            }
        }
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border))
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    // MARK: 2. Slide previews

    private var previewLayout: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 10) {
                    preview(model.blank ? "● Screen Blanked" : "● Now Showing", color: Theme.red, slide: model.current, live: true)
                    preview(upNext, color: Theme.muted, slide: model.next, live: false)
                        .onTapGesture { model.go(to: model.index + 1) }
                }
                currentChips
                Text("Program").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                programList(compact: true)
            }
            .padding(16)
        }
    }

    // MARK: 3. Big buttons — eyes-free

    private var bigLayout: some View {
        VStack(spacing: 10) {
            VStack(spacing: 4) {
                Text(model.currentGroup?.title ?? model.title).font(.title3.weight(.semibold)).lineLimit(1)
                Text(model.current?.label ?? " ").font(.headline).foregroundStyle(Theme.accentLight)
            }
            .padding(.top, 8)
            Button { model.go(to: model.index + 1) } label: {
                VStack(spacing: 8) {
                    Image(systemName: "chevron.right").font(.system(size: 64, weight: .semibold))
                    Text("NEXT").font(.title2.weight(.bold))
                    Text(upNext).font(.subheadline).foregroundStyle(Theme.muted).lineLimit(1)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .foregroundStyle(Theme.accentLight)
                .background(Theme.accent.opacity(0.25), in: RoundedRectangle(cornerRadius: 22))
                .overlay(RoundedRectangle(cornerRadius: 22).stroke(Theme.accent, lineWidth: 2))
            }
            .disabled(model.index >= model.slides.count - 1)
            HStack(spacing: 10) {
                bigButton("Back", "chevron.left", on: false) { model.go(to: model.index - 1) }
                    .disabled(model.index == 0)
                bigButton("Loop", "repeat", on: model.looping) { model.setLoop(!model.looping) }
                bigButton(model.blank ? "Show" : "Blank", model.blank ? "eye" : "eye.slash", on: model.blank) { model.toggleBlank() }
            }
            .frame(height: 96)
            Button { showingProgram = true } label: {
                Label("Program", systemImage: "chevron.up").font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .foregroundStyle(Theme.muted)
            }
        }
        .buttonStyle(.plain)
        .padding(12)
    }

    private func bigButton(_ title: String, _ icon: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Image(systemName: icon).font(.title)
                Text(title).font(.subheadline.weight(.semibold))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .foregroundStyle(on ? .white : Theme.muted)
            .background(on ? Color.white.opacity(0.1) : Theme.panel, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(on ? .white : Theme.border))
        }
    }

    // MARK: 4. Lyrics prompter

    private var lyricsLayout: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text(model.currentGroup?.title ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted).lineLimit(1)
                    Spacer()
                    if model.blank { Label("Blanked", systemImage: "eye.slash").font(.caption.weight(.semibold)).foregroundStyle(Theme.red) }
                }
                if let label = model.current?.label {
                    Text(label.uppercased()).font(.caption.weight(.bold)).tracking(0.6).foregroundStyle(Theme.accentLight)
                }
                lines(model.current, size: 30, color: .white)
                VStack(alignment: .leading, spacing: 8) {
                    Text(upNext.uppercased()).font(.caption.weight(.bold)).tracking(0.6).foregroundStyle(Theme.muted)
                    lines(model.next, size: 21, color: Color(white: 0.55))
                }
                .onTapGesture { model.go(to: model.index + 1) }
                currentChips
            }
            .padding(18)
        }
    }

    @ViewBuilder private func lines(_ slide: PresentSlide?, size: CGFloat, color: Color) -> some View {
        if let slide, !slide.lines.isEmpty {
            VStack(alignment: .leading, spacing: size * 0.3) {
                ForEach(Array(slide.lines.enumerated()), id: \.offset) { i, line in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(line).font(.system(size: size, weight: .bold)).foregroundStyle(color)
                        if let sub = slide.subs?[safe: i] ?? nil, !sub.isEmpty {
                            Text(sub).font(.system(size: size * 0.6, weight: .semibold)).foregroundStyle(color.opacity(0.7))
                        }
                    }
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        } else {
            Text(slide?.title ?? (slide == nil ? "End of the set" : "—"))
                .font(.system(size: size * 0.8, weight: .bold)).foregroundStyle(color)
        }
    }

    // MARK: Shared pieces

    @ViewBuilder private var currentChips: some View {
        if !model.sections.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Song structure").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                FlowChips(items: model.sections.map { ($0.index, PresenterView.abbreviate($0.label)) },
                          active: model.sections.last(where: { $0.index <= model.index })?.index) { model.go(to: $0) }
            }
        }
    }

    private var upNext: String {
        guard let next = model.next else { return "End of the set" }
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

    /// Back · Loop · Blank · Next — four buttons of the same size, evenly spread.
    private var controls: some View {
        HStack(spacing: 10) {
            barButton("Back", "chevron.left", style: .plain) { model.go(to: model.index - 1) }
                .disabled(model.index == 0).opacity(model.index == 0 ? 0.35 : 1)
            barButton("Loop", "repeat", style: model.looping ? .on : .plain) { model.setLoop(!model.looping) }
            barButton(model.blank ? "Show" : "Blank", model.blank ? "eye" : "eye.slash", style: model.blank ? .on : .plain) { model.toggleBlank() }
            barButton("Next", "chevron.right", style: .accent) { model.go(to: model.index + 1) }
                .disabled(model.index >= model.slides.count - 1).opacity(model.index >= model.slides.count - 1 ? 0.35 : 1)
        }
        .buttonStyle(.plain)
        .padding(12)
        .background(Theme.panel)
        .overlay(alignment: .top) { Theme.border.frame(height: 1) }
    }

    private enum BarStyle { case plain, on, accent }

    private func barButton(_ title: String, _ icon: String, style: BarStyle, action: @escaping () -> Void) -> some View {
        let fg: Color = style == .accent ? Theme.accentLight : style == .on ? .white : Theme.muted
        let stroke: Color = style == .accent ? Theme.accent : style == .on ? .white : Theme.border
        let fill: Color = style == .accent ? Theme.accent.opacity(0.25) : style == .on ? Color.white.opacity(0.12) : .clear
        return Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: icon).font(.title2.weight(.semibold))
                Text(title).font(.caption.weight(.semibold))
            }
            .frame(maxWidth: .infinity, minHeight: 64)
            .foregroundStyle(fg)
            .background(fill, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(stroke))
            .contentShape(Rectangle())
        }
        .accessibilityLabel(title)
        .accessibilityAddTraits(style == .on ? .isSelected : [])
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

/// Section chips that wrap onto more lines (V1 C V2 C B C).
private struct FlowChips: View {
    let items: [(Int, String)]
    let active: Int?
    var onTap: (Int) -> Void

    var body: some View {
        WrapLayout(spacing: 6) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                let on = item.0 == active
                Button { onTap(item.0) } label: {
                    Text(item.1).font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 12).frame(minWidth: 44, minHeight: 38)
                        .foregroundStyle(on ? Theme.accentLight : Theme.muted)
                        .background(on ? Theme.accent.opacity(0.25) : .clear, in: RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(on ? Theme.accent : Theme.border))
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// A simple left-to-right layout that wraps to the next line.
private struct WrapLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > width { y += row + spacing; x = 0; row = 0 }
            x += s.width + spacing
            row = max(row, s.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: proposal.width ?? widest, height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > bounds.minX && x + s.width > bounds.maxX { y += row + spacing; x = bounds.minX; row = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
            x += s.width + spacing
            row = max(row, s.height)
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
