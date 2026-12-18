import Foundation

/// Long lyric lines on slides — the same rules as the web (src/lib/lineBreaks.js).
///
/// A long line shows on the slide as two rows so the text stays large. Only the slide changes: the
/// lyrics and the chord chart keep the line whole, and it still counts as one line per slide.
/// The split goes at a comma / period / semicolon / dash near the middle, else before a joining
/// word ("and", "in"…), else where the two rows are most even — or where the leader chose in the
/// Slides step, or nowhere ("keep on one line"). Stored on the song: `line_breaks` and
/// `auto_line_breaks`. Presented slides are split by the server, so this file is for the Slides
/// step's preview and choices.
enum LineBreaks {
    static let longLine = 30
    private static let minWords = 4
    private static let join: Set<String> = ["and", "but", "or", "nor", "for", "so", "yet", "to", "in", "on", "with", "that",
                                            "who", "when", "where", "while", "till", "until", "as", "from", "through", "like",
                                            "because", "if"]

    /// The line without a "-2X" repeat mark (the band's mark; slides leave it out).
    static func stripRepeat(_ line: String) -> String {
        guard let r = line.range(of: #"\s*[-–—]\s*(\d+)\s*[xX×]\s*$"#, options: .regularExpression) else { return line }
        return String(line[..<r.lowerBound])
    }

    static func key(_ line: String) -> String {
        stripRepeat(line).split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
    }

    static func words(_ line: String) -> [String] { line.split(whereSeparator: \.isWhitespace).map(String.init) }

    static func isLong(_ line: String) -> Bool {
        let text = stripRepeat(line).trimmingCharacters(in: .whitespaces)
        return text.count > longLine && words(text).count >= minWords
    }

    /// Words before the automatic split, or nil to keep the line whole.
    static func autoBreakAt(_ line: String) -> Int? {
        guard isLong(line) else { return nil }
        let w = words(stripRepeat(line))
        let total = w.joined(separator: " ").count
        var best: (k: Int, longest: Int)?
        var punct: (k: Int, off: Double)?
        var joiner: (k: Int, off: Double)?
        for k in 1..<w.count {
            let left = w[0..<k].joined(separator: " ").count
            let longest = max(left, total - left - 1)
            if best == nil || longest < best!.longest { best = (k, longest) }
            let ratio = Double(left) / Double(total)
            guard ratio >= 0.3 && ratio <= 0.7 else { continue }
            let off = abs(ratio - 0.5)
            let endsPhrase = w[k - 1].range(of: #"[,.;:!?)\]]$"#, options: .regularExpression) != nil
                || w[k].range(of: #"^[-–—]$"#, options: .regularExpression) != nil
            if endsPhrase {
                if punct == nil || off < punct!.off { punct = (k, off) }
            } else if join.contains(w[k].lowercased().filter { $0.isLetter || $0 == "'" }) {
                if joiner == nil || off < joiner!.off { joiner = (k, off) }
            }
        }
        return punct?.k ?? joiner?.k ?? best?.k
    }

    enum Source { case auto, manual, whole }

    /// Where a line splits: words before the split (nil = one row) and why.
    static func breakFor(_ line: String, choices: [String: LineBreakChoice], auto: Bool) -> (at: Int?, source: Source?) {
        switch choices[key(line)] {
        case .keepWhole?: return (nil, .whole)
        case .after(let k)? where k > 0 && k < words(line).count: return (k, .manual)
        default:
            guard auto, let k = autoBreakAt(line) else { return (nil, nil) }
            return (k, .auto)
        }
    }

    static func rows(_ line: String, choices: [String: LineBreakChoice], auto: Bool) -> [String] {
        guard let at = breakFor(line, choices: choices, auto: auto).at else { return [line] }
        let w = words(line)
        return [w[0..<at].joined(separator: " "), w[at...].joined(separator: " ")]
    }

    /// A slide's lines split into rows; a translation line stays under the second row.
    static func split(lines: [String], subs: [String?]?, choices: [String: LineBreakChoice], auto: Bool) -> (lines: [String], subs: [String?]?) {
        var outLines: [String] = []
        var outSubs: [String?] = []
        for (i, line) in lines.enumerated() {
            let r = rows(line, choices: choices, auto: auto)
            for (j, row) in r.enumerated() {
                outLines.append(row)
                outSubs.append(j == r.count - 1 ? (subs?.indices.contains(i) == true ? subs![i] : nil) : nil)
            }
        }
        return (outLines, subs == nil ? nil : outSubs)
    }
}

/// One line's split, as stored in `line_breaks`: a number of words, or "none" (keep on one line).
enum LineBreakChoice: Codable, Hashable, Sendable {
    case after(Int)
    case keepWhole

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let n = try? c.decode(Int.self) { self = .after(n) } else { self = .keepWhole }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .after(let n): try c.encode(n)
        case .keepWhole: try c.encode("none")
        }
    }
}
