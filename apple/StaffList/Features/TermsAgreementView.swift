import SwiftUI

/// Signed in: checks the Terms of Use agreement once per person, and asks for it when needed
/// before showing the app (web: src/components/TermsPrompt.jsx).
struct TermsGate<Content: View>: View {
    @Environment(SessionStore.self) private var session
    @ViewBuilder var content: () -> Content
    @State private var state = "checking"      // checking | agreed | needed

    var body: some View {
        Group {
            switch state {
            case "needed": TermsAgreementView { state = "agreed" }
            case "agreed": content()
            default:
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.black)
            }
        }
        .task(id: session.user?.id) {
            guard let user = session.user else { state = "agreed"; return }
            state = await Terms.agreed(user: user) ? "agreed" : "needed"
        }
    }
}

struct TermsAgreementView: View {
    @Environment(SessionStore.self) private var session
    var onAgreed: () -> Void
    @State private var agreed = false
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                Image("Wordmark").resizable().scaledToFit().frame(height: 64)
                    .foregroundStyle(Color(white: 0.96)).padding(.top, 48)
                    .accessibilityLabel("StaffList")
                VStack(alignment: .leading, spacing: 16) {
                    Label("Terms of Use", systemImage: "scroll").font(.headline)
                    Text("Before you continue, please review and agree to StaffList's Terms of Use and Privacy Policy. In short: your church or team owns its content, and is responsible for having the song licenses it needs (such as CCLI) to copy, display, project, share or stream songs, and for reporting its song use. StaffList's CCLI Report helps with that report but doesn't send it for you.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                    HStack(spacing: 16) {
                        Link("Terms of Use", destination: URL(string: "https://stafflist.app/terms")!)
                        Link("Privacy Policy", destination: URL(string: "https://stafflist.app/privacy")!)
                    }
                    .font(.subheadline)
                    TermsCheckbox(agreed: $agreed, text: "I agree to the Terms of Use and Privacy Policy.")
                    if let error { Text(error).font(.footnote).foregroundStyle(.red) }
                    Button { Task { await agree() } } label: {
                        HStack(spacing: 8) {
                            if saving { ProgressView().tint(.white) }
                            Text("Agree and Continue").font(.system(size: 16, weight: .medium))
                        }
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .foregroundStyle(.white)
                        .background(Theme.accent, in: RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .disabled(!agreed || saving)
                    .opacity(!agreed || saving ? 0.5 : 1)
                    Button("Sign Out") { Task { await session.signOut() } }
                        .font(.subheadline).foregroundStyle(Theme.muted)
                        .frame(maxWidth: .infinity)
                }
                .padding(16)
                .background(Theme.panel, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.border))
            }
            .frame(maxWidth: 440)
            .padding(.horizontal, 20)
            .frame(maxWidth: .infinity)
        }
        .background(Color(white: 0.07).ignoresSafeArea())
        .preferredColorScheme(.dark)
    }

    private func agree() async {
        guard let user = session.user else { return }
        saving = true; error = nil
        defer { saving = false }
        do {
            try await Terms.record(user: user)
            onAgreed()
        } catch {
            self.error = "Couldn't save that. Check your connection and try again."
        }
    }
}

/// A checkbox row: a square that ticks, and the text beside it.
struct TermsCheckbox: View {
    @Binding var agreed: Bool
    let text: LocalizedStringKey

    var body: some View {
        Button { agreed.toggle() } label: {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: agreed ? "checkmark.square.fill" : "square")
                    .font(.title3)
                    .foregroundStyle(agreed ? Theme.accentLight : Theme.muted)
                Text(text).font(.footnote).foregroundStyle(Color(white: 0.85))
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(12)
            .background(Color(white: 0.08), in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.border))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(agreed ? .isSelected : [])
        .accessibilityHint("Required to create an account")
    }
}
