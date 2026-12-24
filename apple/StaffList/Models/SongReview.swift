import Foundation
import Supabase

/// "Needs Review" for imported songs — the same record and rules as the web (src/lib/songReview.js).
/// A song brought in by an import starts as needs_review; each check ticks as the leader goes through
/// that step (they can untick it), and Mark as Ready finishes it. No record = ready.
struct SongReview: Codable, Hashable, Sendable {
    var status: String
    var checks: [String: Bool]
    var source: String?
    var importedAt: String?
    var reviewedAt: String?
    var reviewedBy: String?

    enum CodingKeys: String, CodingKey {
        case status, checks, source
        case importedAt = "imported_at"
        case reviewedAt = "reviewed_at"
        case reviewedBy = "reviewed_by"
    }

    init(status: String, checks: [String: Bool] = [:], source: String?, importedAt: String?, reviewedAt: String? = nil, reviewedBy: String? = nil) {
        self.status = status; self.checks = checks; self.source = source
        self.importedAt = importedAt; self.reviewedAt = reviewedAt; self.reviewedBy = reviewedBy
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = (try? c.decodeIfPresent(String.self, forKey: .status)) ?? "ready"
        checks = (try? c.decodeIfPresent([String: Bool].self, forKey: .checks)) ?? [:]
        source = try? c.decodeIfPresent(String.self, forKey: .source)
        importedAt = try? c.decodeIfPresent(String.self, forKey: .importedAt)
        reviewedAt = try? c.decodeIfPresent(String.self, forKey: .reviewedAt)
        reviewedBy = try? c.decodeIfPresent(String.self, forKey: .reviewedBy)
    }

    var needsReview: Bool { status == "needs_review" }

    static func imported(_ source: String) -> SongReview {
        SongReview(status: "needs_review", source: source, importedAt: ISO8601DateFormatter().string(from: .now))
    }

    struct Check: Identifiable, Hashable { let key: String; let label: String; let step: Int; let hint: String; var id: String { key } }
    /// Steps: 1 Chord Chart, 2 Slides, 3 Arrangement, 4 Details (same as src/lib/songReview.js).
    static let checks: [Check] = [
        Check(key: "lyrics", label: "Chord Chart", step: 1, hint: "Song details, key, words, chords and section labels"),
        Check(key: "slides", label: "Slides", step: 2, hint: "Lines per slide, long lines, translation"),
        Check(key: "arrangement", label: "Arrangement", step: 3, hint: "Section order matches how you sing it"),
        Check(key: "details", label: "Details", step: 4, hint: "Worship leader notes"),
        Check(key: "key", label: "Keys & Filters", step: 4, hint: "Other keys, preferred key, themes, occasion, language"),
    ]

    var doneCount: Int { Self.checks.filter { checks[$0.key] == true }.count }

    var json: AnyJSON {
        var o: JSONObject = ["status": .string(status), "checks": .object(checks.mapValues { .bool($0) })]
        if let source { o["source"] = .string(source) }
        if let importedAt { o["imported_at"] = .string(importedAt) }
        if let reviewedAt { o["reviewed_at"] = .string(reviewedAt) }
        if let reviewedBy { o["reviewed_by"] = .string(reviewedBy) }
        return .object(o)
    }

    /// Likely problems per check, so the review is quicker (same rules as the web).
    static func hints(lyrics: String, slides: [[String]], artist: String, ccli: String, chart: String,
                      key: String, bpm: String, language: String, hasTranslation: Bool) -> [String: [String]] {
        var h: [String: [String]] = [:]
        let lines = lyrics.components(separatedBy: "\n")
        if !lyrics.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           !lines.contains(where: { let t = $0.trimmingCharacters(in: .whitespaces); return t.hasPrefix("[") && t.hasSuffix("]") && t.count > 2 }) {
            h["lyrics", default: []].append("No [Section] labels yet")
        }
        let long = slides.reduce(0) { $0 + $1.filter { $0.count > 60 }.count }
        if long > 0 { h["slides", default: []].append("\(long) line\(long == 1 ? "" : "s") may be too long to fit on a slide") }
        let chordRx = try? NSRegularExpression(pattern: #"(^|\s)[A-G](#|b)?(m|maj|min|dim|aug|sus|add)?\d*(/[A-G](#|b)?)?(?=\s|$)"#)
        let hasChord = chart.components(separatedBy: "\n").contains { l in
            chordRx?.firstMatch(in: l, range: NSRange(l.startIndex..., in: l)) != nil
        }
        if !hasChord { h["lyrics", default: []].append("No chords yet") }
        if key.isEmpty { h["lyrics", default: []].append("No key set") }
        if bpm.trimmingCharacters(in: .whitespaces).isEmpty { h["lyrics", default: []].append("No tempo (BPM)") }
        if artist.trimmingCharacters(in: .whitespaces).isEmpty { h["lyrics", default: []].append("No artist") }
        if ccli.trimmingCharacters(in: .whitespaces).isEmpty { h["lyrics", default: []].append("No CCLI number") }
        if !language.isEmpty, language != "English", !hasTranslation { h["slides", default: []].append("\(language) song with no translation") }
        return h
    }
}

extension Song {
    var needsReview: Bool { metadata?.review?.needsReview == true }
}
