import SwiftUI
import Supabase
import UniformTypeIdentifiers

/// Create or edit a song in the web editor's three steps (src/components/songs/SongEditor.jsx):
///   1 Chord Chart  ·  2 Slides  ·  3 Details (recording, song order, notes, keys, song filters)
/// Saving goes through the shared API (songs/save), which builds the slides in the song's order,
/// keeps the chord chart in step with the lyrics and keeps fields this screen doesn't show.
struct SongEditorView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    let song: Song?
    var onSaved: (Song) -> Void
    var onDeleted: () -> Void

    enum Step: Int, CaseIterable {
        case chart = 1, slides, details
        var title: String { ["", "Chord Chart", "Slides", "Details"][rawValue] }
        var next: String { ["", "Slides", "Song Details", ""][rawValue] }
    }

    @State private var step: Step = .chart
    /// The Song pane on the Chord Chart step: open or folded away (remembered).
    @AppStorage("songPaneOpen") private var songOpen = true
    /// Needs Review (imported songs): checks tick as each step is visited; the leader can change them.
    @State private var review: SongReview?
    @State private var reviewManual: Set<String> = []

    // Step 1
    @State private var title: String
    @State private var artist: String
    @State private var lyrics: String
    @State private var language: String
    // Step 2
    @State private var linesPerSlide: Int
    @State private var sectionLines: [String: Int]
    @State private var preview: [Slide] = []
    @State private var translations: [Translation]
    @State private var translationsTouched = false
    @State private var slideTranslation: String
    /// Long lines on slides: where each splits into two rows, and automatic splitting on/off.
    @State private var lineChoices: [String: LineBreakChoice]
    @State private var autoBreaks: Bool
    // Step 3
    @State private var order: [String]
    @State private var orderTouched = false
    /// The lyrics the arrangement and the chord chart were last matched to (see lyricsChanged()).
    @State private var syncedLyrics: String
    /// The song as one chord chart (section labels, chords and lyrics); `lyrics` is read from it.
    @State private var chart: String
    /// "Edit in" another key: the chart is shown (and edited) there, and saved back in the song's key.
    @State private var editKey = ""
    @State private var viewText = ""
    @State private var insertLabel: String?
    /// The Worship Leader Note (AI-written or your own, editable) and the Band Note, saved with the song.
    @State private var leaderNote: LeaderNote?
    @State private var bandNote: String
    @State private var noteSheet: NoteMode?
    @State private var noteBusy = false
    @State private var keySheet: KeyEdit?
    @State private var newTag: TagKind?
    @State private var tagText = ""
    // Step 5
    @State private var key: String
    @State private var bpm: String
    @State private var ccli: String
    @State private var author: String
    @State private var copyright: String
    @State private var otherKeys: Set<String>
    @State private var keyNotes: [String: String]
    @State private var preferredKey: String
    @State private var themes: Set<String>
    @State private var occasions: Set<String>
    @State private var customOccasion = ""
    @State private var rotation: Bool
    @State private var youtube: String
    /// The linked video's title and channel, shown with its thumbnail.
    @State private var ytTitle: String
    @State private var ytChannel: String
    @State private var ytInfoFor: String

    @State private var saving = false
    @State private var importing = false
    @State private var showImporter = false
    @State private var showLyricSearch = false
    @State private var showYouTubeSearch = false
    @State private var showOtherKeys = false
    @State private var confirmDelete = false
    @State private var aiWorking: String?
    @State private var note: String?
    @State private var error: String?

    private static let sections = ["Intro", "Verse 1", "Verse 2", "Verse 3", "Verse 4", "Pre-Chorus", "Chorus", "Bridge", "Tag", "Interlude", "Instrumental", "Outro"]
    private static let fileTypes: [UTType] = [.pdf, .plainText, .text] +
        ["cho", "chordpro", "chopro", "crd"].compactMap { UTType(filenameExtension: $0) }
    static let occasionList = ["Christmas", "Easter", "Good Friday", "Baptism", "Wedding", "Funeral"]
    static let languages = ["English", "Hindi", "Spanish", "Portuguese", "French", "Tagalog", "Indonesian", "Swahili", "German",
                            "Tamil", "Telugu", "Malayalam", "Kannada", "Bengali", "Punjabi", "Gujarati", "Urdu", "Nepali", "Marathi"]

    init(song: Song? = nil, onSaved: @escaping (Song) -> Void = { _ in }, onDeleted: @escaping () -> Void = {}) {
        self.song = song
        self.onSaved = onSaved
        self.onDeleted = onDeleted
        let m = song?.metadata
        _title = State(initialValue: song?.title ?? "")
        _artist = State(initialValue: song?.artist ?? "")
        let startChart = (m?.chordChart ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? (song?.rawLyrics ?? "") : (m?.chordChart ?? "")
        let startLyrics = startChart.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? (song?.rawLyrics ?? "") : Chords.lyrics(fromChart: startChart)
        _lyrics = State(initialValue: startLyrics)
        _language = State(initialValue: m?.language ?? "")
        _linesPerSlide = State(initialValue: song?.linesPerSlide ?? 2)
        _sectionLines = State(initialValue: song?.metadata?.sectionLines ?? [:])
        _translations = State(initialValue: m?.translations ?? [])
        _slideTranslation = State(initialValue: m?.slideTranslation ?? "")
        _lineChoices = State(initialValue: m?.lineBreaks ?? [:])
        _autoBreaks = State(initialValue: m?.autoLineBreaks ?? true)
        _order = State(initialValue: slideSequence(song?.slides))
        _syncedLyrics = State(initialValue: startLyrics)
        _chart = State(initialValue: startChart)
        _leaderNote = State(initialValue: m?.savedLeaderNote)
        _bandNote = State(initialValue: m?.bandNote ?? "")
        _key = State(initialValue: MusicKeys.normalise(m?.key))
        _bpm = State(initialValue: m?.bpm?.value ?? "")
        _ccli = State(initialValue: song?.ccliNumber ?? "")
        _author = State(initialValue: m?.author ?? "")
        _copyright = State(initialValue: m?.copyright ?? "")
        _otherKeys = State(initialValue: Set(m?.transposedKeys ?? []))
        _keyNotes = State(initialValue: m?.keyNotes ?? [:])
        _preferredKey = State(initialValue: m?.preferredKey ?? "")
        _themes = State(initialValue: Set(m?.themes ?? []))
        _occasions = State(initialValue: Set(m?.occasions ?? []))
        _rotation = State(initialValue: m?.rotation ?? false)
        _youtube = State(initialValue: m?.youtubeURL ?? "")
        _ytTitle = State(initialValue: m?.youtubeTitle ?? "")
        _ytChannel = State(initialValue: m?.youtubeChannel ?? "")
        _ytInfoFor = State(initialValue: (m?.youtubeTitle ?? "").isEmpty ? "" : (SongAudioButton.videoID(m?.youtubeURL) ?? ""))
        _review = State(initialValue: m?.review)
    }

    private var isPro: Bool { session.currentTeam?.isPaid ?? false }
    private var canSave: Bool {
        !title.trimmingCharacters(in: .whitespaces).isEmpty && !chartText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                stepBar
                if let r = review, r.needsReview { reviewBar(r) }
                if step != .chart { songBanner }
                Group {
                    switch step {
                    case .chart: chartStep
                    case .slides: slidesStep
                    case .details: detailsStep
                    }
                }
                .frame(maxHeight: .infinity)
                footer
            }
            .navigationTitle(song == nil ? "New Song" : "Edit Song")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { HeaderIconButton("Cancel", systemImage: "xmark") { dismiss() } }.headerIconItem()
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else {
                        HeaderTextButton("Save") { Task { await save() } }.disabled(!canSave)
                    }
                }.headerIconItem()
            }
            .fileImporter(isPresented: $showImporter, allowedContentTypes: Self.fileTypes) { result in
                Task { await importFile(result) }
            }
            .sheet(isPresented: $showLyricSearch) {
                LyricsSearchSheet(initialQuery: title) { hit in
                    startReview("search")
                    if !hit.title.isEmpty { title = hit.title }
                    if !hit.artist.isEmpty { artist = hit.artist }
                    editKey = ""; viewText = ""
                    chart = hit.lyrics
                    order = []; orderTouched = false
                    Task { await lookUp(silent: true) }
                }
            }
            .sheet(isPresented: $showYouTubeSearch) {
                YouTubeSearchSheet(query: [title, artist].filter { !$0.isEmpty }.joined(separator: " ")) { v in
                    youtube = "https://www.youtube.com/watch?v=\(v.id)"
                    ytTitle = v.title ?? ""; ytChannel = v.channel ?? ""; ytInfoFor = v.id
                }
            }
            .confirmationDialog("Delete \"\(title)\"?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete Song", role: .destructive) { Task { await delete() } }
            } message: {
                Text("It's removed from your team's library for everyone.")
            }
            .alert("Something went wrong", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK") {}
            } message: { Text(error ?? "") }
            .interactiveDismissDisabled(saving)
            .onChange(of: step) { old, new in
                review = ticked(review, step: old)
                if old == .chart { commitView() }
                if new == .chart, viewing { viewText = Chords.transpose(chart, from: key, to: editKey) }
                if new != .chart { lyricsChanged() }
            }
            .onChange(of: chart) { lyrics = Chords.lyrics(fromChart: chart) }
            .onChange(of: key) { old, _ in
                // The chart is written in the song's key: fold any "Edit in" view back first.
                if viewing { chart = Chords.transpose(viewText, from: editKey, to: old) }
                editKey = ""; viewText = ""
            }
            .sheet(item: $keySheet) { edit in
                AddKeySheet(songKey: key, existing: otherKeys.sorted(), editing: edit.key, note: edit.key.flatMap { keyNotes[$0] } ?? "",
                            preferred: edit.key.map { $0 == currentPreferred } ?? false,
                            onPreferred: preferAction(edit.key), onRemove: removeAction(edit.key)) { k, n in
                    if k != key { otherKeys.insert(k) }
                    keyNotes[k] = n
                    if song != nil, canSave { Task { await save(stayOpen: true) } }
                }
            }
            .sheet(item: $noteSheet) { mode in
                if let n = leaderNote {
                    LeaderNoteSheet(title: title, artist: artist, note: n, canEdit: true, startEditing: mode == .edit) { edited in
                        leaderNote = edited.isEmpty ? nil : edited
                    }
                }
            }
            .task(id: youtube) { await lookUpVideo() }
            .alert(newTag == .theme ? "Add a Theme" : "Add an Occasion", isPresented: Binding(get: { newTag != nil }, set: { if !$0 { newTag = nil } })) {
                TextField(newTag == .theme ? "Theme" : "Occasion", text: $tagText)
                Button("Add") {
                    let t = tagText.trimmingCharacters(in: .whitespaces)
                    if !t.isEmpty { if newTag == .theme { themes.insert(t) } else { occasions.insert(t) } }
                    tagText = ""; newTag = nil
                }
                Button("Cancel", role: .cancel) { tagText = ""; newTag = nil }
            }
        }
    }

    // MARK: - Needs Review

    private func startReview(_ source: String) {
        if song == nil, review == nil { review = .imported(source) }
    }

    private func ticked(_ r: SongReview?, step s: Step) -> SongReview? {
        guard var r, r.needsReview else { return r }
        for c in SongReview.checks where c.step == s.rawValue && !reviewManual.contains(c.key) { r.checks[c.key] = true }
        return r
    }

    private var reviewHints: [String: [String]] {
        SongReview.hints(lyrics: lyrics, slides: preview.map(\.lines), artist: artist, ccli: ccli, chart: chart,
                         key: key, bpm: bpm, language: language,
                         hasTranslation: translations.contains { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
    }

    /// One chip per check (tap to tick or untick; the arrow opens that step), hints for this step, and Mark as Ready.
    private func reviewBar(_ r: SongReview) -> some View {
        let hints = reviewHints
        let here = SongReview.checks.filter { $0.step == step.rawValue }.flatMap { hints[$0.key] ?? [] }
        let all = r.doneCount == SongReview.checks.count
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Label("Needs review", systemImage: "checklist").font(.subheadline.weight(.semibold)).foregroundStyle(.orange)
                Text("\(r.doneCount) of \(SongReview.checks.count) checked").font(.caption).foregroundStyle(.secondary)
                Spacer()
                Button { Task { await save(markReady: true) } } label: {
                    Label("Mark as Ready", systemImage: "checkmark")
                }
                .buttonStyle(ChipButtonStyle(prominent: all, small: true))
                .disabled(saving || !canSave)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(SongReview.checks) { c in
                        let on = r.checks[c.key] == true
                        let warn = !(hints[c.key] ?? []).isEmpty
                        HStack(spacing: 0) {
                            Button {
                                reviewManual.insert(c.key)
                                review?.checks[c.key] = !on
                            } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: on ? "checkmark.square.fill" : "square")
                                    Text(c.label)
                                    if warn && !on { Circle().fill(.orange).frame(width: 6, height: 6) }
                                }
                                .font(.caption.weight(.medium))
                                .foregroundStyle(on ? .green : .secondary)
                                .padding(.leading, 8).padding(.trailing, 6).padding(.vertical, 5)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("\(c.label), \(on ? "checked" : "not checked")\(warn ? ", may need attention" : "")")
                            Button {
                                if let s = Step(rawValue: c.step), s == .chart || canSave { step = s }
                            } label: {
                                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.secondary)
                                    .padding(.trailing, 8).padding(.vertical, 5)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Go to \(c.label)")
                        }
                        .background((on ? Color.green.opacity(0.12) : Color.secondary.opacity(0.1)), in: Capsule())
                        .overlay(Capsule().strokeBorder(on ? Color.green.opacity(0.4) : Color.secondary.opacity(0.25)))
                    }
                }
            }
            if !here.isEmpty {
                Text("Check: " + here.joined(separator: " · ")).font(.caption).foregroundStyle(.orange)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Color.orange.opacity(0.07))
    }

    // MARK: - Step bar and footer

    private var stepBar: some View {
        HStack(spacing: 4) {
            ForEach(Step.allCases, id: \.self) { s in
                Button {
                    if s == .chart || canSave { step = s }
                } label: {
                    VStack(spacing: 4) {
                        Text("\(s.rawValue)")
                            .font(.caption.weight(.bold))
                            .frame(width: 24, height: 24)
                            .foregroundStyle(s == step ? .white : (s.rawValue < step.rawValue ? Theme.accentLight : .secondary))
                            .background(s == step ? Theme.accent : (s.rawValue < step.rawValue ? Theme.accent.opacity(0.25) : Color.secondary.opacity(0.15)), in: Circle())
                        Text(s.title).font(.caption2).foregroundStyle(s == step ? .primary : .secondary).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.plain)
                .disabled(s != .chart && !canSave)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(.bar)
    }

    private var footer: some View {
        HStack {
            if step != .chart {
                Button { step = Step(rawValue: step.rawValue - 1) ?? .chart } label: {
                    Label("Back", systemImage: "chevron.left")
                }
                .buttonStyle(.chip)
            }
            if let note {
                Text(note).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer()
            if step != .details {
                Button { next() } label: {
                    Label(step.next, systemImage: "chevron.right").labelStyle(TrailingIcon())
                }
                .buttonStyle(.chipProminent)
                .disabled(!canSave)
            } else {
                Button { Task { await save() } } label: {
                    Label(song == nil ? "Save Song" : "Save Changes", systemImage: "checkmark")
                }
                .buttonStyle(.chipProminent)
                .disabled(!canSave || saving)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(.bar)
    }

    // MARK: - 1 Lyrics

    @ViewBuilder private var searchImportTools: some View {
        Button { showLyricSearch = true } label: { Label("Search Lyrics", systemImage: "magnifyingglass") }
        Button { showImporter = true } label: {
            if importing { ProgressView().controlSize(.small) } else { Label("Import Chart", systemImage: "square.and.arrow.down") }
        }
        .disabled(importing)
    }

    // MARK: Chord chart: one text holds the song (in the song's key; "Edit in" shows another)

    private var viewing: Bool { !editKey.isEmpty && !key.isEmpty && editKey != key }
    private var chartText: String { viewing ? viewText : chart }
    private var chartBinding: Binding<String> {
        Binding(get: { viewing ? viewText : chart }, set: { if viewing { viewText = $0 } else { chart = $0 } })
    }
    /// Puts a chart shown in another key back into the song's key.
    private func commitView() {
        if viewing { chart = Chords.transpose(viewText, from: editKey, to: key) }
    }
    private func pickEditKey(_ k: String) {
        commitView()
        editKey = k == key ? "" : k
        viewText = editKey.isEmpty ? "" : Chords.transpose(chart, from: key, to: editKey)
    }

    private var keyField: some View {
        Menu {
            Picker("Key", selection: $key) {
                Text("None").tag("")
                ForEach(key.isEmpty || MusicKeys.all.contains(key) ? MusicKeys.all : [key] + MusicKeys.all, id: \.self) {
                    Text(Song.shortKey($0)).tag($0)
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(key.isEmpty ? "None" : Song.shortKey(key)).foregroundStyle(key.isEmpty ? .secondary : .primary)
                Image(systemName: "chevron.up.chevron.down").font(.caption2).foregroundStyle(.secondary)
            }
        }
    }

    private var chartStep: some View {
        Form {
            // Song: title, artist, key, tempo, CCLI, writers, copyright. Folds away for more chart room.
            Section {
                if songOpen {
                    // Wide screens: title and artist side by side; key, tempo and CCLI on one row; writers and copyright on one row.
                    if hSize == .regular {
                        HStack(alignment: .top, spacing: 14) {
                            labeled("Song Title") { TextField("Song title", text: $title).font(.headline) }
                            labeled("Artist") { TextField("Artist", text: $artist) }
                        }
                    } else {
                        labeled("Song Title") { TextField("Song title", text: $title).font(.headline) }
                        labeled("Artist") { TextField("Artist", text: $artist) }
                    }
                    HStack(alignment: .top, spacing: 14) {
                        labeled("Key") { keyField }.frame(width: 80, alignment: .leading)
                        labeled("Tempo (BPM)") { TextField("e.g. 72", text: $bpm).keyboardType(.numberPad) }
                            .frame(width: 110, alignment: .leading)
                        labeled("CCLI Song #") { TextField("e.g. 1234567", text: $ccli).keyboardType(.numberPad) }
                    }
                    if hSize == .regular {
                        HStack(alignment: .top, spacing: 14) {
                            labeled("Writers") { TextField("e.g. Matt Crocker, Scott Ligertwood", text: $author) }
                            labeled("Copyright") { TextField("© year, publisher", text: $copyright) }
                        }
                    } else {
                        labeled("Writers") { TextField("e.g. Matt Crocker, Scott Ligertwood", text: $author) }
                        labeled("Copyright") { TextField("© year, publisher", text: $copyright) }
                    }
                } else {
                    Button { withAnimation(.snappy) { songOpen = true } } label: {
                        HStack(spacing: 6) {
                            Text(title.isEmpty ? "Untitled song" : title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                            Text([artist, key.isEmpty ? "" : Song.shortKey(key), bpm.isEmpty ? "" : "\(bpm) BPM"].filter { !$0.isEmpty }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(.secondary)
                            Spacer(minLength: 0)
                        }
                        .lineLimit(1)
                    }
                    .accessibilityHint("Shows the song's details")
                }
            } header: {
                HStack(spacing: 8) {
                    Button { withAnimation(.snappy) { songOpen.toggle() } } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "chevron.right").font(.caption2.weight(.bold))
                                .rotationEffect(.degrees(songOpen ? 90 : 0))
                            Text("Song")
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(songOpen ? "Hide song details" : "Show song details")
                    Spacer()
                    searchImportTools
                    if isPro {
                        Button { Task { await lookUp(silent: false) } } label: { Label("Look Up", systemImage: "sparkle.magnifyingglass") }
                            .disabled(title.isEmpty || aiWorking != nil)
                            .accessibilityLabel("Look up key, tempo and writers")
                    }
                }
                .buttonStyle(.chipSmall)
            }
            Section {
                if let aiWorking {
                    HStack(spacing: 6) { ProgressView().controlSize(.small); Text(aiWorking).font(.caption).foregroundStyle(.secondary) }
                }
                if viewing {
                    Text("Showing the chart in \(Song.shortKey(editKey)). Your edits are saved in the song's key (\(Song.shortKey(key))).")
                        .font(.caption).foregroundStyle(.orange)
                }
                ChartTextEditor(text: chartBinding, insert: $insertLabel)
                    .frame(minHeight: 420)
            } header: {
                HStack(spacing: 8) {
                    Text("Chord Chart")
                    Spacer()
                    if !key.isEmpty {
                        Menu {
                            Picker("Edit in", selection: Binding(get: { editKey.isEmpty ? key : editKey }, set: { pickEditKey($0) })) {
                                Text("\(Song.shortKey(key)) · song key").tag(key)
                                ForEach(MusicKeys.options(like: key).filter { $0 != key }, id: \.self) { Text(Song.shortKey($0)).tag($0) }
                            }
                        } label: {
                            Label("Edit in \(Song.shortKey(editKey.isEmpty ? key : editKey))", systemImage: "arrow.up.arrow.down")
                        }
                        .menuStyle(.button)
                    }
                    if isPro {
                        Button { Task { await cleanUp() } } label: { Label("Cleanup", systemImage: "wand.and.stars") }
                            .accessibilityLabel("Smart Cleanup")
                            .disabled(lyrics.isEmpty || aiWorking != nil)
                    }
                    Menu {
                        ForEach(Self.sections, id: \.self) { s in Button(s) { insertLabel = s } }
                    } label: {
                        Label("Insert Section", systemImage: "plus")
                    }
                    .menuStyle(.button)
                }
                .buttonStyle(.chipSmall)
            } footer: {
                Text("Section labels on their own line in brackets, e.g. [Verse 1]; chords on the line above the words, spaced to line up. The slides use the words only. Song lyrics are protected by copyright — check your church's license at ccli.com.")
            }
        }
    }

    // MARK: - 2 Slides

    @Environment(\.horizontalSizeClass) private var hSize
    /// iPad and Mac: editing on the left, the slides as they'll look on the right.
    private var wideSlides: Bool { hSize == .regular }

    /// On Slides and Details: the song being edited, in case you come back to it later.
    @ViewBuilder private var songBanner: some View {
        let t = title.trimmingCharacters(in: .whitespaces), a = artist.trimmingCharacters(in: .whitespaces)
        if !t.isEmpty || !a.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: "music.note").foregroundStyle(Theme.accentLight)
                (Text(t.isEmpty ? "Untitled song" : t).font(.headline)
                 + Text(a.isEmpty ? "" : "  ·  \(a)").font(.subheadline).foregroundColor(.secondary))
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.bar)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Editing \(t.isEmpty ? "untitled song" : t)\(a.isEmpty ? "" : " by \(a)")")
        }
    }

    @ViewBuilder private var slidesStep: some View {
        if wideSlides {
            HStack(spacing: 0) {
                slidesForm
                Divider()
                slidesPreviewColumn.frame(width: 340)
            }
        } else {
            slidesForm
        }
    }

    private var slidesPreviewColumn: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text("PREVIEW").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                SlideView(slide: PresentSlide(type: "welcome", itemId: nil, itemTitle: nil, lines: [title, artist].filter { !$0.isEmpty },
                                              subs: nil, label: nil, sectionLabel: nil,
                                              title: title.isEmpty ? "Song title" : title, subtitle: artist, image: nil))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                ForEach(sectionGroups, id: \.label) { g in
                    Text(g.label).font(.caption.weight(.semibold)).foregroundStyle(Theme.accentLight).padding(.top, 4)
                    ForEach(Array(g.slides.enumerated()), id: \.offset) { si, sl in
                        let shown = LineBreaks.split(lines: sl.lines, subs: subs(for: g.label, index: si), choices: lineChoices, auto: autoBreaks)
                        SlideView(slide: PresentSlide(type: "song", itemId: nil, itemTitle: nil, lines: shown.lines, subs: shown.subs,
                                                      label: nil, sectionLabel: nil, title: nil, subtitle: nil, image: nil),
                                  fit: previewFit)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                            .overlay(alignment: .bottomTrailing) {
                                if Self.smallText(shown.lines, subRows: shown.subs?.compactMap { $0 }.count ?? 0) {
                                    Text("Small text").font(.caption2).foregroundStyle(.orange).padding(4)
                                }
                            }
                    }
                }
            }
            .padding(12)
        }
        .background(Color(.secondarySystemBackground))
    }

    private var slidesForm: some View {
        Form {
            Section {
                Stepper("\(linesPerSlide) line\(linesPerSlide == 1 ? "" : "s") per slide", value: $linesPerSlide, in: 1...8)
                    .onChange(of: linesPerSlide) { sectionLines = sectionLines.filter { $0.value != linesPerSlide } }
            }
            // Like the web: pick a translation to show smaller under each lyric line on the slides.
            if !translations.isEmpty {
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach([""] + translations.map(\.title), id: \.self) { title in
                                Button(title.isEmpty ? "None" : title) { slideTranslation = title }
                                    .buttonStyle(ChipButtonStyle(prominent: slideTranslation == title, small: true))
                            }
                        }
                    }
                } header: {
                    Text("Translation on slides")
                } footer: {
                    Text("Shown smaller, under each lyric line.")
                }
            }
            // Long lines show as two rows on the slide so the text stays large (the words don't change).
            Section {
                Toggle("Split long lines automatically", isOn: $autoBreaks)
            } header: {
                Text("Long lines")
            } footer: {
                Text("A long line shows as two rows on the slide. The / marks the split; under each section, choose where a line splits (where the singers breathe) or keep it on one line. The words come from the Chord Chart — change them there.")
            }
            // Every song opens with a title slide (name and artist), made automatically.
            if !wideSlides { Section {
                SlideView(slide: PresentSlide(type: "welcome", itemId: nil, itemTitle: nil, lines: [title, artist].filter { !$0.isEmpty },
                                              subs: nil, label: nil, sectionLabel: nil,
                                              title: title.isEmpty ? "Song title" : title, subtitle: artist, image: nil))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .frame(maxWidth: 240)
            } header: {
                Text("Title slide")
            } footer: {
                Text("Shown first when the song is presented — the song's name and artist, made automatically.")
            } }
            // One group per section, each with its own lines per slide (like the web's Slides step).
            if preview.isEmpty {
                Section { Text("Add lyrics to see the slides.").foregroundStyle(.secondary) }
            }
            ForEach(sectionGroups, id: \.label) { g in
                Section {
                    if !wideSlides {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 180), spacing: 10)], spacing: 10) {
                        ForEach(Array(g.slides.enumerated()), id: \.offset) { si, sl in
                            let shown = LineBreaks.split(lines: sl.lines, subs: subs(for: g.label, index: si), choices: lineChoices, auto: autoBreaks)
                            VStack(alignment: .leading, spacing: 4) {
                                SlideView(slide: PresentSlide(type: "song", itemId: nil, itemTitle: nil, lines: shown.lines, subs: shown.subs,
                                                              label: nil, sectionLabel: nil, title: nil, subtitle: nil, image: nil),
                                          fit: previewFit)
                                    .clipShape(RoundedRectangle(cornerRadius: 8))
                                if Self.smallText(shown.lines, subRows: shown.subs?.compactMap { $0 }.count ?? 0) {
                                    Label("Small text", systemImage: "textformat.size.smaller")
                                        .font(.caption2).foregroundStyle(.orange)
                                }
                            }
                        }
                    }
                    .padding(.vertical, 6)
                    } else {
                        Text(g.slides.flatMap(\.lines).joined(separator: "\n")).font(.callout).foregroundStyle(.secondary)
                    }
                    // The section's long lines: where each splits on the slide.
                    ForEach(longLines(in: g.slides), id: \.self) { line in
                        lineBreakRow(line)
                    }
                } header: {
                    HStack(spacing: 8) {
                        Text(g.label)
                        Text("\(g.slides.count) slide\(g.slides.count == 1 ? "" : "s")").textCase(nil).foregroundStyle(.tertiary)
                        Spacer()
                        Text("Lines").textCase(nil)
                        ForEach(1...4, id: \.self) { n in
                            let on = (sectionLines[g.label] ?? linesPerSlide) == n
                            Button("\(n)") { setLines(n, for: g.label) }
                                .buttonStyle(ChipButtonStyle(prominent: on, small: true))
                                .accessibilityLabel("\(n) line\(n == 1 ? "" : "s") per slide")
                        }
                    }
                }
            }
            Section {
                ForEach(translations.indices, id: \.self) { i in
                    NavigationLink {
                        TranslationEditorView(translation: Binding(
                            get: { translations.indices.contains(i) ? translations[i] : Translation(title: "", text: "") },
                            set: { if translations.indices.contains(i) { translations[i] = $0; translationsTouched = true } }
                        ), onDelete: {
                            if translations.indices.contains(i) { translations.remove(at: i); translationsTouched = true }
                        })
                    } label: {
                        Text(translations[i].title.isEmpty ? "Translation" : translations[i].title)
                    }
                }
                Button("Add Translation", systemImage: "plus") {
                    translations.append(Translation(title: "English Translation", text: lyricSections(lyrics).map { "[\($0)]\n" }.joined(separator: "\n")))
                    translationsTouched = true
                }
            } header: {
                HStack {
                    Text("Translations")
                    Spacer()
                    if isPro {
                        if aiWorking != nil { ProgressView().controlSize(.small) }
                        Button { Task { await translate() } } label: { Label("Translate", systemImage: "character.book.closed") }
                            .buttonStyle(.chipSmall)
                            .disabled(lyrics.isEmpty || aiWorking != nil)
                    }
                }
            } footer: {
                Text("Same [Section] labels and one line per lyric line, so each translation line shows under its lyric line.")
            }
        }
        .task(id: "\(lyrics.hashValue)-\(linesPerSlide)-\(sectionLines.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined())") { await loadPreview() }
    }

    /// The chosen slide translation, matched line by line to the preview's slides.
    private var previewSubs: [[String]] {
        guard !slideTranslation.isEmpty, let t = translations.first(where: { $0.title == slideTranslation }) else { return [] }
        return translationForSlides(preview, translation: t.text, lyrics: lyrics)
    }

    /// Translated lines for slide `index` of section `label` (nil when no translation is shown).
    private func subs(for label: String, index: Int) -> [String?]? {
        let all = previewSubs
        guard !all.isEmpty else { return nil }
        var start = 0
        for g in sectionGroups {
            if g.label == label { break }
            start += g.slides.count
        }
        let i = start + index
        return all.indices.contains(i) ? all[i].map { Optional($0) } : nil
    }

    private var previewFit: SlideFit {
        let all = previewSubs
        return SlideFit(preview.enumerated().map { i, sl in
            let shown = LineBreaks.split(lines: sl.lines, subs: all.indices.contains(i) ? all[i].map { Optional($0) } : nil,
                                         choices: lineChoices, auto: autoBreaks)
            return PresentSlide(type: "song", itemId: nil, itemTitle: nil, lines: shown.lines, subs: shown.subs,
                                label: nil, sectionLabel: nil, title: nil, subtitle: nil, image: nil)
        })
    }

    /// The long lines in a section (and any with a choice), each once.
    private func longLines(in slides: [Slide]) -> [String] {
        var seen = Set<String>()
        return slides.flatMap(\.lines).filter { line in
            let k = LineBreaks.key(line)
            guard LineBreaks.isLong(line) || lineChoices[k] != nil, !seen.contains(k) else { return false }
            seen.insert(k)
            return true
        }
    }

    /// One long line: shown with its split (/); the menu moves the split, keeps it whole, or goes back to automatic.
    private func lineBreakRow(_ line: String) -> some View {
        let w = LineBreaks.words(line)
        let b = LineBreaks.breakFor(line, choices: lineChoices, auto: autoBreaks)
        let k = LineBreaks.key(line)
        return Menu {
            Section("Split this line on the slide") {
                ForEach(1..<max(w.count, 2), id: \.self) { i in
                    Button {
                        lineChoices[k] = .after(i)
                    } label: {
                        if b.at == i { Label("\(w[max(0, i - 2)..<i].joined(separator: " ")) / \(w[i..<min(w.count, i + 2)].joined(separator: " "))", systemImage: "checkmark") }
                        else { Text("\(w[max(0, i - 2)..<i].joined(separator: " ")) / \(w[i..<min(w.count, i + 2)].joined(separator: " "))") }
                    }
                }
            }
            Button("Keep on One Line", systemImage: b.source == .whole ? "checkmark" : "arrow.left.and.right") { lineChoices[k] = .keepWhole }
            if lineChoices[k] != nil {
                Button("Automatic", systemImage: "wand.and.stars") { lineChoices[k] = nil }
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: "text.line.first.and.arrowtriangle.forward").foregroundStyle(Theme.accentLight)
                Group {
                    if let at = b.at {
                        Text(w[0..<at].joined(separator: " ")) + Text("  /  ").foregroundColor(Theme.accentLight).bold() + Text(w[at...].joined(separator: " "))
                    } else {
                        Text(line)
                    }
                }
                .font(.subheadline).foregroundStyle(.primary).multilineTextAlignment(.leading)
                Spacer(minLength: 6)
                Text(b.source == .manual ? "Your split" : b.source == .whole ? "One line" : b.source == .auto ? "Auto" : "")
                    .font(.caption2.weight(.semibold)).foregroundStyle(b.source == .manual ? Theme.accentLight : .secondary)
            }
        }
        .accessibilityHint("Choose where this line splits on the slide")
    }

    /// A rough check for small slide text (the same estimate as the web's Step 2).
    static func smallText(_ rows: [String], subRows: Int) -> Bool {
        guard let longest = rows.map(\.count).max(), longest > 0 else { return false }
        let byWidth = 1700 / (0.55 * Double(longest))
        let byHeight = 860 / (Double(rows.count) * 1.3 + Double(subRows) * 0.75)
        return min(byWidth, byHeight, 120) < 60
    }

    /// The preview's slides by section: a section starts at a slide with a label.
    private var sectionGroups: [(label: String, slides: [Slide])] {
        var out: [(label: String, slides: [Slide])] = []
        for sl in preview {
            if let l = sl.label, !l.isEmpty { out.append((l, [sl])) }
            else if out.isEmpty { out.append(("Song", [sl])) }
            else { out[out.count - 1].slides.append(sl) }
        }
        return out
    }

    /// A section's own lines per slide; the song-wide number clears it.
    private func setLines(_ n: Int, for label: String) {
        if n == linesPerSlide { sectionLines[label] = nil } else { sectionLines[label] = n }
    }

    private struct SlidesRequest: Encodable { let raw_lyrics: String; let lines_per_slide: Int; let section_lines: [String: Int] }
    private struct SlidesReply: Decodable { let slides: [Slide] }

    private func loadPreview() async {
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled, !lyrics.isEmpty else { preview = []; return }
        if let r = try? await StaffListAPI.shared.post("songs/slides", SlidesRequest(raw_lyrics: lyrics, lines_per_slide: linesPerSlide, section_lines: sectionLines), as: SlidesReply.self) {
            preview = r.slides
        }
    }

    // MARK: - Arrangement (on the Details step)

    private var lyricOrder: [String] { lyricSections(lyrics) }
    private var currentOrder: [String] { order.isEmpty && !orderTouched ? lyricOrder : order }

    private var songOrderEditor: some View {
        ArrangementEditor(title: "Arrangement", order: Binding(
            get: { currentOrder },
            set: { order = $0; orderTouched = true }
        ), sections: lyricOrder, onReset: { order = lyricOrder; orderTouched = true })
    }

    private struct ChartRequest: Encodable { let raw_lyrics: String; let chord_chart: String }
    private struct ChartReply: Decodable { let chord_chart: String }

    /// New words into the chart, keeping the chords already placed (songs/chart).
    private func chartFromLyrics(_ words: String) async {
        if let r = try? await StaffListAPI.shared.post("songs/chart", ChartRequest(raw_lyrics: words, chord_chart: chart), as: ChartReply.self) {
            chart = r.chord_chart
        }
    }

    // MARK: - 3 Details

    /// A field with its name above it, small and grey.
    private func labeled<Content: View>(_ title: String, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 2)
    }

    /// A label column and its fields beside it, to keep each section compact.
    private func fieldRow<Content: View>(_ label: String, center: Bool = false, @ViewBuilder _ content: () -> Content) -> some View {
        HStack(alignment: center ? .center : .firstTextBaseline, spacing: 12) {
            Text(label.uppercased()).font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                .frame(width: 78, alignment: .leading)
            content().frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 2)
    }

    enum TagKind { case theme, occasion }
    enum NoteMode: String, Identifiable { case view, edit; var id: String { rawValue } }
    struct KeyEdit: Identifiable { let key: String?; var id: String { key ?? "+" } }

    private func preferAction(_ k: String?) -> (() -> Void)? {
        guard let k else { return nil }
        return { preferredKey = (k == key ? "" : k) }
    }
    private func removeAction(_ k: String?) -> (() -> Void)? {
        guard let k, k != key else { return nil }
        return {
            otherKeys.remove(k)
            if preferredKey == k { preferredKey = "" }
        }
    }

    private var currentPreferred: String {
        let keys = otherKeys
        return !preferredKey.isEmpty && (preferredKey == key || keys.contains(preferredKey)) ? preferredKey : key
    }

    /// The linked video's title and channel, for a pasted link (oEmbed, through the API).
    private struct VideoRequest: Encodable { let id: String }
    private struct VideoReply: Decodable { let title: String?; let channel: String? }
    private func lookUpVideo() async {
        guard let id = SongAudioButton.videoID(youtube), id != ytInfoFor else { return }
        try? await Task.sleep(for: .milliseconds(400))
        guard !Task.isCancelled else { return }
        if let r = try? await StaffListAPI.shared.post("youtube-search", VideoRequest(id: id), as: VideoReply.self), let t = r.title, !t.isEmpty {
            ytTitle = t; ytChannel = r.channel ?? ""; ytInfoFor = id
        }
    }

    @ViewBuilder private var recordingSection: some View {
        let vid = SongAudioButton.videoID(youtube)
        Section {
            if let vid {
                Link(destination: URL(string: youtube) ?? URL(string: "https://www.youtube.com/watch?v=\(vid)")!) {
                    HStack(alignment: .top, spacing: 12) {
                        AsyncImage(url: URL(string: "https://i.ytimg.com/vi/\(vid)/mqdefault.jpg")) { $0.resizable().scaledToFill() } placeholder: { Color.secondary.opacity(0.2) }
                            .frame(width: 144, height: 81)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                            .overlay {
                                Image(systemName: "play.fill").font(.caption).foregroundStyle(.white)
                                    .frame(width: 36, height: 26).background(.red.opacity(0.9), in: RoundedRectangle(cornerRadius: 7))
                            }
                        VStack(alignment: .leading, spacing: 4) {
                            Text(vid == ytInfoFor && !ytTitle.isEmpty ? ytTitle : (title.isEmpty ? "YouTube video" : title))
                                .font(.subheadline.weight(.semibold)).lineLimit(2).foregroundStyle(.primary)
                            Text(vid == ytInfoFor && !ytChannel.isEmpty ? ytChannel : artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
                HStack {
                    Button { showYouTubeSearch = true } label: { Label("Find Another", systemImage: "magnifyingglass") }
                        .buttonStyle(.chipSmall).disabled(title.isEmpty)
                    Spacer()
                    Button(role: .destructive) { youtube = ""; ytTitle = ""; ytChannel = ""; ytInfoFor = "" } label: { Label("Remove", systemImage: "trash") }
                        .buttonStyle(.chipSmall)
                }
            } else {
                HStack(spacing: 8) {
                    TextField("Paste a YouTube link", text: $youtube)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button { showYouTubeSearch = true } label: { Label("Find", systemImage: "magnifyingglass") }
                        .buttonStyle(.chipSmall).disabled(title.isEmpty)
                }
                if !youtube.trimmingCharacters(in: .whitespaces).isEmpty {
                    Text("That doesn't look like a YouTube video link.").font(.caption).foregroundStyle(.orange)
                }
            }
        } header: {
            Label("Audio", systemImage: "play.rectangle")
        } footer: {
            Text("Plays from the Song Library's Song Viewer, for practice.")
        }
    }

    @ViewBuilder private var notesSection: some View {
        // Worship Leader Note: the actions sit in the header (like Add Key); the note is listed
        // like a file below and opens in the note view, where it can be edited.
        Section {
            if let n = leaderNote {
                Button { noteSheet = .view } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "note.text")
                            .font(.title3).foregroundStyle(.orange)
                            .frame(width: 40, height: 40)
                            .background(Color.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 8))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(title.isEmpty ? "Worship Leader Note" : "Worship Leader Note · \(title)")
                                .font(.subheadline.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                            Text(n.summary.isEmpty ? (n.reflection.isEmpty ? "No text yet" : n.reflection) : n.summary)
                                .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            if !n.verses.isEmpty {
                                Text(n.verses.map(\.reference).joined(separator: " · ")).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .swipeActions {
                    Button(role: .destructive) { leaderNote = nil } label: { Label("Remove", systemImage: "trash") }
                }
                .contextMenu {
                    Button { noteSheet = .view } label: { Label("Open", systemImage: "doc.text") }
                    Button { noteSheet = .edit } label: { Label("Edit", systemImage: "pencil") }
                    Button(role: .destructive) { leaderNote = nil } label: { Label("Remove", systemImage: "trash") }
                }
                .accessibilityHint("Opens the note")
            } else {
                Text("None yet. A summary, a reflection and 2–3 Scripture verses for leading this song.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        } header: {
            HStack(spacing: 6) {
                Text("Worship Leader Note")
                Spacer()
                if leaderNote != nil {
                    Button { noteSheet = .edit } label: { Label("Edit", systemImage: "pencil") }
                        .buttonStyle(.chipSmall)
                } else {
                    Button { Task { await createLeaderNote() } } label: {
                        if noteBusy { ProgressView().controlSize(.small) } else { Label(isPro ? "AI" : "AI (Pro)", systemImage: "sparkles") }
                    }
                    .buttonStyle(.chipSmall).disabled(!isPro || noteBusy || title.isEmpty)
                    .accessibilityLabel("Create with AI")
                    Button { leaderNote = LeaderNote(summary: "", reflection: "", verses: []); noteSheet = .edit } label: {
                        Label("Write", systemImage: "plus")
                    }
                    .buttonStyle(.chipSmall).disabled(noteBusy)
                    .accessibilityLabel("Write my own")
                }
            }
        } footer: {
            Text("Saved with the song, and opened from the note button in the Song Viewer. Swipe to remove.")
        }
        Section {
            TextField("e.g. Keys only on V1 · drums in at the chorus · tag the last chorus twice", text: $bandNote, axis: .vertical)
                .lineLimit(2...8)
        } header: {
            Label("Band Note", systemImage: "guitars")
        } footer: {
            Text("Everyone in the set sees it from the band note button in the Song Viewer.")
        }
    }

    private func createLeaderNote() async {
        noteBusy = true
        defer { noteBusy = false }
        if step == .chart { commitView() }
        do {
            leaderNote = try await SongNotes.write(title: title, artist: artist, lyrics: Chords.lyrics(fromChart: chart))
            noteSheet = .view
        } catch {
            self.error = AITools.message(for: error)
        }
    }

    private func keyChip(_ k: String) -> some View {
        Button { keySheet = KeyEdit(key: k) } label: {
            HStack(spacing: 5) {
                Text(Song.shortKey(k)).font(.subheadline.weight(.bold))
                if currentPreferred == k { Image(systemName: "star.fill").font(.caption2).foregroundStyle(Theme.accentLight) }
                if let n = keyNotes[k], !n.isEmpty { Text(n).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                Image(systemName: "pencil").font(.caption2).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(currentPreferred == k ? Theme.accent.opacity(0.15) : .clear, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(currentPreferred == k ? Theme.accent.opacity(0.6) : Color.secondary.opacity(0.35)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Key of \(Song.shortKey(k))\(currentPreferred == k ? ", preferred" : "")")
    }

    private var detailsStep: some View {
        Form {
            // Arrangement, Keys, Worship Leader Note, Band Note, Song Filters, Audio, Delete Song
            Section {
                NavigationLink { songOrderEditor } label: {
                    HStack {
                        Text("Arrangement")
                        Spacer()
                        Text(currentOrder.isEmpty ? "No sections yet" : currentOrder.map { SongViewer.abbreviate($0) }.joined(separator: " · "))
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                .disabled(lyricOrder.isEmpty)
            } footer: {
                if lyricOrder.isEmpty { Text("Mark sections in the Chord Chart, e.g. [Verse 1] and [Chorus], to arrange them.") }
            }

            Section {
                if key.isEmpty {
                    Text("Set the song's Key on the Chord Chart step to add other keys.").foregroundStyle(.secondary)
                } else {
                    fieldRow("Song key") { keyChip(key) }
                    fieldRow("Other keys") {
                        let others = otherKeys.sorted().filter { $0 != key }
                        if others.isEmpty {
                            Text("None yet").font(.caption).foregroundStyle(.secondary)
                        } else {
                            FlowLayout(spacing: 6) { ForEach(others, id: \.self) { keyChip($0) } }
                        }
                    }
                }
            } header: {
                HStack {
                    Text("Keys")
                    Spacer()
                    Button { keySheet = KeyEdit(key: nil) } label: { Label("Add Key", systemImage: "plus") }
                        .buttonStyle(.chipSmall)
                        .disabled(key.isEmpty)
                }
            } footer: {
                Text("★ The Song Library opens songs in the preferred key. Tap a key for its note.")
            }

            notesSection

            Section {
                fieldRow("Rotation", center: true) {
                    Toggle("On the Rotation List", isOn: $rotation).font(.subheadline)
                }
                fieldRow("Language") {
                    Menu {
                        Picker("Language", selection: $language) {
                            Text("Not set").tag("")
                            ForEach(Self.languages + (language.isEmpty || Self.languages.contains(language) ? [] : [language]), id: \.self) { Text($0).tag($0) }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Text(language.isEmpty ? "Not set" : language).foregroundStyle(language.isEmpty ? .secondary : .primary)
                            Image(systemName: "chevron.up.chevron.down").font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                }
                fieldRow("Themes") {
                    chips(options: songThemes + themes.filter { !songThemes.contains($0) }.sorted(), builtIn: songThemes, selected: $themes, addLabel: "Theme") {
                        newTag = .theme
                    }
                }
                fieldRow("Occasion") {
                    chips(options: Self.occasionList + occasions.filter { !Self.occasionList.contains($0) }.sorted(), builtIn: Self.occasionList, selected: $occasions, addLabel: "Occasion") {
                        newTag = .occasion
                    }
                }
            } header: { Text("Song Filters") } footer: { Text("Occasion songs are left out of the library's default view.") }

            recordingSection

            if song != nil {
                Section { Button("Delete Song", role: .destructive) { confirmDelete = true } }
            }
        }
    }

    /// Chips to tick on and off; ones added for this song (not in `builtIn`) have an × to delete them.
    private func chips(options: [String], builtIn: [String] = [], selected: Binding<Set<String>>, addLabel: String, onAdd: @escaping () -> Void) -> some View {
        FlowLayout(spacing: 6) {
            ForEach(options, id: \.self) { o in
                let on = selected.wrappedValue.contains(o)
                let custom = !builtIn.isEmpty && !builtIn.contains(o)
                Button {
                    if on { selected.wrappedValue.remove(o) } else { selected.wrappedValue.insert(o) }
                } label: {
                    HStack(spacing: 4) {
                        Text(o)
                        if custom { Image(systemName: "xmark").font(.caption2.weight(.bold)) }
                    }
                    .font(.subheadline)
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .foregroundStyle(on ? Theme.accentLight : .secondary)
                    .background(on ? Theme.accent.opacity(0.25) : .clear, in: Capsule())
                    .overlay(Capsule().stroke(on ? Theme.accent : Color.secondary.opacity(0.4)))
                }
                .buttonStyle(.plain)
            }
            Button { onAdd() } label: {
                Label(addLabel, systemImage: "plus").font(.subheadline)
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .foregroundStyle(.secondary)
                    .overlay(Capsule().strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [3])).foregroundStyle(Color.secondary.opacity(0.5)))
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 2)
    }

    // MARK: - AI

    private func lookUp(silent: Bool) async {
        guard isPro, !title.isEmpty else { return }
        aiWorking = "Looking up…"
        defer { aiWorking = nil }
        do {
            let d = try await AITools.lookUp(title: title, artist: artist)
            var filled: [String] = []
            if let k = d.key, !k.isEmpty, key.isEmpty { key = MusicKeys.normalise(k); filled.append("key") }
            if let b = d.bpm, bpm.isEmpty { bpm = String(b); filled.append("tempo") }
            if let w = d.songwriters, !w.isEmpty, author.isEmpty { author = w; filled.append("writers") }
            if !filled.isEmpty { note = "Filled in " + filled.joined(separator: ", ") + " — check them in Details." }
        } catch {
            if !silent { self.error = AITools.message(for: error) }
        }
    }

    private func cleanUp() async {
        aiWorking = "Cleaning up…"
        defer { aiWorking = nil }
        do {
            let cleaned = try await AITools.cleanUp(lyrics)
            commitView(); editKey = ""; viewText = ""
            await chartFromLyrics(cleaned)
        } catch { self.error = AITools.message(for: error) }
    }

    private func translate() async {
        aiWorking = "Translating…"
        defer { aiWorking = nil }
        do {
            let t = try await AITools.translate(lyrics)
            if let lang = t.language, !lang.isEmpty, language.isEmpty { language = lang }
            guard let text = t.text, !text.isEmpty else {
                note = t.language.map { "These lyrics are in \($0)." } ?? "Nothing to translate."
                return
            }
            translations.append(Translation(title: "English Translation", text: text))
            translationsTouched = true
            if slideTranslation.isEmpty { slideTranslation = "English Translation" }
            note = "Added an English translation."
        } catch {
            self.error = AITools.message(for: error)
        }
    }

    // MARK: - Import

    private func importFile(_ result: Result<URL, Error>) async {
        guard case .success(let url) = result else { return }
        importing = true
        defer { importing = false }
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        do {
            let data = try Data(contentsOf: url)
            let reply: ImportReply
            if url.pathExtension.lowercased() == "pdf" {
                reply = try await StaffListAPI.shared.upload("songs/import-pdf", data: data, query: ["filename": url.lastPathComponent], as: ImportReply.self)
            } else {
                reply = try await StaffListAPI.shared.post("songs/parse", ParseRequest(text: String(decoding: data, as: UTF8.self), filename: url.lastPathComponent), as: ImportReply.self)
            }
            guard reply.status == "ready", let s = reply.song else {
                note = reply.message ?? "Couldn't read that file."
                return
            }
            if let v = s.title, !v.isEmpty { title = v }
            if let v = s.artist, !v.isEmpty { artist = v }
            if let v = s.key, !v.isEmpty { key = MusicKeys.normalise(v) }
            if let v = s.bpm?.value, !v.isEmpty { bpm = v }
            if let v = s.ccli_number, !v.isEmpty { ccli = v }
            if let v = s.author, !v.isEmpty { author = v }
            if let v = s.copyright, !v.isEmpty { copyright = v }
            editKey = ""; viewText = ""
            chart = (s.chord_chart ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? (s.raw_lyrics ?? "") : (s.chord_chart ?? "")
            order = []; orderTouched = false
            note = "Imported \(url.lastPathComponent). " + (reply.message ?? "")
            startReview("chart")
        } catch {
            note = error.localizedDescription
        }
    }

    // MARK: - Save and delete

    /// Next on a song that's already in the library saves what's done so far (and the offline copy),
    /// without closing; a new song is saved with Save Song.
    /// After the Lyrics step changes the lyrics (a section removed, added or renamed), the
    /// arrangement and the chord chart follow: removed sections drop out, new ones are added, and
    /// chords already placed are kept (songs/chart). A custom order is kept for the sections still
    /// there; an order that was just the old lyrics' order becomes the new lyrics' order.
    private func lyricsChanged() {
        guard lyrics != syncedLyrics else { return }
        let sections = lyricSections(lyrics)
        let oldDefault = lyricSections(syncedLyrics)
        if !order.isEmpty {
            if order == oldDefault {
                order = []      // follow the lyrics
            } else {
                var kept = order.filter { sections.contains($0) }
                for s in sections where !kept.contains(s) { kept.append(s) }
                order = kept
            }
        }
        syncedLyrics = lyrics
    }

    private func next() {
        let target = Step(rawValue: step.rawValue + 1) ?? .details
        let done = step
        if song != nil, canSave { Task { await save(stayOpen: true, at: done) } }
        step = target
    }

    private func save(markReady: Bool = false, stayOpen: Bool = false, at: Step? = nil) async {
        saving = true
        defer { saving = false }
        if step == .chart { commitView() }
        let words = Chords.lyrics(fromChart: chart)
        // Saving counts as having gone through the step you're on.
        var r = ticked(review, step: at ?? step)
        // Save Song after going through every step (all checks done) also marks an imported
        // song Ready; with a step skipped it stays in review. (Quiet saves on Next don't.)
        let allChecked = r.map { rv in SongReview.checks.allSatisfy { rv.checks[$0.key] == true } } ?? false
        if (markReady || (!stayOpen && allChecked)), r != nil, r?.status == "needs_review" || markReady {
            r?.status = "ready"
            r?.reviewedAt = ISO8601DateFormatter().string(from: .now)
            r?.reviewedBy = (session.user?.userMetadata["full_name"]?.stringValue) ?? session.user?.email ?? ""
        }
        review = r
        let request = SongSaveRequest(
            id: song?.id,
            church_id: song == nil ? session.currentTeam?.id : nil,
            title: title, artist: artist, ccli_number: ccli,
            raw_lyrics: words.isEmpty ? lyrics : words, lines_per_slide: linesPerSlide, chord_chart: chart,
            arrangement: orderTouched ? order.filter { lyricSections(words).contains($0) } : nil,
            metadata: metadataPatch(review: r)
        )
        do {
            let reply = try await StaffListAPI.shared.post("songs/save", request, as: SongSaveReply.self)
            onSaved(reply.song)
            NotificationCenter.default.post(name: .songsChanged, object: nil)
            let saved = reply.song, team = session.currentTeam?.id
            Task.detached(priority: .utility) { await OfflineStore.songSaved(saved, team: team) }
            if !stayOpen { dismiss() }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func metadataPatch(review: SongReview?) -> JSONObject {
        var m: JSONObject = [:]
        if let review { m["review"] = review.json }
        m["key"] = .string(key)
        m["bpm"] = .string(bpm)
        m["author"] = .string(author)
        m["copyright"] = .string(copyright)
        m["youtube_url"] = .string(youtube.trimmingCharacters(in: .whitespaces))
        m["leader_note"] = leaderNote.map { $0.json } ?? .null
        m["leader_notes"] = .string("")
        m["band_note"] = .string(bandNote.trimmingCharacters(in: .whitespacesAndNewlines))
        let vid = SongAudioButton.videoID(youtube) ?? ""
        m["youtube_title"] = .string(!vid.isEmpty && vid == ytInfoFor ? ytTitle : "")
        m["youtube_channel"] = .string(!vid.isEmpty && vid == ytInfoFor ? ytChannel : "")
        // Only sections that are still in the lyrics.
        let present = Set(lyricSections(lyrics))
        var lines: JSONObject = [:]
        for (k, v) in sectionLines where present.contains(k) && v != linesPerSlide { lines[k] = .integer(v) }
        m["section_lines"] = .object(lines)
        var breaks: JSONObject = [:]
        for (k, v) in lineChoices {
            switch v {
            case .after(let n): breaks[k] = .integer(n)
            case .keepWhole: breaks[k] = .string("none")
            }
        }
        m["line_breaks"] = .object(breaks)
        m["auto_line_breaks"] = .bool(autoBreaks)
        m["themes"] = .array(themes.sorted().map { AnyJSON.string($0) })
        m["occasions"] = .array(occasions.sorted().map { AnyJSON.string($0) })
        m["rotation"] = .bool(rotation)
        if !language.isEmpty { m["language"] = .string(language) }
        let keys = key.isEmpty ? [] : otherKeys.sorted()
        m["transposed_keys"] = .array(keys.map { AnyJSON.string($0) })
        var notes: JSONObject = [:]
        for (k, v) in keyNotes where !v.trimmingCharacters(in: .whitespaces).isEmpty && (k == key || keys.contains(k)) {
            notes[k] = .string(v.trimmingCharacters(in: .whitespaces))
        }
        m["key_notes"] = .object(notes)
        m["preferred_key"] = .string(preferredKey == key || keys.contains(preferredKey) ? preferredKey : "")
        let titles = translations.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.map(\.title)
        m["slide_translation"] = .string(titles.contains(slideTranslation) ? slideTranslation : "")
        if translationsTouched {
            var list: [AnyJSON] = []
            for t in translations where !t.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                var o: JSONObject = [:]
                o["title"] = .string(t.title)
                o["text"] = .string(t.text)
                list.append(.object(o))
            }
            m["translations"] = .array(list)
        }
        return m
    }

    private func delete() async {
        guard let song else { return }
        do {
            try await supabase.from("songs").delete().eq("id", value: song.id).execute()
            NotificationCenter.default.post(name: .songsChanged, object: nil)
            dismiss()
            onDeleted()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct TrailingIcon: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) { configuration.title; configuration.icon }
    }
}

/// Wraps chips onto as many lines as they need.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0, maxX: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > width { x = 0; y += rowHeight + spacing; rowHeight = 0 }
            x += s.width + spacing
            maxX = max(maxX, x - spacing)
            rowHeight = max(rowHeight, s.height)
        }
        return CGSize(width: min(maxX, width), height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, rowHeight: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > bounds.minX && x + s.width > bounds.maxX { x = bounds.minX; y += rowHeight + spacing; rowHeight = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
            x += s.width + spacing
            rowHeight = max(rowHeight, s.height)
        }
    }
}
