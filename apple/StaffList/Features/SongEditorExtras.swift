import SwiftUI

/// Section labels in the order they appear in lyrics ("[Verse 1]" lines), each once.
func lyricSections(_ lyrics: String) -> [String] {
    var seen = Set<String>()
    var out: [String] = []
    for line in lyrics.components(separatedBy: "\n") {
        let t = line.trimmingCharacters(in: .whitespaces)
        guard t.hasPrefix("["), t.hasSuffix("]"), t.count > 2 else { continue }
        let label = String(t.dropFirst().dropLast()).trimmingCharacters(in: .whitespaces)
        if !label.isEmpty, seen.insert(label).inserted { out.append(label) }
    }
    return out
}

/// A song's order of sections from its saved slides (a labelled slide starts a section).
func slideSequence(_ slides: [Slide]?) -> [String] {
    (slides ?? []).compactMap(\.label)
}

/// Edit an order of sections: drag to reorder, swipe to remove, add any section again
/// (e.g. Verse 1, Chorus, Verse 2, Chorus, Bridge, Chorus). Used for a song's own order and
/// for one set's order of a song.
struct ArrangementEditor: View {
    let title: String
    @Binding var order: [String]
    let sections: [String]
    var resetLabel = "Reset to Lyrics Order"
    var onReset: (() -> Void)? = nil

    var body: some View {
        List {
            Section {
                ForEach(Array(order.enumerated()), id: \.offset) { _, label in
                    Text(label)
                }
                .onMove { order.move(fromOffsets: $0, toOffset: $1) }
                .onDelete { order.remove(atOffsets: $0) }
            } footer: {
                Text("Drag to reorder, swipe to remove. Add a section again to repeat it.")
            }
            Section("Add Section") {
                ForEach(sections, id: \.self) { label in
                    Button {
                        order.append(label)
                    } label: {
                        Label(label, systemImage: "plus.circle")
                    }
                }
            }
            Section {
                Button(resetLabel) {
                    if let onReset { onReset() } else { order = sections }
                }
            }
        }
        .environment(\.editMode, .constant(.active))
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// One translation of a song's lyrics (same [Section] labels and line count as the lyrics, so
/// each line lines up with its lyric line on the slides).
struct TranslationEditorView: View {
    @Binding var translation: Translation
    var onDelete: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            Section("Name") {
                TextField("e.g. English Translation", text: $translation.title)
            }
            Section {
                TextEditor(text: $translation.text)
                    .frame(minHeight: 320)
                    .autocorrectionDisabled()
            } header: {
                Text("Text")
            } footer: {
                Text("Keep the same [Section] labels and one line per lyric line.")
            }
            Section {
                Button("Delete Translation", role: .destructive) {
                    onDelete()
                    dismiss()
                }
            }
        }
        .navigationTitle(translation.title.isEmpty ? "Translation" : translation.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Choose the other keys a team plays a song in.
struct KeyListPicker: View {
    let original: String
    @Binding var selected: Set<String>

    var body: some View {
        List {
            Section {
                ForEach(MusicKeys.options(like: original).filter { $0 != original }, id: \.self) { key in
                    Button {
                        if selected.contains(key) { selected.remove(key) } else { selected.insert(key) }
                    } label: {
                        HStack {
                            Text(Song.shortKey(key))
                            Spacer()
                            if selected.contains(key) { Image(systemName: "checkmark").foregroundStyle(.tint) }
                        }
                    }
                    .tint(.primary)
                }
            } footer: {
                Text("These show first when choosing a key for a set.")
            }
        }
        .navigationTitle("Other Keys")
        .navigationBarTitleDisplayMode(.inline)
    }
}

let songThemes = ["Worship", "Praise", "Communion", "Offering", "Opening", "Closing", "Prayer", "Salvation", "Healing"]

// MARK: - Translation under slide lines (same matching as the web's src/lib/translationLines.js)

private func tlNorm(_ s: String) -> String {
    let mapped = s.lowercased().unicodeScalars.map { CharacterSet.letters.contains($0) || CharacterSet.decimalDigits.contains($0) ? Character($0) : " " }
    return String(mapped).split(separator: " ").joined(separator: " ")
}
private func tlLabel(_ s: String) -> String { tlNorm(s).replacingOccurrences(of: " ", with: "") }

/// Sections with words, in order: [Section] label + its non-blank lines.
func translationTextSections(_ text: String) -> [(label: String, lines: [String])] {
    var out: [(label: String, lines: [String])] = []
    for raw in text.components(separatedBy: "\n") {
        let t = raw.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("["), t.hasSuffix("]"), t.count > 2 {
            out.append((String(t.dropFirst().dropLast()).trimmingCharacters(in: .whitespaces), []))
            continue
        }
        if t.isEmpty { continue }
        if out.isEmpty { out.append(("", [])) }
        out[out.count - 1].lines.append(t)
    }
    return out.filter { !$0.lines.isEmpty }
}

/// For each slide, the translated line under each of its lines ("" when unknown).
func translationForSlides(_ slides: [Slide], translation: String, lyrics: String) -> [[String]] {
    guard !translation.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !slides.isEmpty else { return slides.map { _ in [] } }
    var origBy: [String: [String]] = [:], transBy: [String: [String]] = [:]
    var origKeys: [String] = [], transKeys: [String] = []
    for s in translationTextSections(lyrics) { let k = tlLabel(s.label); if origBy[k] == nil { origBy[k] = s.lines; origKeys.append(k) } }
    for s in translationTextSections(translation) { let k = tlLabel(s.label); if transBy[k] == nil { transBy[k] = s.lines; transKeys.append(k) } }
    func transFor(_ key: String) -> [String] {
        if let t = transBy[key] { return t }
        if let i = origKeys.firstIndex(of: key), transKeys.indices.contains(i) { return transBy[transKeys[i]] ?? [] }
        return []
    }
    var key = origKeys.first ?? "", ptr = 0
    return slides.map { slide in
        if let l = slide.label, !l.isEmpty { key = tlLabel(l); ptr = 0 }
        let o = origBy[key] ?? [], t = transFor(key)
        return slide.lines.map { line in
            let n = tlNorm(line)
            var j = -1
            if ptr < o.count { for x in ptr..<o.count where tlNorm(o[x]) == n { j = x; break } }
            if j < 0 { j = ptr }
            ptr = j + 1
            return line.trimmingCharacters(in: .whitespaces).isEmpty ? "" : (t.indices.contains(j) ? t[j] : "")
        }
    }
}

/// The chord chart editor: a monospaced text view that knows where the cursor is, so Insert
/// Section can put the label at the cursor's line (SwiftUI's TextEditor can't on iOS 17).
struct ChartTextEditor: UIViewRepresentable {
    @Binding var text: String
    /// Set to a section label to insert it at the cursor; cleared once inserted.
    @Binding var insert: String?

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.font = UIFont.monospacedSystemFont(ofSize: UIFont.preferredFont(forTextStyle: .callout).pointSize, weight: .regular)
        v.adjustsFontForContentSizeCategory = true
        v.autocorrectionType = .no
        v.autocapitalizationType = .none
        v.smartQuotesType = .no
        v.smartDashesType = .no
        v.backgroundColor = .clear
        v.textContainerInset = UIEdgeInsets(top: 8, left: 2, bottom: 8, right: 2)
        v.delegate = context.coordinator
        v.text = text
        return v
    }

    func updateUIView(_ v: UITextView, context: Context) {
        context.coordinator.parent = self
        if v.text != text { v.text = text }
        if let label = insert {
            DispatchQueue.main.async {
                context.coordinator.insertSection(label, in: v)
                insert = nil
            }
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: ChartTextEditor
        init(_ p: ChartTextEditor) { parent = p }

        func textViewDidChange(_ v: UITextView) { parent.text = v.text }

        /// The label goes on the cursor's line if it's empty, otherwise just above that line.
        func insertSection(_ label: String, in v: UITextView) {
            let ns = (v.text ?? "") as NSString
            let cursor = min(v.selectedRange.location, ns.length)
            let line = ns.lineRange(for: NSRange(location: cursor, length: 0))
            let lineText = ns.substring(with: line).trimmingCharacters(in: .whitespacesAndNewlines)
            let tag = "[\(label)]"
            var replaced: NSString
            var caret: Int
            if lineText.isEmpty {
                let ending = ns.substring(with: line).hasSuffix("\n") ? "\n" : (line.location + line.length >= ns.length ? "\n" : "")
                replaced = ns.replacingCharacters(in: line, with: tag + (ending.isEmpty ? "\n" : ending)) as NSString
                caret = line.location + tag.count + 1
            } else {
                let needsGap = line.location > 1 && ns.substring(with: NSRange(location: line.location - 2, length: 2)) != "\n\n"
                let ins = (needsGap && line.location > 0 ? "\n" : "") + tag + "\n"
                replaced = ns.replacingCharacters(in: NSRange(location: line.location, length: 0), with: ins) as NSString
                caret = line.location + (ins as NSString).length
            }
            v.text = replaced as String
            v.selectedRange = NSRange(location: min(caret, replaced.length), length: 0)
            parent.text = v.text
            v.becomeFirstResponder()
        }
    }
}

/// Add a Key (or edit a key's note): pick a key and write a note, e.g. "Male key".
struct AddKeySheet: View {
    @Environment(\.dismiss) private var dismiss
    let songKey: String
    let existing: [String]
    var editing: String? = nil
    var note: String = ""
    /// Editing a key: whether it's the preferred key, and actions to make it preferred or remove it.
    var preferred = false
    var onPreferred: (() -> Void)? = nil
    var onRemove: (() -> Void)? = nil
    var onSave: (String, String) -> Void

    @State private var mode = "Major"
    @State private var picked = ""
    @State private var text = ""

    var body: some View {
        NavigationStack {
            Form {
                if editing == nil {
                    Section("Key") {
                        Picker("Major or minor", selection: $mode) {
                            Text("Major").tag("Major"); Text("Minor").tag("Minor")
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: mode) { picked = "" }
                        let options = (mode == "Minor" ? MusicKeys.minor : MusicKeys.major).filter { $0 != songKey && !existing.contains($0) }
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 6), spacing: 6) {
                            ForEach(options, id: \.self) { k in
                                Button(Song.shortKey(k)) { picked = k }
                                    .font(.subheadline.weight(.semibold))
                                    .frame(maxWidth: .infinity, minHeight: 36)
                                    .foregroundStyle(picked == k ? Theme.accentLight : .primary)
                                    .background(picked == k ? Theme.accent.opacity(0.25) : Color.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
                                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(picked == k ? Theme.accent : .clear))
                                    .buttonStyle(.plain)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
                Section("Note") {
                    TextField("e.g. Male key · Sunday team · Youth", text: $text)
                }
                if editing != nil, onPreferred != nil || onRemove != nil {
                    Section {
                        if let onPreferred {
                            if preferred {
                                Label("Preferred key", systemImage: "star.fill").foregroundStyle(Theme.accentLight)
                            } else {
                                Button { onPreferred(); dismiss() } label: { Label("Make Preferred", systemImage: "star") }
                            }
                        }
                        if let onRemove {
                            Button(role: .destructive) { onRemove(); dismiss() } label: { Label("Remove Key", systemImage: "trash") }
                        }
                    } footer: { Text("The Song Library opens songs in the preferred key.") }
                }
            }
            .navigationTitle(editing.map { "Key of \(Song.shortKey($0))" } ?? "Add a Key")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(editing == nil ? "Save Key" : "Save Note") {
                        onSave(editing ?? picked, text.trimmingCharacters(in: .whitespaces)); dismiss()
                    }
                    .disabled(editing == nil && picked.isEmpty)
                }
            }
            .onAppear {
                text = note
                mode = (editing ?? songKey).contains("Minor") ? "Minor" : "Major"
            }
        }
        .presentationDetents([.medium, .large])
    }
}
