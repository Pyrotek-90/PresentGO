import SwiftUI
import UIKit

// MARK: - Presenting on a Mac with wired displays
//
// On the Mac (Mac Catalyst) a projector or TV plugged in by HDMI / USB-C is an extra display.
// Before presenting, the Presentation Mode screen lists the displays and lets you choose what
// each one shows:
//   • this display (the one with the menu bar) keeps the controller
//   • Audience — only the slide, full screen (what AirPlay does on the iPad)
//   • Stage — the current and next slide, for the singers and band
// Each choice opens its own window, moved onto that display and made full screen. The windows
// close when the presentation ends.
//
// UIKit on the Mac can't list displays or move a window onto one, so this reaches AppKit through
// the Objective-C runtime (NSScreen, NSWindow). Every call checks that the method exists first,
// so a change in macOS can only stop a window being placed, never crash the app.

/// One extra presentation window: what it shows and which display it belongs on.
struct PresentScreen: Codable, Hashable {
    enum Role: String, Codable, CaseIterable, Identifiable {
        case audience, stage
        var id: String { rawValue }
        var title: String { self == .audience ? "Audience" : "Stage" }
        var detail: String {
            self == .audience ? "Only the slide, full screen" : "Current and next slide for the singers and band"
        }
        var icon: String { self == .audience ? "person.3" : "music.mic" }
    }
    var role: Role
    var displayID: String
}

/// A display connected to the Mac.
struct MacDisplay: Identifiable, Hashable {
    let id: String
    let name: String
    /// AppKit global coordinates: origin at the bottom left of the main display.
    let frame: CGRect
    /// The display with the menu bar — it keeps the controller.
    let isMain: Bool
    var sizeText: String { "\(Int(frame.width)) × \(Int(frame.height))" }
}

enum MacDisplays {
    /// True when StaffList runs as the Mac app.
    static var isMac: Bool { ProcessInfo.processInfo.isMacCatalystApp }

    /// Posted by AppKit when a display is plugged in, removed or rearranged.
    static let changed = Notification.Name("NSApplicationDidChangeScreenParametersNotification")

    /// Every connected display, the main one first.
    static func all() -> [MacDisplay] {
        #if targetEnvironment(macCatalyst)
        guard let screenClass = NSClassFromString("NSScreen") else { return [] }
        let cls = screenClass as AnyObject
        guard cls.responds(to: NSSelectorFromString("screens")),
              let screens = cls.value(forKey: "screens") as? [NSObject] else { return [] }
        return screens.enumerated().compactMap { i, s in
            guard s.responds(to: NSSelectorFromString("frame")),
                  let frame = (s.value(forKey: "frame") as? NSValue)?.cgRectValue else { return nil }
            var number = "\(i)"
            if s.responds(to: NSSelectorFromString("deviceDescription")),
               let desc = s.value(forKey: "deviceDescription") as? [AnyHashable: Any],
               let n = desc["NSScreenNumber"] as? NSNumber {
                number = n.stringValue
            }
            var name = i == 0 ? "Main display" : "Display \(i + 1)"
            if s.responds(to: NSSelectorFromString("localizedName")),
               let n = s.value(forKey: "localizedName") as? String, !n.isEmpty {
                name = n
            }
            return MacDisplay(id: number, name: name, frame: frame, isMain: i == 0)
        }
        #else
        return []
        #endif
    }

    /// Size of the main display, for choosing a comfortable text size.
    static var mainSize: CGSize { all().first?.frame.size ?? .zero }

    /// Moves a presentation window onto a display and makes it full screen there.
    @MainActor
    static func place(_ window: UIWindow, on displayID: String) {
        #if targetEnvironment(macCatalyst)
        guard let display = all().first(where: { $0.id == displayID }) else { return }
        if let scene = window.windowScene {
            scene.titlebar?.titleVisibility = .hidden
            scene.titlebar?.toolbar = nil
        }
        if let ns = nsWindow(for: window) {
            setFrame(ns, display.frame)
            // Full screen once the window has arrived on that display.
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(350))
                if !isFullScreen(ns) { _ = ns.perform(NSSelectorFromString("toggleFullScreen:"), with: nil) }
            }
        } else if let scene = window.windowScene {
            // No AppKit window found: ask UIKit for the display's frame (top-left coordinates).
            let mainHeight = all().first?.frame.height ?? display.frame.height
            let topLeft = CGRect(x: display.frame.minX, y: mainHeight - display.frame.maxY,
                                 width: display.frame.width, height: display.frame.height)
            scene.requestGeometryUpdate(UIWindowScene.GeometryPreferences.Mac(systemFrame: topLeft)) { _ in }
        }
        #endif
    }

    /// Screen Mirroring on the Mac: the controller window full screen (or back).
    @MainActor
    static func setFullScreen(_ window: UIWindow, _ on: Bool) {
        #if targetEnvironment(macCatalyst)
        guard let ns = nsWindow(for: window), isFullScreen(ns) != on else { return }
        _ = ns.perform(NSSelectorFromString("toggleFullScreen:"), with: nil)
        #endif
    }

    /// Brings a window back to the front with the keyboard (the controller, after the
    /// presentation windows open, so the arrow keys and pedal keep working).
    @MainActor
    static func focus(_ window: UIWindow) {
        #if targetEnvironment(macCatalyst)
        if let ns = nsWindow(for: window) {
            _ = ns.perform(NSSelectorFromString("makeKeyAndOrderFront:"), with: nil)
        }
        window.makeKey()
        #endif
    }

    #if targetEnvironment(macCatalyst)
    /// The AppKit window that holds a UIKit window.
    private static func nsWindow(for window: UIWindow) -> NSObject? {
        guard let applicationClass = NSClassFromString("NSApplication") else { return nil }
        let appClass = applicationClass as AnyObject
        guard appClass.responds(to: NSSelectorFromString("sharedApplication")),
              let app = appClass.value(forKey: "sharedApplication") as? NSObject,
              let windows = app.value(forKey: "windows") as? [NSObject] else { return nil }
        let uiWindows = NSSelectorFromString("uiWindows")
        return windows.first { w in
            w.responds(to: uiWindows) && ((w.value(forKey: "uiWindows") as? [UIWindow])?.contains(window) ?? false)
        }
    }

    private static func setFrame(_ ns: NSObject, _ frame: CGRect) {
        let sel = NSSelectorFromString("setFrame:display:")
        guard ns.responds(to: sel), let imp = ns.method(for: sel) else { return }
        typealias SetFrame = @convention(c) (AnyObject, Selector, CGRect, Bool) -> Void
        unsafeBitCast(imp, to: SetFrame.self)(ns, sel, frame, true)
    }

    private static func isFullScreen(_ ns: NSObject) -> Bool {
        guard ns.responds(to: NSSelectorFromString("styleMask")),
              let mask = ns.value(forKey: "styleMask") as? UInt else { return false }
        return mask & (1 << 14) != 0   // NSWindowStyleMaskFullScreen
    }
    #endif
}

/// Hands the UIKit window a view sits in to a closure, once it's on screen.
struct WindowFinder: UIViewRepresentable {
    var found: @MainActor (UIWindow) -> Void

    func makeUIView(context: Context) -> FinderView {
        let v = FinderView()
        v.found = found
        v.isUserInteractionEnabled = false
        return v
    }
    func updateUIView(_ uiView: FinderView, context: Context) {}

    final class FinderView: UIView {
        var found: (@MainActor (UIWindow) -> Void)?
        private var done = false
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let window, !done else { return }
            done = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
                MainActor.assumeIsolated { self?.found?(window) }
            }
        }
    }
}

/// Which presentation windows are open, for the controller's status.
@MainActor
@Observable
final class PresentScreens {
    static let shared = PresentScreens()
    var open: Set<PresentScreen.Role> = []
}

// MARK: - The windows

/// A presentation window on a Mac display: the Audience slide or the Stage view.
struct PresentScreenWindow: View {
    let screen: PresentScreen?
    @Environment(\.dismissWindow) private var dismissWindow
    private var model = PresentationModel.shared

    init(screen: PresentScreen?) { self.screen = screen }

    var body: some View {
        Group {
            if screen?.role == .stage { StageScreen() } else { TVSlideScreen() }
        }
        .background(WindowFinder { window in
            if let screen { MacDisplays.place(window, on: screen.displayID) }
        })
        .preferredColorScheme(.dark)
        .persistentSystemOverlays(.hidden)
        .onAppear {
            // macOS reopens windows from last time on launch; only keep one while presenting.
            guard let screen, model.active else { close(); return }
            PresentScreens.shared.open.insert(screen.role)
            if screen.role == .audience { TVConnection.shared.connected = true }
        }
        .onDisappear {
            guard let screen else { return }
            PresentScreens.shared.open.remove(screen.role)
            if screen.role == .audience { TVConnection.shared.connected = false }
        }
        .onChange(of: model.active) { _, active in if !active { close() } }
    }

    private func close() {
        if let screen { dismissWindow(id: PresentScreenWindow.id, value: screen) }
    }

    static let id = "present-screen"
}

/// The Stage display: the current slide large, the next one below it, the song and section on
/// top, and a warning while the audience screen is blanked. Sizes follow the display.
struct StageScreen: View {
    private var model = PresentationModel.shared

    var body: some View {
        GeometryReader { geo in
            let h = geo.size.height
            let label = max(14, h * 0.028)
            VStack(spacing: h * 0.02) {
                HStack(spacing: 16) {
                    Text(model.currentGroup?.title ?? model.title).lineLimit(1)
                    if let section = model.current?.label {
                        Text(section.uppercased()).foregroundStyle(Color(white: 0.85))
                            .padding(.horizontal, 10).padding(.vertical, 3)
                            .background(Color.white.opacity(0.12), in: Capsule())
                    }
                    Spacer()
                    if model.blank {
                        Label("Audience screen blank", systemImage: "eye.slash")
                            .foregroundStyle(Theme.red)
                    }
                    Text("\(model.index + 1) / \(max(model.slides.count, 1))").monospacedDigit()
                }
                .font(.system(size: label, weight: .semibold))
                .foregroundStyle(Color(white: 0.6))

                SlideView(slide: model.current, fit: model.fit(for: model.current))
                    .frame(maxWidth: .infinity, maxHeight: h * 0.6)

                HStack(spacing: 12) {
                    Text("NEXT").foregroundStyle(Theme.accentLight)
                    Text(nextTitle).foregroundStyle(Color(white: 0.6)).lineLimit(1)
                    Spacer()
                }
                .font(.system(size: label, weight: .semibold))
                .overlay(alignment: .top) { Color(white: 0.2).frame(height: 1).offset(y: -h * 0.01) }

                SlideView(slide: model.next, fit: model.fit(for: model.next))
                    .opacity(0.7)
                    .frame(maxWidth: .infinity, maxHeight: h * 0.24)
            }
            .padding(.horizontal, geo.size.width * 0.03)
            .padding(.vertical, h * 0.03)
            .frame(width: geo.size.width, height: h)
        }
        .background(Color.black.ignoresSafeArea())
        .animation(.easeInOut(duration: 0.15), value: model.index)
    }

    private var nextTitle: String {
        guard let next = model.next else { return "End of the set" }
        if next.itemId != model.current?.itemId, let t = next.itemTitle {
            return next.label.map { "\(t) · \($0)" } ?? t
        }
        return next.label ?? ""
    }
}

// MARK: - Text size on the Mac

/// iPad layouts on the Mac are drawn at 77 percent, which makes text small on a desktop display.
/// On the Mac the app's text is one or more sizes larger — automatically by the size of the
/// display, or as chosen in Settings → Appearance → Text Size.
struct MacTextSize: ViewModifier {
    @AppStorage("macTextSize") private var choice = "auto"
    /// The window's width: on Automatic the text grows as the window moves to a bigger display.
    @State private var width: CGFloat = 0

    @ViewBuilder
    func body(content: Content) -> some View {
        if MacDisplays.isMac {
            content
                .dynamicTypeSize(Self.size(for: choice, windowWidth: width))
                .background(GeometryReader { g in
                    Color.clear
                        .onAppear { width = g.size.width }
                        .onChange(of: g.size.width) { _, w in width = w }
                })
        } else {
            content
        }
    }

    struct Option: Identifiable { let id: String; let name: String }
    static let options: [Option] = [
        Option(id: "auto", name: "Automatic"), Option(id: "standard", name: "Standard"), Option(id: "large", name: "Large"),
        Option(id: "larger", name: "Larger"), Option(id: "largest", name: "Largest"),
    ]

    static func size(for choice: String, windowWidth: CGFloat = 0) -> DynamicTypeSize {
        switch choice {
        case "standard": return .large
        case "large": return .xLarge
        case "larger": return .xxLarge
        case "largest": return .xxxLarge
        default:
            // Bigger windows (a large monitor or a TV) sit farther away: larger text.
            let width = windowWidth > 0 ? windowWidth : MacDisplays.mainSize.width
            return width >= 2400 ? .xxxLarge : width >= 1800 ? .xxLarge : .xLarge
        }
    }
}

// MARK: - Page width on the Mac

/// On a wide Mac window the iPad layouts stretch edge to edge. On the Mac each page's content
/// sits in a centered column, like the website (max-w-4xl and friends); the iPad is unchanged.
struct MacCentered: ViewModifier {
    let maxWidth: CGFloat
    var grouped = true
    @State private var width: CGFloat = 0

    /// The column grows with the window: the base width (like the website) on a laptop-sized
    /// window, and proportionally wider on a big monitor or TV, so the margins stay modest.
    private var column: CGFloat {
        guard width > 0 else { return maxWidth }
        return min(width - 32, max(maxWidth, maxWidth * width / 1400))
    }

    @ViewBuilder
    func body(content: Content) -> some View {
        if MacDisplays.isMac {
            content
                .frame(maxWidth: column)
                .frame(maxWidth: .infinity)
                .background(grouped ? Color(uiColor: .systemGroupedBackground) : Color(uiColor: .systemBackground))
                .background(GeometryReader { g in
                    Color.clear
                        .onAppear { width = g.size.width }
                        .onChange(of: g.size.width) { _, w in width = w }
                })
        } else {
            content
        }
    }
}

extension View {
    /// A centered column on the Mac (896 points like the website's pages), unchanged on iPad and iPhone.
    func macCentered(_ maxWidth: CGFloat = 896, grouped: Bool = true) -> some View {
        modifier(MacCentered(maxWidth: maxWidth, grouped: grouped))
    }
}

// MARK: - Search on the Mac

/// On the iPad and iPhone, search sits in the drawer under the title (.searchable). On the Mac that
/// drawer spans the whole window, so the Mac gets its own search bar the width of the page's
/// content column, opened by the same Search button.
struct MacSearchBar: ViewModifier {
    @Binding var text: String
    @Binding var isPresented: Bool
    let prompt: String
    let maxWidth: CGFloat
    var accessory: AnyView?
    @FocusState private var focused: Bool

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .top, spacing: 0) {
            if isPresented || !text.isEmpty {
                VStack(spacing: 8) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                        TextField(prompt, text: $text)
                            .textFieldStyle(.plain)
                            .focused($focused)
                            .submitLabel(.search)
                        if !text.isEmpty {
                            Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                                .buttonStyle(.plain)
                                .accessibilityLabel("Clear search")
                        }
                        Button("Cancel") { text = ""; isPresented = false }
                            .buttonStyle(.plain)
                            .foregroundStyle(Theme.accentLight)
                    }
                    .padding(.horizontal, 10)
                    .frame(minHeight: 36)
                    .background(Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10))
                    if let accessory { accessory }
                }
                .padding(.horizontal, 16).padding(.vertical, 8)
                .macCentered(maxWidth, grouped: false)
                .onAppear { focused = true }
                .onKeyPress(.escape) { text = ""; isPresented = false; return .handled }
            }
        }
    }
}

extension View {
    /// Search: the title drawer on iPad and iPhone; a search bar the width of the content on the Mac.
    @ViewBuilder
    func appSearchable(text: Binding<String>, isPresented: Binding<Bool>, prompt: String,
                       contentWidth: CGFloat = 896, macAccessory: AnyView? = nil) -> some View {
        if MacDisplays.isMac {
            modifier(MacSearchBar(text: text, isPresented: isPresented, prompt: prompt, maxWidth: contentWidth, accessory: macAccessory))
        } else {
            searchable(text: text, isPresented: isPresented, placement: .navigationBarDrawer(displayMode: .automatic), prompt: prompt)
        }
    }
}
