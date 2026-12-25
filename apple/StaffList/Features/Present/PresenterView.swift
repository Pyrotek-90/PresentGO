import SwiftUI

/// Present a set — the same controller as the web app (src/pages/Controller.jsx):
///   header:  ● LIVE · set name · TV · Slide x of y · End
///   top:     Now Showing | Up Next | Run Order
///   row:     section buttons (V1 C V2 C B) · item title · Loop · Blank · Tiles/Text · ‹ ›
///   grid:    every slide of the selected item, as slide tiles or as large text
/// A TV (Screen Mirroring / AirPlay or HDMI) shows only the Now Showing slide. Arrow keys,
/// Space and Page Up/Down (Bluetooth foot pedals) move slides; B blanks; Esc ends.
struct PresenterView: View {
    let set: ServiceSet
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var model = PresentationModel.shared
    private var tv = TVConnection.shared
    @State private var loading = true
    @State private var error: String?
    @State private var started = false
    @State private var selectedGroupID: String?
    @AppStorage("controllerGridMode") private var gridMode = "tiles"
    @State private var showSlideFullScreen = false
    /// Width of the control row; Loop and Blank show their names only when there's room (landscape).
    @State private var controlWidth: CGFloat = 0
    private var roomyControls: Bool { sizeClass == .regular && controlWidth >= 1000 }
    @FocusState private var focused: Bool
    /// Mac: the Audience / Stage windows chosen for this presentation (reopened from the header).
    @State private var screens: [PresentScreen] = []
    @State private var showRemote = false
    /// Screen Mirroring: this device shows the slide full screen (mirrored to the TV), a phone controls it.
    @State private var mirroring = false
    @State private var hostWindow: UIWindow?
    @Environment(\.openWindow) private var openWindow
    private var openScreens = PresentScreens.shared

    init(set: ServiceSet) { self.set = set }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            if loading {
                ProgressView("Getting slides ready…").tint(.white).foregroundStyle(Theme.muted)
            } else if let error {
                ContentUnavailableView("Couldn't open the presentation", systemImage: "wifi.exclamationmark", description: Text(error))
                    .overlay(alignment: .topLeading) { Button("Close") { dismiss() }.padding() }
            } else if !started {
                ConnectStep(setID: set.id, setName: set.name, slideCount: model.slides.count, tv: tv,
                            onStart: { chosen in
                                screens = chosen
                                showScreens()
                                started = true
                                focused = true
                            },
                            onMirror: { setMirroring(true); started = true; focused = true },
                            onBack: { Task { await model.stop(); dismiss() } })
            } else if mirroring {
                MirrorSlide(onExit: { setMirroring(false) })
            } else {
                controller
            }
        }
        .preferredColorScheme(.dark)
        .focusable()
        .focused($focused)
        .focusEffectDisabled()
        .onKeyPress(keys: [.rightArrow, .downArrow, .space, .pageDown]) { _ in
            guard started else { return .ignored }
            model.nextSlide(); return .handled
        }
        .onKeyPress(keys: [.leftArrow, .upArrow, .pageUp]) { _ in
            guard started else { return .ignored }
            model.previousSlide(); return .handled
        }
        .onKeyPress(characters: CharacterSet(charactersIn: "bB")) { _ in
            guard started else { return .ignored }
            model.toggleBlank(); return .handled
        }
        .onKeyPress(.escape) {
            if mirroring { setMirroring(false) } else { endPresentation() }
            return .handled
        }
        .statusBarHidden(mirroring)
        .persistentSystemOverlays(mirroring ? .hidden : .automatic)
        .onChange(of: started) { _, on in UIApplication.shared.isIdleTimerDisabled = on }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
        .task { await load() }
        .onDisappear { Task { await model.stop() } }
        .fullScreenCover(isPresented: $showSlideFullScreen) { FullScreenSlide() }
        .sheet(isPresented: $showRemote) { RemoteSheet(setID: set.id) }
        .background(WindowFinder { hostWindow = $0 })
    }

    private func setMirroring(_ on: Bool) {
        withAnimation(.easeInOut(duration: 0.2)) { mirroring = on }
        if MacDisplays.isMac, let hostWindow { MacDisplays.setFullScreen(hostWindow, on) }
        focused = true
    }

    /// Mac: opens (or brings back) the Audience and Stage windows on their displays, then hands the
    /// keyboard back to this window so the arrow keys and pedal keep working.
    private func showScreens() {
        guard !screens.isEmpty else { return }
        for screen in screens { openWindow(id: PresentScreenWindow.id, value: screen) }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(1400))
            if let hostWindow { MacDisplays.focus(hostWindow) }
            focused = true
        }
    }

    // MARK: - Controller

    private var groupForGrid: PresentationModel.Group? {
        model.groups.first { $0.id == selectedGroupID } ?? model.currentGroup
    }

    private var controller: some View {
        VStack(spacing: 0) {
            header
            if isPhone {
                // iPhone: like the phone remote — the program up top, the open item's structure,
                // its slides below (the one on screen is outlined), and the buttons at the bottom.
                SlideGrid(group: groupForGrid, mode: gridMode, top: AnyView(phoneTop))
                phoneBar
            } else {
                VStack(spacing: 0) {
                    if !previewsCollapsed { topRow.transition(.opacity.combined(with: .move(edge: .top))) }
                    controlRow
                }
                .background(Theme.panel)
                .overlay(alignment: .bottom) { Theme.border.frame(height: 1) }
                SlideGrid(group: groupForGrid, mode: gridMode)
            }
        }
        .background(GeometryReader { g in
            Color.clear
                .onAppear { windowHeight = g.size.height }
                .onChange(of: g.size.height) { _, h in windowHeight = h }
        })
        .onChange(of: model.currentGroup?.id) { _, id in selectedGroupID = id }
        .onAppear { selectedGroupID = model.currentGroup?.id }
    }

    private var header: some View {
        HStack(spacing: 8) {
            LiveDot()
            Text("LIVE").font(.caption.weight(.bold)).foregroundStyle(Theme.red).tracking(0.5)
            Text("·").foregroundStyle(Theme.muted)
            Text(set.name).font(.subheadline.weight(.medium)).lineLimit(1)
            Spacer(minLength: 8)
            if model.offline {
                Label("Offline", systemImage: "icloud.slash").font(.caption).foregroundStyle(Theme.muted)
            } else if model.connected {
                Label("Web", systemImage: "dot.radiowaves.left.and.right").font(.caption).foregroundStyle(Theme.muted)
                    .help("In step with the web Controller and Present screen")
            }
            Button { showSlideFullScreen = true } label: {
                HStack(spacing: 5) {
                    Image(systemName: MacDisplays.isMac ? "display" : "tv")
                    Text(tvLabel)
                }
                .font(.caption.weight(.medium))
                .padding(.horizontal, 8).frame(height: 28)
                .foregroundStyle(tv.connected ? Theme.green : Theme.muted)
                .overlay(RoundedRectangle(cornerRadius: 6).stroke(tv.connected ? Theme.green.opacity(0.4) : Theme.border))
            }
            .buttonStyle(.plain)
            .help(tv.connected ? "The TV shows only the slide. Tap to also show it full screen here." : "No TV — Control Center → Screen Mirroring. Tap to show the slide full screen here.")
            if MacDisplays.isMac && !screens.isEmpty && openScreens.open.count < Set(screens.map(\.role)).count {
                headerChip("Reopen Displays", systemImage: "rectangle.on.rectangle") { showScreens() }
                    .help("Open the Audience and Stage windows on their displays again")
            }
            headerChip("Show Slide", systemImage: "rectangle.inset.filled") { setMirroring(true) }
                .help("Show the slide full screen on this \(MacDisplays.isMac ? "Mac" : "device") (for Screen Mirroring)")
            headerChip("Remote", systemImage: "qrcode") { showRemote = true }
                .help("Use a phone as a remote: scan the QR code")
            if sizeClass == .regular {
                Text("Slide \(model.index + 1) of \(model.slides.count)").font(.caption).foregroundStyle(Theme.muted).monospacedDigit()
            }
            Button(action: endPresentation) {
                Label("End", systemImage: "xmark")
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 12).frame(height: 34)
                    .background(Theme.red, in: RoundedRectangle(cornerRadius: 8))
                    .foregroundStyle(.white)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 16)
        .frame(height: 52)
        .overlay(alignment: .bottom) { Theme.border.frame(height: 1) }
    }

    private var tvLabel: String {
        if MacDisplays.isMac {
            let open = openScreens.open
            if open.contains(.audience) && open.contains(.stage) { return "Audience + Stage" }
            if open.contains(.audience) { return "Audience" }
            if open.contains(.stage) { return "Stage" }
            return "No Display"
        }
        return tv.connected ? "TV" : "No TV"
    }

    private func headerChip(_ title: String, systemImage: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: systemImage)
                if sizeClass == .regular { Text(title) }
            }
            .font(.caption.weight(.medium))
            .padding(.horizontal, 8).frame(height: 28)
            .foregroundStyle(Theme.muted)
            .overlay(RoundedRectangle(cornerRadius: 6).stroke(Theme.border))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }

    /// Now Showing | Up Next | Run Order: the same gap between all three, centered, and the Run
    /// Order box exactly as tall as the slides beside it.
    private var topRow: some View {
        GeometryReader { geo in
            let regular = sizeClass == .regular
            let gap: CGFloat = 16
            let runWidth: CGFloat = regular ? (geo.size.width > 1100 ? 250 : 210) : 0
            let byWidth = (geo.size.width - 32 - runWidth - gap * (regular ? 2 : 1)) / 2
            let byHeight = (geo.size.height - 12 - Self.titleHeight - 6) / 9 * 16
            let slideWidth = max(80, min(byWidth, byHeight))
            HStack(alignment: .top, spacing: gap) {
                slideSection(title: model.blank ? "● Screen Blanked" : "● Now Showing", titleColor: Theme.red,
                             slide: model.blank ? nil : model.current, live: !model.blank, width: slideWidth) {}
                slideSection(title: upNextTitle, titleColor: Theme.muted, slide: model.next, live: false, width: slideWidth) {
                    model.nextSlide()
                }
                if regular {
                    runOrder(boxHeight: slideWidth * 9 / 16).frame(width: runWidth)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 12)
        }
        .frame(height: sizeClass == .regular ? topHeight : 120)
    }

    /// The caption above each box (Now Showing, Up Next, Run Order), one fixed height so the boxes line up.
    static let titleHeight: CGFloat = 16

    /// The Now Showing / Up Next row grows with the window (a large Mac display or iPad landscape),
    /// leaving most of the room for the slide grid.
    @State private var windowHeight: CGFloat = 0
    private var topHeight: CGFloat { min(max(190, windowHeight * 0.28), 380) }
    /// The Now Showing / Up Next row can be folded away for more room for the slides.
    @AppStorage("presenterPreviewsCollapsed") private var previewsCollapsed = false
    @AppStorage("presenterProgramOpen") private var programOpen = true
    private var isPhone: Bool { UIDevice.current.userInterfaceIdiom == .phone }

    private var upNextTitle: String {
        guard let next = model.next else { return "Up Next" }
        if let label = next.label { return "Up Next · \(label)" }
        if next.itemId != model.current?.itemId, let t = next.itemTitle { return "Up Next · \(t)" }
        return "Up Next"
    }

    private func slideSection(title: String, titleColor: Color, slide: PresentSlide?, live: Bool, width: CGFloat, action: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(titleColor).lineLimit(1)
                .frame(height: Self.titleHeight)
            Button(action: action) {
                SlideView(slide: slide, fit: model.fit(for: slide))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(live ? Theme.red.opacity(0.7) : Theme.border, lineWidth: 2))
                    .shadow(color: live ? Theme.red.opacity(0.15) : .clear, radius: 10)
            }
            .buttonStyle(.plain)
        }
        .frame(width: max(width, 80))
    }

    private func runOrder(boxHeight: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Run Order").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                .frame(height: Self.titleHeight)
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(model.groups) { g in
                        let active = model.currentGroup?.id == g.id
                        let selected = selectedGroupID == g.id
                        Button {
                            selectedGroupID = g.id
                            model.go(to: g.firstIndex)
                        } label: {
                            HStack(spacing: 10) {
                                Circle()
                                    .fill(active ? Theme.red : .clear)
                                    .overlay(Circle().stroke(active ? .clear : Color(white: 0.32)))
                                    .frame(width: 8, height: 8)
                                Text(g.title).lineLimit(1)
                                    .font(.subheadline.weight(active ? .semibold : .regular))
                                    .foregroundStyle(active ? .white : Theme.muted)
                                Spacer(minLength: 4)
                                if active {
                                    Text("\(model.index - g.firstIndex + 1)/\(g.range.count)")
                                        .font(.caption2).foregroundStyle(Theme.red).monospacedDigit()
                                }
                            }
                            .padding(.horizontal, 12).padding(.vertical, 10)
                            .background(active ? Color(white: 0.2) : selected ? Color.white.opacity(0.04) : .clear)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Theme.border.frame(height: 1)
                    }
                }
            }
            .background(Color(white: 0.14), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border, lineWidth: 2))
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .frame(height: boxHeight)
        }
    }

    private var controlRow: some View {
        HStack(spacing: 10) {
          HStack(spacing: 8) {
            Button { withAnimation(.snappy) { previewsCollapsed.toggle() } } label: {
                Image(systemName: "chevron.up")
                    .rotationEffect(.degrees(previewsCollapsed ? 180 : 0))
                    .frame(width: 32, height: 32)
                    .foregroundStyle(Theme.muted)
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.border))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(previewsCollapsed ? "Show Now Showing and Up Next" : "Hide Now Showing and Up Next")
            .help(previewsCollapsed ? "Show Now Showing and Up Next" : "Hide Now Showing and Up Next for more room")
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    if groupForGrid?.id == model.currentGroup?.id {
                        let sections = model.currentSections
                        let active = sections.last { $0.index <= model.index }?.index
                        ForEach(Array(sections.enumerated()), id: \.offset) { _, sec in
                            Button { model.go(to: sec.index) } label: {
                                Text(Self.abbreviate(sec.label))
                                    .font(.caption2.weight(.bold))
                                    .lineLimit(1)
                                    .padding(.horizontal, 8)
                                    .frame(minWidth: 32, minHeight: 26)
                                    .foregroundStyle(active == sec.index ? Theme.accentLight : Theme.muted)
                                    .background(active == sec.index ? Theme.accent.opacity(0.25) : .clear, in: RoundedRectangle(cornerRadius: 8))
                                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(active == sec.index ? Theme.accent : Theme.border))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)

            // The song's name, centered between the sections and the buttons (like the web).
            if sizeClass == .regular, let title = groupForGrid?.title {
                Text(title).font(.subheadline.weight(.semibold)).lineLimit(1)
                    .frame(maxWidth: 300)
                    .fixedSize(horizontal: false, vertical: true)
            }

            HStack(spacing: 6) {
                toggleButton("Loop", systemImage: "repeat", on: model.looping) { model.looping.toggle() }
                    .help("Loop this item's slides every \(Int(PresentationModel.loopSeconds)) seconds")
                toggleButton(model.blank ? "Unblank" : "Blank", systemImage: "xmark.square", on: model.blank, onColor: .white) { model.toggleBlank() }
                    .help("Blank the screen (B)")
                HStack(spacing: 0) {
                    modeButton("tiles", "square.grid.2x2", "Tile view")
                    modeButton("text", "text.alignleft", "Text view")
                }
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.border))
                .clipShape(RoundedRectangle(cornerRadius: 8))
                Button { model.previousSlide() } label: {
                    Image(systemName: "chevron.left").frame(minWidth: 40, minHeight: 32)
                        .foregroundStyle(Theme.muted)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.border))
                }
                .buttonStyle(.plain)
                .disabled(model.index == 0)
                .opacity(model.index == 0 ? 0.3 : 1)
                .accessibilityLabel("Previous slide")
                Button { model.nextSlide() } label: {
                    Image(systemName: "chevron.right").frame(minWidth: 40, minHeight: 32)
                        .foregroundStyle(Theme.accentLight)
                        .background(Theme.accent.opacity(0.25), in: RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.accent))
                }
                .buttonStyle(.plain)
                .disabled(model.index >= model.slides.count - 1)
                .opacity(model.index >= model.slides.count - 1 ? 0.3 : 1)
                .accessibilityLabel("Next slide")
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(GeometryReader { g in
            Color.clear
                .onAppear { controlWidth = g.size.width }
                .onChange(of: g.size.width) { _, w in controlWidth = w }
        })
    }

    /// Loop / Blank: the same 32-point height and icon size as the view and arrow buttons, with a
    /// fixed width so "Blank" and "Unblank" don't change size. In portrait (and on iPhone) they're
    /// icon-only, exactly the size of the arrow buttons.
    private func toggleButton(_ title: String, systemImage: String, on: Bool, onColor: Color = Theme.accentLight, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: systemImage)
                if roomyControls {
                    Text(title).font(.subheadline.weight(.semibold)).lineLimit(1).fixedSize()
                }
            }
            .frame(width: roomyControls ? 104 : 40, height: 32)
            .foregroundStyle(on ? onColor : Theme.muted)
            .background(on ? (onColor == .white ? Color.white.opacity(0.1) : Theme.accent.opacity(0.25)) : .clear, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(on ? (onColor == .white ? .white : Theme.accent) : Theme.border))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }

    private func modeButton(_ mode: String, _ icon: String, _ label: String) -> some View {
        Button { gridMode = mode } label: {
            Image(systemName: icon)
                .frame(width: 40, height: 32)
                .foregroundStyle(gridMode == mode ? Theme.accentLight : Theme.muted)
                .background(gridMode == mode ? Theme.accent.opacity(0.25) : .clear)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    /// "Verse 1" → V1, "Chorus 2" → C2, "Pre-Chorus" → PC — the same short labels everywhere.
    static func abbreviate(_ label: String) -> String { SongViewer.abbreviate(label) }

    // MARK: - Loading and ending

    private func load() async {
        loading = true
        defer { loading = false; focused = true }
        do {
            let (presentation, offline) = try await OfflineStore.presentation(for: set.id)
            await model.start(presentation, offline: offline)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func endPresentation() {
        Task {
            await model.end()
            dismiss()
        }
    }
}

// MARK: - Slide grid

/// Every slide of one item: slide tiles, or large text cards (like ProPresenter's text view).
/// Keeps the live slide in view.
private struct SlideGrid: View {
    let group: PresentationModel.Group?
    let mode: String
    /// Shown above the slides, scrolling with them (the iPhone's program and song structure).
    var top: AnyView? = nil
    private var model = PresentationModel.shared
    @Environment(\.horizontalSizeClass) private var sizeClass
    // Text view sizes follow the app's text size (larger on a Mac display).
    @ScaledMetric(relativeTo: .body) private var lyricSize: CGFloat = 15
    @ScaledMetric(relativeTo: .footnote) private var subSize: CGFloat = 12
    @ScaledMetric(relativeTo: .caption2) private var labelSize: CGFloat = 10
    /// The Mac draws iPad layouts at 77%, so the text view's lyrics are scaled back up there
    /// (the slide tiles already scale with their width).
    private var mk: CGFloat { MacDisplays.isMac ? 2.0 : 1 }

    init(group: PresentationModel.Group?, mode: String, top: AnyView? = nil) {
        self.group = group
        self.mode = mode
        self.top = top
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                if let top { top.padding(.horizontal, 16).padding(.top, 12) }
                if let group {
                    LazyVGrid(columns: columns, spacing: 10) {
                        ForEach(Array(group.range), id: \.self) { i in
                            cell(i).id(i)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 24)
                }
            }
            .onChange(of: model.index) { _, i in
                withAnimation { proxy.scrollTo(i, anchor: .top) }
            }
            .background(GeometryReader { g in
                Color.clear
                    .onAppear { gridWidth = g.size.width }
                    .onChange(of: g.size.width) { _, w in gridWidth = w }
            })
            .onChange(of: group?.id) { _, _ in
                proxy.scrollTo(model.index, anchor: .top)
            }
        }
    }

    /// Columns by width, like the web (Tailwind md 768 / xl 1280): text 2 · 3 · 4, tiles 3 · 4 · 5.
    @State private var gridWidth: CGFloat = 0
    private var columns: [GridItem] {
        let w = gridWidth
        let phone = UIDevice.current.userInterfaceIdiom == .phone && w < 600
        let count = phone ? (mode == "text" ? 1 : 2)
            : mode == "text" ? (w >= 1280 ? 4 : w >= 768 ? 3 : 2) : (w >= 1280 ? 5 : w >= 768 ? 4 : 3)
        return Array(repeating: GridItem(.flexible(), spacing: 10), count: count)
    }

    @ViewBuilder private func cell(_ i: Int) -> some View {
        let slide = model.slides[i]
        let live = i == model.index && !model.blank
        Button { model.go(to: i) } label: {
            if mode == "text" { textCard(slide, i, live) } else { tile(slide, i, live) }
        }
        .buttonStyle(.plain)
    }

    private func tile(_ slide: PresentSlide, _ i: Int, _ live: Bool) -> some View {
        SlideView(slide: slide, fit: model.fit(for: slide))
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(live ? Theme.red.opacity(0.7) : Theme.border, lineWidth: 2))
            .overlay(alignment: .topLeading) {
                if let label = slide.label {
                    Text(label.uppercased()).font(.system(size: labelSize + 1, weight: .bold)).tracking(0.4)
                        .foregroundStyle(.white)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Theme.accent.opacity(0.9), in: RoundedRectangle(cornerRadius: 4))
                        .padding(6)
                }
            }
            .overlay(alignment: .topTrailing) {
                if live { Circle().fill(Theme.red).frame(width: 8, height: 8).padding(6) }
            }
            .overlay(alignment: .bottomTrailing) {
                Text("\(i + 1)").font(.system(size: 9)).foregroundStyle(Color(white: 0.4)).padding(5)
            }
    }

    /// Text view, the same as the web Controller's: label and number on top, then the lyrics in
    /// bold white (translation lines in grey brackets), wrapping as needed, cards top-aligned.
    private func textCard(_ slide: PresentSlide, _ i: Int, _ live: Bool) -> some View {
        VStack(spacing: 6) {
            HStack {
                Text((slide.label ?? " ").uppercased()).font(.system(size: labelSize * mk, weight: .semibold)).tracking(0.8)
                    .foregroundStyle(live ? Theme.red : Color(white: 0.45))
                Spacer()
                Text("\(i + 1)").font(.system(size: labelSize * mk)).foregroundStyle(Color(white: 0.35))
            }
            if let image = slide.image {
                OfflineImage(url: image)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .aspectRatio(16 / 9, contentMode: .fit)
                    .background(Color.black, in: RoundedRectangle(cornerRadius: 4))
            } else if slide.type == "welcome" {
                VStack(spacing: 2) {
                    Text(slide.title ?? "").font(.system(size: lyricSize * mk, weight: .bold))
                    if let s = slide.subtitle { Text(s).font(.system(size: (subSize + 2) * mk, weight: .semibold)).foregroundStyle(Color(white: 0.62)) }
                }
            } else if slide.lines.isEmpty {
                Text("Blank").font(.system(size: (subSize + 2) * mk).italic()).foregroundStyle(Color(white: 0.4))
            } else {
                VStack(spacing: 4) {
                    ForEach(Array(slide.lines.enumerated()), id: \.offset) { n, line in
                        VStack(spacing: 1) {
                            Text(line).font(.system(size: lyricSize * mk, weight: .bold))
                            if let sub = slide.subs?[safe: n] ?? nil, !sub.isEmpty {
                                Text("[\(sub)]").font(.system(size: subSize * mk, weight: .semibold)).foregroundStyle(Color(white: 0.62))
                            }
                        }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(.white)
        .padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(live ? Theme.red.opacity(0.1) : Theme.panel, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(live ? Theme.red.opacity(0.7) : Theme.border, lineWidth: 2))
    }
}

// MARK: - Connect step

/// Before controlling: the web's "Presentation Mode" steps, with the TV's live status.
private struct ConnectStep: View {
    let setID: UUID
    let setName: String
    let slideCount: Int
    let tv: TVConnection
    /// Wired: start the controller (with the Audience / Stage windows chosen on a Mac).
    var onStart: ([PresentScreen]) -> Void
    /// Mirroring: this device becomes the full-screen slide, controlled from a phone.
    var onMirror: () -> Void
    var onBack: () -> Void
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// Mac: the connected displays and what each one shows (remembered by display name).
    @State private var displays: [MacDisplay] = []
    @AppStorage("macDisplayRoles") private var rolesJSON = "{}"
    /// How the screen is connected: nil (asking), "mirror" or "wired".
    @State private var mode: String?
    var model = PresentationModel.shared

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Button { if mode == nil { onBack() } else { withAnimation(.snappy) { mode = nil } } } label: {
                    Label(mode == nil ? "Program" : "Back", systemImage: "arrow.left").font(.subheadline)
                }
                .buttonStyle(.plain).foregroundStyle(Theme.muted)
                Image(systemName: "tv").foregroundStyle(Theme.accent)
                Text(setName).font(.subheadline.weight(.medium)).lineLimit(1)
                Text("· Presentation Mode").font(.caption).foregroundStyle(Theme.muted)
                Spacer()
            }
            .padding(.horizontal, 24).padding(.vertical, 16)
            .overlay(alignment: .bottom) { Theme.border.frame(height: 1) }

            ScrollView {
                VStack(spacing: 20) {
                    switch mode {
                    case "share"?: shareSteps
                    case "mirror"?: mirrorSteps
                    case "wired"?: wiredSteps
                    default: chooser
                    }
                }
                .frame(maxWidth: MacDisplays.isMac ? 640 : 560)
                .padding(24)
                .frame(maxWidth: .infinity)
            }
        }
        // Mirroring: as soon as a phone remote joins, go to the full-screen slide.
        .onChange(of: model.remoteConnected) { _, on in if on && mode == "mirror" { onMirror() } }
    }

    private var thisDevice: String { MacDisplays.isMac ? "Mac" : device }

    // MARK: 1. Mirroring or wired?

    private var chooser: some View {
        VStack(spacing: 16) {
            intro(icon: "tv", "How will people see the lyrics?",
                  "Your program is ready (\(slideCount) slides).")
            choice(icon: "link", title: "Share Link",
                   text: "No TV or Wi-Fi? Share a link and everyone follows the songs' lyrics on their own phone. It works for today only.") {
                withAnimation(.snappy) { mode = "share" }
            }
            choice(icon: "airplayvideo", title: "Screen Mirroring (AirPlay)",
                   text: "This \(thisDevice) shows the slides full screen and is mirrored to the TV. Your phone is the remote: the program, song structure, Next and Back.") {
                withAnimation(.snappy) { mode = "mirror" }
            }
            choice(icon: "cable.connector", title: "Wired (HDMI / USB-C)",
                   text: MacDisplays.isMac
                     ? "Choose which connected display is the Audience screen and which is the Stage screen. This Mac keeps the controller."
                     : "The TV shows only the slide; this \(device) keeps the controller with Up Next, the run order and all your slides.") {
                withAnimation(.snappy) { mode = "wired" }
            }
            Button { onStart([]) } label: {
                Text("No screen yet? Open the controller to rehearse").font(.subheadline).foregroundStyle(Theme.accentLight)
            }
            .buttonStyle(.plain)
        }
    }

    private func intro(icon: String, _ title: String, _ text: String) -> some View {
        VStack(spacing: 8) {
            Image(systemName: icon)
                .font(.system(size: 26)).foregroundStyle(Theme.accentLight)
                .frame(width: 56, height: 56)
                .background(Theme.accent.opacity(0.2), in: RoundedRectangle(cornerRadius: 16))
            Text(title).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            Text(text).font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
        }
    }

    private func choice(icon: String, title: String, text: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 14) {
                Image(systemName: icon).font(.title2).foregroundStyle(Theme.accentLight)
                    .frame(width: 48, height: 48)
                    .background(Theme.accent.opacity(0.2), in: RoundedRectangle(cornerRadius: 12))
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.headline).foregroundStyle(.white)
                    Text(text).font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right").foregroundStyle(Theme.muted).padding(.top, 14)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.panel, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.border))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    // MARK: 2. Share Link: a link for phones, no TV

    @ViewBuilder private var shareSteps: some View {
        intro(icon: "link", "Share Link", "Send this link to your team or the room — they'll see each song's lyrics on their phone.")
        ShareLinkCard(setID: setID)
            .padding(16)
            .background(Theme.panel, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.border))
        VStack(alignment: .leading, spacing: 8) {
            bullet("Text it, post it in your group chat, or put the QR code up to scan.")
            bullet("Changes to the set today show up on their phones within a couple of minutes.")
            bullet("The link stops working after the day of the set.")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: 2a. Mirroring: pair the phone, then show the slide

    @ViewBuilder private var mirrorSteps: some View {
        intro(icon: "airplayvideo", "Screen Mirroring", "Mirror this \(thisDevice) to the TV, then pair your phone as the remote.")
        step(1, "Mirror to the TV") {
            if MacDisplays.isMac {
                bullet("Click **Control Center** in the menu bar → **Screen Mirroring** → choose your TV.")
            } else {
                bullet("Your \(device) and the Apple TV (or AirPlay TV) must be on the **same Wi-Fi**.")
                bullet("Open **Control Center** → **Screen Mirroring** → choose your TV.")
            }
        }
        step(2, "Pair your phone as the remote") {
            HStack(alignment: .center, spacing: 18) {
                RemoteQRCard(setID: setID, size: 150)
                VStack(alignment: .leading, spacing: 10) {
                    bullet("Scan with the phone's camera. It opens the remote in the StaffList app (or the website).")
                    bullet("The remote shows the **program**, each song's **structure**, and **Next**, **Back** and **Blank**.")
                    remoteStatus
                }
            }
        }
        Text("When the phone connects, this \(thisDevice) switches to the full-screen slide. Tap its left or right edge to move, swipe down (or press Esc) for the controller.")
            .font(.caption).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
        HStack(spacing: 10) {
            Button { onStart([]) } label: {
                Text("Use the controller").font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.border))
            }
            Button(action: onMirror) {
                Label("Show the slide", systemImage: "arrow.right")
                    .labelStyle(TrailingIconLabelStyle())
                    .font(.headline)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .background(Theme.accent, in: RoundedRectangle(cornerRadius: 10))
                    .foregroundStyle(.white)
            }
        }
        .buttonStyle(.plain)
    }

    private var remoteStatus: some View {
        let on = model.remoteConnected
        return HStack(spacing: 8) {
            if on { Image(systemName: "checkmark.circle.fill") } else { ProgressView().controlSize(.small).tint(Theme.muted) }
            Text(on ? "Phone connected" : "Waiting for your phone…")
        }
        .font(.subheadline.weight(.medium))
        .foregroundStyle(on ? Theme.green : Theme.muted)
    }

    // MARK: 2b. Wired

    @ViewBuilder private var wiredSteps: some View {
        if MacDisplays.isMac {
            intro(icon: "display.2", "Wired displays", "Choose what each display shows.")
            macSteps
        } else {
            intro(icon: "cable.connector", "Wired connection", "The TV shows only the Now Showing slide.")
            step(1, "Connect the TV") {
                bullet("Plug the TV or projector into the \(device) with a **USB-C** (or Lightning) **to HDMI adapter**.")
                bullet("The TV shows **only the slide**, full screen. Your \(device) keeps the controller.")
                tvStatus
            }
            step(2, "Run the service from here") {
                bullet("Tap a slide to put it on the TV. **Blank** clears the TV; **Loop** cycles the current item.")
                bullet("Pair a phone as a remote any time from **Remote** at the top of the controller.")
            }
        }
        Button { onStart(chosenScreens) } label: {
            Label("Start Presenting", systemImage: "arrow.right")
                .labelStyle(TrailingIconLabelStyle())
                .font(.headline)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(Theme.accent, in: RoundedRectangle(cornerRadius: 10))
                .foregroundStyle(.white)
        }
        .buttonStyle(.plain)
    }

    private var device: String { sizeClass == .regular ? "iPad" : "iPhone" }

    // MARK: Mac displays

    @ViewBuilder private var macSteps: some View {
        step(1, "Connect your displays") {
            bullet("Plug the projector or TV into the Mac (**HDMI** or **USB-C**). It appears below by itself.")
            bullet("In **System Settings → Displays**, use it as an **extended display**, not a mirror.")
        }
        step(2, "Choose what each display shows") {
            VStack(spacing: 8) {
                ForEach(displays) { d in displayRow(d) }
            }
            if displays.count < 2 {
                HStack(spacing: 8) {
                    Circle().fill(Color(white: 0.33)).frame(width: 8, height: 8)
                    Text("Only this display is connected. Waiting for a projector or TV…")
                }
                .font(.subheadline).foregroundStyle(Theme.muted)
                .padding(.horizontal, 12).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.border))
            }
        }
        step(3, "Run the service from here") {
            bullet("**Audience** shows only the slide; **Stage** shows the current and next slide for the singers and band. Both open full screen on their display.")
            bullet("Click a slide to put it on screen, or use the arrow keys, Space or a foot pedal. **B** blanks the audience screen.")
        }
        .onAppear { refreshDisplays() }
        .onReceive(NotificationCenter.default.publisher(for: MacDisplays.changed)) { _ in refreshDisplays() }
    }

    private func displayRow(_ d: MacDisplay) -> some View {
        HStack(spacing: 12) {
            Image(systemName: d.isMain ? "laptopcomputer" : "display")
                .font(.title3).foregroundStyle(Theme.accentLight).frame(width: 32)
            VStack(alignment: .leading, spacing: 2) {
                Text(d.name).font(.subheadline.weight(.medium)).lineLimit(1)
                Text(d.isMain ? "\(d.sizeText) · This display" : d.sizeText).font(.caption).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 8)
            if d.isMain {
                Text("Controller").font(.subheadline.weight(.medium)).foregroundStyle(Theme.muted)
            } else {
                Menu {
                    Picker("Shows", selection: roleBinding(d)) {
                        ForEach(PresentScreen.Role.allCases) { r in
                            Label("\(r.title) — \(r.detail)", systemImage: r.icon).tag(r.rawValue)
                        }
                        Label("Not used", systemImage: "nosign").tag("off")
                    }
                } label: {
                    HStack(spacing: 6) {
                        Text(roleName(roles[d.name] ?? "off"))
                        Image(systemName: "chevron.up.chevron.down").font(.caption)
                    }
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 12).frame(minHeight: 34)
                    .foregroundStyle((roles[d.name] ?? "off") == "off" ? Theme.muted : Theme.accentLight)
                    .background(Theme.accent.opacity((roles[d.name] ?? "off") == "off" ? 0 : 0.2), in: RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke((roles[d.name] ?? "off") == "off" ? Theme.border : Theme.accent))
                }
            }
        }
        .padding(12)
        .background(Color.white.opacity(0.03), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.border))
    }

    private func roleName(_ id: String) -> String { PresentScreen.Role(rawValue: id)?.title ?? "Not used" }

    private var roles: [String: String] {
        (try? JSONDecoder().decode([String: String].self, from: Data(rolesJSON.utf8))) ?? [:]
    }

    private func roleBinding(_ d: MacDisplay) -> Binding<String> {
        Binding(get: { roles[d.name] ?? "off" }, set: { value in
            var r = roles
            // One display per role: choosing Audience here frees it on any other display.
            if value != "off" { for (k, v) in r where v == value && k != d.name { r[k] = "off" } }
            r[d.name] = value
            rolesJSON = (try? String(data: JSONEncoder().encode(r), encoding: .utf8)) ?? "{}"
        })
    }

    /// New displays get a role by themselves: the first extra one Audience, the next Stage.
    private func refreshDisplays() {
        displays = MacDisplays.all()
        var r = roles
        let extras = displays.filter { !$0.isMain }
        for d in extras where r[d.name] == nil {
            let used = Set(extras.compactMap { r[$0.name] })
            r[d.name] = !used.contains("audience") ? "audience" : !used.contains("stage") ? "stage" : "off"
        }
        let json = (try? String(data: JSONEncoder().encode(r), encoding: .utf8)) ?? "{}"
        if json != rolesJSON { rolesJSON = json }
    }

    /// The windows to open when presenting starts.
    private var chosenScreens: [PresentScreen] {
        guard MacDisplays.isMac else { return [] }
        let r = roles
        return displays.filter { !$0.isMain }.compactMap { d in
            PresentScreen.Role(rawValue: r[d.name] ?? "off").map { PresentScreen(role: $0, displayID: d.id) }
        }
    }

    private var tvStatus: some View {
        HStack(spacing: 8) {
            Circle().fill(tv.connected ? Theme.green : Color(white: 0.33)).frame(width: 8, height: 8)
            Text(tv.connected ? "TV connected. It's showing only the slide." : "Waiting for a TV…")
        }
        .font(.subheadline)
        .foregroundStyle(tv.connected ? Theme.green : Theme.muted)
        .padding(.horizontal, 12).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(tv.connected ? Theme.green.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(tv.connected ? Theme.green.opacity(0.4) : Theme.border))
    }

    private func step<C: View>(_ n: Int, _ title: String, @ViewBuilder _ body: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Text("\(n)").font(.caption.weight(.semibold)).foregroundStyle(Theme.accentLight)
                    .frame(width: 24, height: 24).background(Theme.accent.opacity(0.2), in: Circle())
                Text(title).font(.subheadline.weight(.medium))
            }
            body()
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border))
    }

    private func bullet(_ text: LocalizedStringKey) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Text("•").foregroundStyle(Theme.accentLight)
            Text(text).foregroundStyle(Theme.muted)
        }
        .font(.subheadline)
    }
}

// MARK: - Full-screen slide

/// The current slide filling this screen — for rehearsing without a TV, or for mirroring.
/// Tap the right side for the next slide, the left side to go back; swipe down to close.
private struct FullScreenSlide: View {
    @Environment(\.dismiss) private var dismiss
    private var model = PresentationModel.shared

    var body: some View {
        GeometryReader { geo in
            ZStack {
                Color.black.ignoresSafeArea()
                SlideView(slide: model.current, blank: model.blank, fit: model.fit(for: model.current))
            }
            .contentShape(Rectangle())
            .onTapGesture { location in
                if location.x < geo.size.width / 3 { model.previousSlide() } else { model.nextSlide() }
            }
            .gesture(DragGesture().onEnded { v in if v.translation.height > 120 { dismiss() } })
        }
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
    }
}

// MARK: - Mirroring: the slide on this screen

/// Screen Mirroring: this iPad (or Mac) is the audience screen, mirrored to the TV, and a phone
/// is the remote. Tap the right two-thirds for the next slide, the left third to go back; swipe
/// down (or Esc) for the controller.
private struct MirrorSlide: View {
    var onExit: () -> Void
    private var model = PresentationModel.shared
    @State private var hint = true

    init(onExit: @escaping () -> Void) { self.onExit = onExit }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                Color.black.ignoresSafeArea()
                SlideView(slide: model.current, blank: model.blank, fit: model.fit(for: model.current))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .contentShape(Rectangle())
            .highPriorityGesture(SpatialTapGesture().onEnded { v in
                hint = false
                if v.location.x < geo.size.width / 3 { model.previousSlide() } else { model.nextSlide() }
            })
            .simultaneousGesture(DragGesture(minimumDistance: 40).onEnded { v in
                if v.translation.height > 120 { onExit() }
            })
            .overlay(alignment: .bottom) {
                if hint {
                    Text(model.remoteConnected
                         ? "Phone remote connected · swipe down or press Esc for the controller"
                         : "Tap the edges to move · swipe down or press Esc for the controller")
                        .font(.caption).foregroundStyle(.white.opacity(0.6))
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(.white.opacity(0.08), in: Capsule())
                        .padding(.bottom, 20)
                        .transition(.opacity)
                }
            }
        }
        .ignoresSafeArea()
        .animation(.easeInOut(duration: 0.2), value: model.index)
        .animation(.easeInOut(duration: 0.2), value: model.blank)
        .task {
            try? await Task.sleep(for: .seconds(4))
            withAnimation { hint = false }
        }
    }
}

// MARK: - Look

/// The web Controller's colors (tailwind.config.js / index.css, dark theme).
enum Theme {
    static let background = Color(red: 0.039, green: 0.039, blue: 0.039)   // #0a0a0a
    static let panel = Color(red: 0.102, green: 0.102, blue: 0.102)        // #1a1a1a
    static let border = Color(red: 0.165, green: 0.165, blue: 0.165)       // #2a2a2a
    static let muted = Color(red: 0.64, green: 0.64, blue: 0.64)
    static let accent = Color(red: 0.055, green: 0.455, blue: 0.565)       // #0e7490
    static let accentLight = Color(red: 0.133, green: 0.827, blue: 0.933)  // #22d3ee
    static let red = Color(red: 0.937, green: 0.267, blue: 0.267)          // #ef4444
    static let green = Color(red: 0.29, green: 0.871, blue: 0.502)         // #4ade80
}

private struct LiveDot: View {
    @State private var pulse = false
    var body: some View {
        Circle().fill(Theme.red).frame(width: 8, height: 8)
            .opacity(pulse ? 0.35 : 1)
            .animation(.easeInOut(duration: 1).repeatForever(autoreverses: true), value: pulse)
            .onAppear { pulse = true }
    }
}

private struct TrailingIconLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) { configuration.title; configuration.icon }
    }
}

private struct AnyLabelStyle: LabelStyle {
    private let make: (Configuration) -> AnyView
    init<S: LabelStyle>(_ style: S) { make = { AnyView(style.makeBody(configuration: $0)) } }
    func makeBody(configuration: Configuration) -> some View { make(configuration) }
}

// MARK: - iPhone layout (like the phone remote)

extension PresenterView {
    /// The program (tap the heading to fold it; tap an item to open its slides below), then the
    /// open item's song structure. Opening an item doesn't change the screen — tap a section or a slide.
    var phoneTop: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(spacing: 0) {
                Button { withAnimation(.snappy) { programOpen.toggle() } } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "chevron.down").rotationEffect(.degrees(programOpen ? 0 : -90))
                            .font(.caption.weight(.bold)).foregroundStyle(Theme.muted)
                        Text("Program").font(.subheadline.weight(.semibold))
                        Text("\(model.groups.count)").font(.caption).foregroundStyle(Theme.muted)
                        Spacer()
                        if !programOpen, let g = groupForGrid {
                            Text(g.title).font(.subheadline).foregroundStyle(Theme.accentLight).lineLimit(1)
                        }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 11)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if programOpen {
                    ForEach(Array(model.groups.enumerated()), id: \.offset) { n, g in
                        let live = model.currentGroup?.id == g.id
                        let open = groupForGrid?.id == g.id
                        Theme.border.frame(height: 1)
                        Button { selectedGroupID = g.id } label: {
                            HStack(spacing: 12) {
                                Text("\(n + 1)").font(.caption).foregroundStyle(Theme.muted).frame(width: 18)
                                Image(systemName: Self.itemIcon(g.type)).foregroundStyle(live ? Theme.red : Theme.accentLight).frame(width: 20)
                                Text(g.title).font(.body.weight(open ? .semibold : .regular)).lineLimit(1)
                                    .foregroundStyle(open ? .white : Color(white: 0.8))
                                Spacer(minLength: 4)
                                if live {
                                    Text("● \(model.index - g.firstIndex + 1)/\(g.range.count)")
                                        .font(.caption).foregroundStyle(Theme.red).monospacedDigit()
                                }
                            }
                            .padding(.horizontal, 12).padding(.vertical, 12)
                            .background(open ? Theme.accent.opacity(0.18) : .clear)
                            .overlay(alignment: .leading) { if open { Theme.accentLight.frame(width: 3) } }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(open ? .isSelected : [])
                    }
                }
            }
            .background(Theme.panel, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.border))
            .clipShape(RoundedRectangle(cornerRadius: 12))

            if let g = groupForGrid {
                HStack {
                    Text(g.title).font(.headline).lineLimit(1)
                    Spacer()
                    if g.id != model.currentGroup?.id {
                        Text("Not on screen").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                    }
                    HStack(spacing: 0) {
                        modeButton("tiles", "square.grid.2x2", "Tile view")
                        modeButton("text", "text.alignleft", "Text view")
                    }
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.border))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                if g.type == "song" {
                    let secs = model.sections(of: g)
                    if !secs.isEmpty {
                        let live: Int? = g.id == model.currentGroup?.id ? secs.last(where: { $0.index <= model.index })?.index : nil
                        FlowChips(items: secs.map { ($0.index, Self.abbreviate($0.label)) }, active: live) { model.go(to: $0) }
                    }
                }
            }
        }
    }

    /// Back · Loop · Blank · Next — the same size, evenly spread (as on the remote).
    var phoneBar: some View {
        HStack(spacing: 10) {
            phoneButton("Back", "chevron.left", style: 0) { model.previousSlide() }
                .disabled(model.index == 0).opacity(model.index == 0 ? 0.35 : 1)
            phoneButton("Loop", "repeat", style: model.looping ? 1 : 0) { model.looping.toggle() }
            phoneButton(model.blank ? "Show" : "Blank", model.blank ? "eye" : "eye.slash", style: model.blank ? 1 : 0) { model.toggleBlank() }
            phoneButton("Next", "chevron.right", style: 2) { model.nextSlide() }
                .disabled(model.index >= model.slides.count - 1).opacity(model.index >= model.slides.count - 1 ? 0.35 : 1)
        }
        .buttonStyle(.plain)
        .padding(12)
        .background(Theme.panel)
        .overlay(alignment: .top) { Theme.border.frame(height: 1) }
    }

    /// style: 0 plain, 1 on, 2 accent.
    private func phoneButton(_ title: String, _ icon: String, style: Int, action: @escaping () -> Void) -> some View {
        let fg: Color = style == 2 ? Theme.accentLight : style == 1 ? .white : Theme.muted
        let stroke: Color = style == 2 ? Theme.accent : style == 1 ? .white : Theme.border
        let fill: Color = style == 2 ? Theme.accent.opacity(0.25) : style == 1 ? Color.white.opacity(0.12) : .clear
        return Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: icon).font(.title2.weight(.semibold))
                Text(title).font(.caption.weight(.semibold))
            }
            .frame(maxWidth: .infinity, minHeight: 60)
            .foregroundStyle(fg)
            .background(fill, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(stroke))
            .contentShape(Rectangle())
        }
        .accessibilityLabel(title)
    }

    static func itemIcon(_ type: String) -> String {
        switch type {
        case "song": return "music.note"
        case "welcome": return "star"
        case "announcement": return "megaphone"
        case "media", "image", "pdf": return "photo"
        case "blank": return "square"
        default: return "rectangle"
        }
    }
}
