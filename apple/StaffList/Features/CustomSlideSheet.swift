import SwiftUI
import Supabase

/// Add Item → Custom Slide (Pro), like the web app (src/components/sets/CustomSlideDesigner.jsx).
/// Pick what it is, answer a few questions and choose a look; the AI writes the words and the
/// StaffList API draws the slide (the same drawing code as the web, so it looks identical).
/// Saved to the Media library in "Custom Slides" and added to the set as a media item.
struct CustomSlideSheet: View {
    @Environment(\.dismiss) private var dismiss
    let churchID: UUID?
    /// The set item's content when editing a custom slide already in the set.
    var existing: JSONObject? = nil
    var onDone: (JSONObject) async -> Void

    enum Step { case kind, questions, pick }

    @State private var step: Step = .kind
    @State private var kind: String = ""
    @State private var answers: [String: String] = [:]
    @State private var style = "modern"
    @State private var background: JSONObject = ["type": .string("preset"), "id": .string("midnight")]
    @State private var imageBackgrounds: [String] = []
    @State private var text: JSONObject?
    @State private var name = ""
    @State private var busy: String?
    @State private var error: String?
    @State private var choosingMedia = false
    @State private var preview: UIImage?
    @State private var thumbs: [String: UIImage] = [:]
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            Group {
                switch step {
                case .kind: kindStep
                case .questions: questionsStep
                case .pick: pickStep
                }
            }
            .navigationTitle(existing == nil ? "Custom Slide" : "Edit Custom Slide")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                if step != .kind && existing == nil {
                    ToolbarItem(placement: .navigation) {
                        Button("Back", systemImage: "chevron.left") { step = step == .pick ? .questions : .kind }
                    }
                }
            }
            .sheet(isPresented: $choosingMedia) {
                MediaLibraryView(onPick: { media in
                    if let url = media.pages.first?.url {
                        imageBackgrounds.removeAll { $0 == url }
                        imageBackgrounds.insert(url, at: 0)
                        background = ["type": .string("image"), "url": .string(url)]
                    }
                    choosingMedia = false
                })
            }
            .alert("Something went wrong", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK") {}
            } message: { Text(error ?? "") }
        }
        .onAppear(perform: loadExisting)
    }

    // MARK: Steps

    private var kindStep: some View {
        Form {
            Section {
                ForEach(Self.kinds, id: \.id) { k in
                    Button {
                        if k.id != kind { answers = [:]; text = nil }
                        kind = k.id
                        step = .questions
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: k.icon).font(.title3).foregroundStyle(.tint).frame(width: 30)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(k.label).font(.body.weight(.medium)).foregroundStyle(.primary)
                                Text(k.hint).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
                        }
                    }
                }
            } footer: {
                Text("Answer a few questions and AI designs the slide. It's saved in your Media library under Custom Slides.")
            }
        }
    }

    private var questionsStep: some View {
        Form {
            Section(Self.kinds.first { $0.id == kind }?.label ?? "") {
                ForEach(Self.questions[kind] ?? [], id: \.key) { q in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(q.label).font(.subheadline.weight(.medium))
                        if let options = q.options {
                            Picker(q.label, selection: binding(q.key)) {
                                Text("—").tag("")
                                ForEach(options, id: \.self) { Text($0).tag($0) }
                            }
                            .pickerStyle(.segmented)
                            .labelsHidden()
                        } else {
                            TextField(q.placeholder, text: binding(q.key), axis: q.multiline ? .vertical : .horizontal)
                                .lineLimit(q.multiline ? 2...5 : 1...1)
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
            lookSections
            Section {
                Button {
                    Task { await draft() }
                } label: {
                    HStack {
                        Spacer()
                        if let busy { ProgressView().padding(.trailing, 6); Text(busy) } else { Label("Design my slide", systemImage: "sparkles") }
                        Spacer()
                    }
                    .font(.body.weight(.semibold))
                }
                .disabled(!canDraft || busy != nil)
            }
        }
    }

    private var pickStep: some View {
        Form {
            Section {
                slideImage(preview).listRowInsets(EdgeInsets(top: 8, leading: 8, bottom: 8, trailing: 8))
            }
            Section("Designs") {
                HStack(spacing: 8) {
                    ForEach(designOptions, id: \.self) { s in
                        Button { style = s } label: {
                            slideImage(thumbs[s])
                                .overlay(RoundedRectangle(cornerRadius: 6).stroke(style == s ? Color.accentColor : .clear, lineWidth: 3))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            lookSections
            Section("Edit the words") { textFields }
            Section("Name in the Media library") {
                TextField("Custom Slide", text: $name)
            }
            Section {
                Button {
                    Task { await save() }
                } label: {
                    HStack {
                        Spacer()
                        if let busy { ProgressView().padding(.trailing, 6); Text(busy) } else { Text(existing == nil ? "Add to Set" : "Save Changes") }
                        Spacer()
                    }
                    .font(.body.weight(.semibold))
                }
                .disabled(busy != nil)
                if existing == nil {
                    Button { Task { await draft() } } label: { Label("Write it again", systemImage: "sparkles") }
                        .disabled(busy != nil)
                }
            }
        }
        .task(id: renderKey) { await renderPreviews() }
    }

    @ViewBuilder private var lookSections: some View {
        Section("Style") {
            Picker("Style", selection: $style) {
                ForEach(Self.styles, id: \.self) { Text($0.capitalized).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
        Section("Background") {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(imageBackgrounds, id: \.self) { url in
                        swatch(active: background["url"]?.stringValue == url) {
                            AsyncImage(url: URL(string: url)) { $0.resizable().scaledToFill() } placeholder: { Color.gray.opacity(0.3) }
                        } action: { background = ["type": .string("image"), "url": .string(url)] }
                    }
                    ForEach(Self.backgrounds, id: \.id) { bg in
                        swatch(active: background["type"]?.stringValue != "image" && background["id"]?.stringValue == bg.id) {
                            LinearGradient(colors: [Color(hexString: bg.from), Color(hexString: bg.to)], startPoint: .topLeading, endPoint: .bottomTrailing)
                        } action: { background = ["type": .string("preset"), "id": .string(bg.id)] }
                    }
                }
                .padding(.vertical, 4)
            }
            Button("Upload or choose a picture…", systemImage: "photo.on.rectangle") { choosingMedia = true }
        }
    }

    private func swatch<Content: View>(active: Bool, @ViewBuilder content: () -> Content, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            content()
                .frame(width: 88, height: 50)
                .clipShape(RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).stroke(active ? Color.accentColor : Color.secondary.opacity(0.25), lineWidth: active ? 3 : 1))
        }
        .buttonStyle(.plain)
    }

    private func slideImage(_ image: UIImage?) -> some View {
        ZStack {
            Color.black
            if let image { Image(uiImage: image).resizable().scaledToFit() } else { ProgressView().tint(.white) }
        }
        .aspectRatio(16 / 9, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: 6))
    }

    @ViewBuilder private var textFields: some View {
        ForEach(Self.editable[kind] ?? [], id: \.self) { key in
            switch key {
            case "details":
                ForEach(Array(details.enumerated()), id: \.offset) { i, d in
                    HStack {
                        TextField("Label", text: detailBinding(i, "label")).frame(maxWidth: 110)
                        TextField("Value", text: detailBinding(i, "value"))
                    }
                }
                Button("Add detail", systemImage: "plus") {
                    var list = text?["details"]?.arrayValue ?? []
                    list.append(.object(["label": .string(""), "value": .string("")]))
                    text?["details"] = .array(list)
                }
                .disabled(details.count >= 6)
            case "items":
                TextField("One per line", text: itemsBinding, axis: .vertical).lineLimit(2...6)
            default:
                LabeledContent(Self.fieldLabel[key] ?? key) {
                    TextField(Self.fieldLabel[key] ?? key, text: textBinding(key), axis: key == "body" ? .vertical : .horizontal)
                        .multilineTextAlignment(.trailing)
                        .lineLimit(key == "body" ? 1...4 : 1...1)
                }
            }
        }
    }

    // MARK: Bindings

    private func binding(_ key: String) -> Binding<String> {
        Binding(get: { answers[key] ?? "" }, set: { answers[key] = $0 })
    }
    private func textBinding(_ key: String) -> Binding<String> {
        Binding(get: { text?[key]?.stringValue ?? "" }, set: { text?[key] = .string($0) })
    }
    private var details: [JSONObject] { (text?["details"]?.arrayValue ?? []).compactMap(\.objectValue) }
    private func detailBinding(_ i: Int, _ field: String) -> Binding<String> {
        Binding(get: { details.indices.contains(i) ? details[i][field]?.stringValue ?? "" : "" },
                set: { value in
                    var list = details
                    guard list.indices.contains(i) else { return }
                    list[i][field] = .string(value)
                    text?["details"] = .array(list.map { .object($0) })
                })
    }
    private var itemsBinding: Binding<String> {
        Binding(get: { (text?["items"]?.arrayValue ?? []).compactMap(\.stringValue).joined(separator: "\n") },
                set: { text?["items"] = .array($0.components(separatedBy: "\n").map { .string($0) }) })
    }

    private var canDraft: Bool {
        (Self.questions[kind] ?? []).filter(\.required).allSatisfy { !(answers[$0.key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    private var designOptions: [String] {
        let preferred = kind == "scripture" ? ["classic", "minimal", "modern"] : (kind == "event" || kind == "info") ? ["modern", "bold", "minimal"] : ["classic", "bold", "modern"]
        return [style] + preferred.filter { $0 != style }.prefix(2)
    }

    private var spec: JSONObject {
        [
            "kind": .string(kind), "style": .string(style), "background": .object(background),
            "text": .object(text ?? [:]), "answers": .object(answers.mapValues { .string($0) }),
        ]
    }
    private var renderKey: String {
        let data = try? JSONEncoder().encode(spec)
        return data.map { String(decoding: $0, as: UTF8.self) } ?? ""
    }

    // MARK: Work

    private func loadExisting() {
        guard !loaded else { return }
        loaded = true
        guard let s = existing?["custom_slide"]?.objectValue else { return }
        kind = s["kind"]?.stringValue ?? "title"
        style = s["style"]?.stringValue ?? "modern"
        background = s["background"]?.objectValue ?? background
        if background["type"]?.stringValue == "image", let u = background["url"]?.stringValue { imageBackgrounds = [u] }
        text = s["text"]?.objectValue
        answers = (s["answers"]?.objectValue ?? [:]).compactMapValues(\.stringValue)
        name = existing?["media_name"]?.stringValue ?? ""
        step = .pick
    }

    private struct DraftReply: Decodable { let text: JSONObject }
    private struct SaveReply: Decodable { let item: MediaItem }

    private func draft() async {
        busy = "Writing your slide…"
        defer { busy = nil }
        do {
            let body: JSONObject = ["kind": .string(kind), "answers": .object(answers.mapValues { .string($0) })]
            let reply = try await StaffListAPI.shared.post("custom-slide/draft", body, as: DraftReply.self)
            text = reply.text
            if name.trimmingCharacters(in: .whitespaces).isEmpty {
                name = reply.text["title"]?.stringValue ?? reply.text["reference"]?.stringValue ?? "Custom Slide"
            }
            preview = nil; thumbs = [:]
            step = .pick
        } catch {
            self.error = AITools.message(for: error)
        }
    }

    private static func render(_ s: JSONObject) async -> Data? {
        try? await StaffListAPI.shared.postData("custom-slide/render", ["spec": AnyJSON.object(s)] as JSONObject)
    }

    private func renderPreviews() async {
        try? await Task.sleep(for: .milliseconds(450))   // wait for typing to settle
        if Task.isCancelled { return }
        let base = spec
        var jobs: [String: JSONObject] = [:]
        for s in designOptions {
            var o = base; o["style"] = .string(s)
            jobs[s] = o
        }
        var results: [String: Data] = [:]
        await withTaskGroup(of: (String, Data?).self) { group in
            for (s, o) in jobs { group.addTask { (s, await Self.render(o)) } }
            for await (s, data) in group { if let data { results[s] = data } }
        }
        if Task.isCancelled { return }
        for (k, data) in results { if let img = UIImage(data: data) { thumbs[k] = img } }
        if let img = thumbs[style], results[style] != nil { preview = img }
    }

    private func save() async {
        busy = existing == nil ? "Adding to the set…" : "Saving…"
        defer { busy = nil }
        do {
            var body: JSONObject = ["spec": .object(spec), "name": .string(name.trimmingCharacters(in: .whitespaces))]
            if let churchID { body["churchId"] = .string(churchID.uuidString.lowercased()) }
            if let id = existing?["media_id"]?.stringValue { body["itemId"] = .string(id) }
            let reply = try await StaffListAPI.shared.post("custom-slide/save", body, as: SaveReply.self)
            var content = reply.item.setItemContent
            content["custom_slide"] = reply.item.metadata?["custom_slide"] ?? .object(spec)
            await onDone(content)
            dismiss()
        } catch {
            self.error = AITools.message(for: error)
        }
    }

    // MARK: Data (mirrors src/lib/customSlide.js)

    struct Kind { let id, label, hint, icon: String }
    static let kinds = [
        Kind(id: "title", label: "Title", hint: "A service, series or sermon title", icon: "textformat.size"),
        Kind(id: "announcement", label: "Announcement", hint: "News for the church", icon: "megaphone"),
        Kind(id: "event", label: "Event", hint: "Date, time and place", icon: "calendar"),
        Kind(id: "scripture", label: "Scripture", hint: "A verse on screen", icon: "book"),
        Kind(id: "info", label: "Info", hint: "Giving, Wi-Fi, kids check-in…", icon: "info.circle"),
    ]
    static let styles = ["modern", "classic", "bold", "minimal"]

    struct Background { let id, from, to: String }
    static let backgrounds = [
        Background(id: "midnight", from: "#0b1220", to: "#123d5a"),
        Background(id: "rays", from: "#060b1d", to: "#1e2a5a"),
        Background(id: "dawn", from: "#2b1055", to: "#c2603f"),
        Background(id: "ocean", from: "#0b3a66", to: "#0e8fa1"),
        Background(id: "forest", from: "#0a231d", to: "#1f6f5c"),
        Background(id: "charcoal", from: "#0e0e10", to: "#2b2b30"),
        Background(id: "linen", from: "#f6f1e8", to: "#e6dac6"),
    ]

    struct Question {
        let key, label: String
        var placeholder = ""
        var required = false
        var multiline = false
        var options: [String]? = nil
    }
    static let questions: [String: [Question]] = [
        "title": [
            Question(key: "title", label: "Title text", placeholder: "Welcome Home · Christmas Eve Service", required: true),
            Question(key: "subtitle", label: "Subtitle (optional)", placeholder: "A Night of Carols and Candlelight"),
            Question(key: "series", label: "Series, date or speaker (optional)", placeholder: "Advent Week 3 · Pastor John"),
            Question(key: "mood", label: "Feel", options: ["Joyful", "Reverent", "Celebration", "Calm"]),
        ],
        "announcement": [
            Question(key: "about", label: "What is the announcement about?", placeholder: "Volunteers needed for the Christmas outreach", required: true, multiline: true),
            Question(key: "details", label: "Key details", placeholder: "Who, what, when, anything people need to know", multiline: true),
            Question(key: "action", label: "What should people do?", placeholder: "Sign up at the welcome desk"),
            Question(key: "length", label: "How much text?", options: ["Short", "A little more detail"]),
        ],
        "event": [
            Question(key: "name", label: "Event name", placeholder: "Youth Christmas Party", required: true),
            Question(key: "date", label: "Date", placeholder: "Saturday, Dec 20"),
            Question(key: "time", label: "Time", placeholder: "6:30 PM"),
            Question(key: "place", label: "Place", placeholder: "Fellowship Hall"),
            Question(key: "audience", label: "Who is it for? (optional)", placeholder: "Grades 6–12"),
            Question(key: "cost", label: "Cost (optional)", placeholder: "Free · $10"),
            Question(key: "register", label: "How to register (optional)", placeholder: "Sign up in the lobby by Dec 15"),
            Question(key: "description", label: "Description (optional)", placeholder: "A sentence about the event", multiline: true),
        ],
        "scripture": [
            Question(key: "reference", label: "Verse reference", placeholder: "Isaiah 9:6 · John 3:16–17", required: true),
            Question(key: "translation", label: "Translation", options: ["KJV", "WEB"]),
            Question(key: "heading", label: "Heading (optional)", placeholder: "Verse of the Week"),
        ],
        "info": [
            Question(key: "topic", label: "What is it?", placeholder: "Ways to Give · Wi-Fi · Kids Check-In", required: true),
            Question(key: "details", label: "The information", placeholder: "One item per line", multiline: true),
        ],
    ]
    static let editable: [String: [String]] = [
        "title": ["eyebrow", "title", "subtitle"],
        "announcement": ["eyebrow", "title", "body", "footer"],
        "event": ["eyebrow", "title", "details", "body", "footer"],
        "scripture": ["eyebrow", "body", "reference"],
        "info": ["title", "items"],
    ]
    static let fieldLabel = ["eyebrow": "Small heading", "title": "Title", "subtitle": "Subtitle", "body": "Text", "footer": "Button text", "reference": "Reference"]
}

private extension Color {
    init(hexString: String) {
        let s = hexString.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        let v = UInt64(s, radix: 16) ?? 0
        self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}
