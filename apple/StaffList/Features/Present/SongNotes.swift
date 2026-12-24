import SwiftUI
import Supabase

/// A song's notes (src/lib/songNotes.js, src/components/songs/SongNotes.jsx):
///   the Worship Leader Note — summary, reflection, Scripture — written by AI, then editable;
///   the Band Note — plain text everyone in the set sees.
enum SongNotes {
    private struct MetaRow: Decodable { let metadata: JSONObject? }

    /// Saves fields of a song's metadata without touching the rest (reads it first).
    static func save(songID: UUID, _ patch: JSONObject) async throws {
        let rows: [MetaRow] = try await supabase.from("songs").select("metadata").eq("id", value: songID).execute().value
        var meta = rows.first?.metadata ?? [:]
        for (k, v) in patch { meta[k] = v }
        let update: JSONObject = ["metadata": .object(meta)]
        try await supabase.from("songs").update(update).eq("id", value: songID).execute()
        NotificationCenter.default.post(name: .songsChanged, object: nil)
    }

    /// AI writes a Worship Leader Note for the song.
    static func write(title: String, artist: String, lyrics: String) async throws -> LeaderNote {
        let n = try await AITools.worshipNote(title: title, artist: artist, lyrics: lyrics)
        return LeaderNote(summary: n.summary, reflection: n.reflection, verses: n.verses.map { .init(reference: $0.reference, text: $0.text) })
    }
}

/// The Worship Leader Note: title, Summary, Reflection, Scripture. Editors can edit it.
struct LeaderNoteSheet: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    var artist: String = ""
    @State var note: LeaderNote
    var canEdit = false
    var startEditing = false
    var onSave: (LeaderNote) async throws -> Void

    @State private var editing = false
    @State private var summary = ""
    @State private var reflection = ""
    @State private var versesText = ""
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Group {
                if editing {
                    Form {
                        Section("Summary") { TextField("Summary", text: $summary, axis: .vertical).lineLimit(3...10) }
                        Section("Reflection") { TextField("Reflection", text: $reflection, axis: .vertical).lineLimit(4...16) }
                        Section {
                            TextField("Psalm 100:4 — Enter into his gates with thanksgiving…", text: $versesText, axis: .vertical).lineLimit(3...12)
                        } header: { Text("Scripture") } footer: { Text("One verse per line: the reference, a dash, then the verse.") }
                        if let error { Text(error).foregroundStyle(.red) }
                    }
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 22) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(title).font(.title.bold())
                                if !artist.isEmpty { Text(artist).foregroundStyle(.secondary) }
                            }
                            if !note.summary.isEmpty { part("Summary") { Text(note.summary).font(.title3) } }
                            if !note.reflection.isEmpty { part("Reflection") { Text(note.reflection).font(.title3) } }
                            if !note.verses.isEmpty {
                                part("Scripture") {
                                    ForEach(Array(note.verses.enumerated()), id: \.offset) { _, v in
                                        VStack(alignment: .leading, spacing: 4) {
                                            Text(v.reference).font(.headline).foregroundStyle(Color(red: 0.67, green: 0.78, blue: 0.9))
                                            if !v.text.isEmpty { Text("“\(v.text)”").italic().font(.system(.title3, design: .serif)).foregroundStyle(.secondary) }
                                        }
                                    }
                                    Text("Scripture: King James Version.").font(.caption2).foregroundStyle(.secondary)
                                }
                            }
                        }
                        .padding(24)
                        .frame(maxWidth: 720, alignment: .leading)
                        .frame(maxWidth: .infinity)
                    }
                }
            }
            .navigationTitle("Worship Leader Note")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if editing {
                        HeaderTextButton("Cancel") { editing = false; load() }.disabled(saving)
                    } else {
                        HeaderIconButton("Close", systemImage: "xmark") { dismiss() }
                    }
                }.headerIconItem()
                ToolbarItem(placement: .confirmationAction) {
                    if editing {
                        if saving { ProgressView() } else { HeaderTextButton("Save") { Task { await save() } } }
                    } else if canEdit {
                        HeaderTextButton("Edit") { load(); editing = true }
                    }
                }.headerIconItem()
            }
        }
        .preferredColorScheme(.dark)
        .onAppear { load(); if startEditing && canEdit { editing = true } }
    }

    private func load() {
        summary = note.summary; reflection = note.reflection; versesText = note.versesText
    }

    private func save() async {
        saving = true; error = nil
        defer { saving = false }
        let n = LeaderNote(summary: summary.trimmingCharacters(in: .whitespacesAndNewlines),
                           reflection: reflection.trimmingCharacters(in: .whitespacesAndNewlines),
                           verses: LeaderNote.verses(from: versesText))
        do {
            try await onSave(n)
            note = n
            editing = false
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func part<C: View>(_ heading: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(heading.uppercased()).font(.caption.bold()).tracking(1.5).foregroundStyle(Color(red: 0.78, green: 0.67, blue: 0.39))
            content()
        }
    }
}

/// Song Viewer: small see-through buttons in the corner (above the recording's play button when
/// there is one). Band Note opens a small panel; Worship Leader Note opens full screen.
struct SongNoteButtons: View {
    let song: Song
    var showLeader = true
    var aboveAudio = false
    var canEdit = false

    @State private var leader: LeaderNote?
    @State private var band = ""
    @State private var bandOpen = false
    @State private var leaderOpen = false

    var body: some View {
        Group {
            if bandOpen {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 8) {
                        Image(systemName: "guitars").foregroundStyle(.cyan.opacity(0.85))
                        Text("BAND NOTE").font(.caption.weight(.semibold)).foregroundStyle(.white.opacity(0.8))
                        Spacer()
                        Button { withAnimation(.snappy) { bandOpen = false } } label: {
                            Image(systemName: "xmark").font(.caption.weight(.bold)).frame(width: 28, height: 28)
                        }
                        .buttonStyle(.plain).foregroundStyle(.white.opacity(0.7))
                        .accessibilityLabel("Close Band Note")
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    Divider().overlay(Color.white.opacity(0.15))
                    ScrollView {
                        Text(band).font(.callout).foregroundStyle(.white)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                    }
                    .frame(maxHeight: 260)
                }
                .frame(maxWidth: 360)
                .background(.black.opacity(0.82), in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.12)))
            } else {
                VStack(spacing: 8) {
                    if !band.isEmpty {
                        round("guitars", .cyan, "Band Note") { withAnimation(.snappy) { bandOpen = true } }
                    }
                    if showLeader, leader != nil {
                        round("note.text", .yellow, "Worship Leader Note") { leaderOpen = true }
                    }
                }
            }
        }
        .padding(.trailing, 10)
        .padding(.bottom, aboveAudio ? 60 : 10)
        .onAppear { load() }
        .onChange(of: song) { load() }
        .fullScreenCover(isPresented: $leaderOpen) {
            if let leader {
                LeaderNoteSheet(title: song.title, artist: song.artist ?? "", note: leader, canEdit: canEdit) { n in
                    try await SongNotes.save(songID: song.id, ["leader_note": n.json, "leader_notes": .string("")])
                    self.leader = n.isEmpty ? nil : n
                }
            }
        }
    }

    private func load() {
        leader = song.metadata?.savedLeaderNote
        band = song.metadata?.savedBandNote ?? ""
    }

    private func round(_ symbol: String, _ tint: Color, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(tint.opacity(0.85))
                .frame(width: 40, height: 40)
                .background(.black.opacity(0.35), in: Circle())
                .overlay(Circle().stroke(.white.opacity(0.15)))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}
