import SwiftUI
import Supabase

/// Share Link (Present → Share Link): a random link for the day of the set to a public Song Viewer
/// of its songs, lyrics only (stafflist.app/l/<token>, src/pages/SharedSet.jsx). For phones in the
/// room when there's no TV or Wi-Fi to mirror. One link per set per day; the database makes it
/// (create_set_share) and checks the day when it's opened (shared_set). Solo and up.
enum SetShareLink {
    struct Link: Equatable { let url: URL; let validOn: String }

    private struct Params: Encodable { let p_set: UUID; let p_today: String; let p_tz: String }
    private struct Row: Decodable { let token: String; let valid_on: String }

    static func create(setID: UUID) async throws -> Link {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        let params = Params(p_set: setID, p_today: f.string(from: Date()), p_tz: TimeZone.current.identifier)
        let rows: [Row] = try await supabase.rpc("create_set_share", params: params).execute().value
        guard let row = rows.first, let url = URL(string: "https://stafflist.app/l/\(row.token)") else {
            throw NSError(domain: "StaffList", code: 1, userInfo: [NSLocalizedDescriptionKey: "Couldn't make the link."])
        }
        return Link(url: url, validOn: row.valid_on)
    }

    /// "Thursday, December 25" for a yyyy-MM-dd date.
    static func dayText(_ ymd: String) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        guard let d = f.date(from: ymd) else { return ymd }
        return d.formatted(.dateTime.weekday(.wide).month(.wide).day())
    }
}

/// The link as a QR code, with Copy, Share and Open.
struct ShareLinkCard: View {
    let setID: UUID
    @State private var link: SetShareLink.Link?
    @State private var error: String?
    @State private var copied = false

    var body: some View {
        VStack(spacing: 14) {
            if let link {
                if let image = PhoneRemote.qrImage(for: link.url) {
                    Image(uiImage: image)
                        .interpolation(.none).resizable().scaledToFit()
                        .frame(width: 220, height: 220)
                        .padding(10)
                        .background(.white, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityLabel("QR code for the shared lyrics link")
                }
                Text(link.url.absoluteString.replacingOccurrences(of: "https://", with: ""))
                    .font(.subheadline.weight(.medium)).textSelection(.enabled).multilineTextAlignment(.center)
                Text("Works on \(SetShareLink.dayText(link.validOn)). No sign-in needed — lyrics only, no chords or notes.")
                    .font(.caption).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                HStack(spacing: 10) {
                    Button {
                        UIPasteboard.general.url = link.url
                        copied = true
                        Task { try? await Task.sleep(for: .seconds(1.8)); copied = false }
                    } label: { Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc") }
                        .buttonStyle(.bordered)
                    ShareLink(item: link.url, subject: Text("Song lyrics for today"), message: Text("Follow along with today's songs:")) {
                        Label("Share", systemImage: "square.and.arrow.up")
                    }
                    .buttonStyle(.borderedProminent)
                    Link(destination: link.url) { Label("Open", systemImage: "safari") }
                        .buttonStyle(.bordered)
                }
            } else if let error {
                Text(error).font(.subheadline).foregroundStyle(.red).multilineTextAlignment(.center)
                Button("Try Again") { Task { await load() } }.buttonStyle(.bordered)
            } else {
                HStack(spacing: 8) { ProgressView(); Text("Making the link…").foregroundStyle(Theme.muted) }
            }
        }
        .frame(maxWidth: .infinity)
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            link = try await SetShareLink.create(setID: setID)
        } catch {
            let msg = error.localizedDescription
            self.error = msg.contains("create_set_share") || msg.contains("schema cache")
                ? "Share Link needs a database update first."
                : msg
        }
    }
}
