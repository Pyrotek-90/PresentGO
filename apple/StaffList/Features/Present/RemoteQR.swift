import SwiftUI
import CoreImage.CIFilterBuiltins

/// The phone remote: a QR code for stafflist.app/sets/<id>/remote. A phone scans it with the
/// camera, signs in if needed, and controls this presentation (Prev / Next / Blank, sections and
/// songs) through the same live channel the screens already use. Works with the iPad and the Mac.
enum PhoneRemote {
    static func url(for setID: UUID) -> URL {
        URL(string: "https://stafflist.app/sets/\(setID.uuidString.lowercased())/remote")!
    }

    static func qrImage(for url: URL) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(url.absoluteString.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)),
              let cg = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}

/// The QR code on a white card, with the link under it.
struct RemoteQRCard: View {
    let setID: UUID
    var size: CGFloat = 180

    var body: some View {
        let url = PhoneRemote.url(for: setID)
        VStack(spacing: 10) {
            if let image = PhoneRemote.qrImage(for: url) {
                Image(uiImage: image)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
                    .frame(width: size, height: size)
                    .padding(12)
                    .background(.white, in: RoundedRectangle(cornerRadius: 12))
                    .accessibilityLabel("QR code for the phone remote")
            }
            Text(url.absoluteString.replacingOccurrences(of: "https://", with: ""))
                .font(.caption).foregroundStyle(Theme.muted)
                .textSelection(.enabled)
                .multilineTextAlignment(.center)
        }
    }
}

/// From the presenter's header: the QR code to pair a phone mid-service.
struct RemoteSheet: View {
    let setID: UUID
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                Text("Scan with your phone's camera to control this presentation from the phone: Prev, Next, Blank, sections and songs. Any team member who can see this set can use it.")
                    .font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                RemoteQRCard(setID: setID, size: 240)
                Text("This \(MacDisplays.isMac ? "Mac" : "iPad") stays in charge: if the phone disconnects, the screens stay where they are.")
                    .font(.caption).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                Spacer(minLength: 0)
            }
            .padding(24)
            .frame(maxWidth: 480)
            .navigationTitle("Phone Remote")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .preferredColorScheme(.dark)
    }
}
