import SwiftUI
import WebKit

/// The song's YouTube recording as a reference track while practicing in the Song Viewer
/// (like src/components/songs/SongAudio.jsx). Closed: a small see-through play button in the
/// corner. Open: a slim bar along the bottom — play/pause, a scrubber and the time (m:ss).
/// Hiding the bar keeps the music going; the button then shows the progress.
struct SongAudioButton: View {
    let url: String?
    var title = ""

    @State private var audio: YouTubeAudio?
    @State private var open = false
    @State private var drag: Double?
    @State private var seekTask: Task<Void, Never>?

    static func videoID(_ url: String?) -> String? {
        guard let url, let re = try? NSRegularExpression(pattern: #"(?:youtu\.be/|youtube\.com/(?:watch\?(?:.*&)?v=|embed/|shorts/|live/|v/))([\w-]{11})"#),
              let m = re.firstMatch(in: url, range: NSRange(url.startIndex..., in: url)),
              let r = Range(m.range(at: 1), in: url) else { return nil }
        return String(url[r])
    }

    static func clock(_ s: Double) -> String {
        let t = max(0, Int(s.isFinite ? s : 0))
        return String(format: "%d:%02d", t / 60, t % 60)
    }

    var body: some View {
        if let id = Self.videoID(url) {
            VStack(alignment: .leading, spacing: 6) {
                Spacer(minLength: 0)
                if let audio {
                    // YouTube's player, kept out of sight — only its sound is used.
                    // (Full size for YouTube, but takes no room and can't be seen or touched.)
                    Color.clear.frame(width: 1, height: 1)
                        .overlay(alignment: .topLeading) {
                            YouTubePlayerView(webView: audio.webView)
                                .frame(width: 200, height: 200)
                                .opacity(0.01)
                        }
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
                if open, let audio { bar(audio) } else { HStack { Spacer(); button(id) } }
            }
            .padding(10)
            .onChange(of: id) { audio?.stop(); audio = nil; open = false }
            .onDisappear { audio?.stop() }
        }
    }

    private func button(_ id: String) -> some View {
        let playing = audio?.playing ?? false
        let pct = (audio?.length ?? 0) > 0 ? (audio!.time / audio!.length) : 0
        return Button {
            if audio == nil { audio = YouTubeAudio(videoID: id) }
            open = true
        } label: {
            ZStack {
                Circle().fill(.black.opacity(0.35))
                Circle().stroke(.white.opacity(0.15), lineWidth: 1)
                if audio != nil {
                    Circle().trim(from: 0, to: pct).stroke(Theme.accentLight.opacity(0.8), style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                        .rotationEffect(.degrees(-90)).padding(1.5)
                }
                Image(systemName: playing ? "pause.fill" : "play.fill")
                    .font(.system(size: 14, weight: .semibold)).foregroundStyle(.white.opacity(0.85))
                    .offset(x: playing ? 0 : 1)
            }
            .frame(width: 40, height: 40)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(audio == nil ? "Play the recording" : "Recording \(playing ? "playing" : "paused") at \(Self.clock(audio?.time ?? 0)), show player")
    }

    private func bar(_ audio: YouTubeAudio) -> some View {
        let shown = drag ?? audio.time
        return HStack(spacing: 10) {
            Button { audio.playing ? audio.pause() : audio.play() } label: {
                Image(systemName: audio.playing ? "pause.fill" : "play.fill")
                    .font(.system(size: 14, weight: .semibold))
                    .frame(width: 32, height: 32).background(.white.opacity(0.15), in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(audio.playing ? "Pause recording" : "Play recording")
            Text(Self.clock(shown)).font(.caption.monospacedDigit()).foregroundStyle(.white.opacity(0.8)).frame(minWidth: 36, alignment: .trailing)
            Slider(value: Binding(get: { shown }, set: { v in
                drag = v
                // Jump the music there a moment after the slider stops moving (and on release),
                // so a tap on the track or a drag both work.
                seekTask?.cancel()
                seekTask = Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(200))
                    guard !Task.isCancelled else { return }
                    audio.seek(v); drag = nil
                }
            }), in: 0...max(1, audio.length)) { editing in
                if !editing, let d = drag { seekTask?.cancel(); audio.seek(d); drag = nil }
            }
            .tint(Theme.accentLight)
            .disabled(!audio.ready)
            .accessibilityLabel("Position in \(title.isEmpty ? "the recording" : title)")
            Text(audio.failed ? "—" : Self.clock(audio.length)).font(.caption.monospacedDigit()).foregroundStyle(.white.opacity(0.5)).frame(minWidth: 36, alignment: .leading)
            Button { withAnimation(.snappy) { open = false } } label: {
                Image(systemName: "xmark").font(.caption.weight(.bold)).frame(width: 28, height: 28)
            }
            .buttonStyle(.plain)
            .foregroundStyle(.white.opacity(0.6))
            .accessibilityLabel("Hide the player bar (music keeps playing)")
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 10).padding(.vertical, 6)
        .background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.1)))
        .overlay(alignment: .topLeading) {
            if audio.failed { Text("This video can't be played here.").font(.caption).foregroundStyle(.orange).offset(y: -20) }
        }
    }
}

private struct YouTubePlayerView: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

/// A YouTube IFrame player in a small web view, reporting its time and state back.
@MainActor
@Observable
final class YouTubeAudio {
    let webView: WKWebView
    var ready = false
    var playing = false
    var time: Double = 0
    var length: Double = 0
    var failed = false

    private final class Relay: NSObject, WKScriptMessageHandler {
        weak var owner: YouTubeAudio?
        func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let m = message.body as? [String: Any] else { return }
            MainActor.assumeIsolated { owner?.handle(m) }
        }
    }
    private let relay = Relay()

    init(videoID: String) {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(relay, name: "yt")
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 200, height: 200), configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = .black
        webView.scrollView.isScrollEnabled = false
        relay.owner = self
        let html = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#p{width:100%;height:100%}</style></head>
        <body><div id="p"></div><script src="https://www.youtube.com/iframe_api"></script><script>
        var p; function post(m){ window.webkit.messageHandlers.yt.postMessage(m) }
        function onYouTubeIframeAPIReady(){
          p = new YT.Player('p', { videoId: '\(videoID)', width: '100%', height: '100%',
            playerVars: { autoplay: 1, controls: 0, playsinline: 1, rel: 0, modestbranding: 1 },
            events: {
              onReady: function(e){ post({ev:'ready', d:e.target.getDuration()}); e.target.playVideo() },
              onStateChange: function(e){ post({ev:'state', s:e.data}) },
              onError: function(e){ post({ev:'error', c:e.data}) } } })
          setInterval(function(){ if (p && p.getCurrentTime) post({ev:'time', t:p.getCurrentTime(), d:p.getDuration()}) }, 250)
        }
        </script></body></html>
        """
        webView.loadHTMLString(html, baseURL: URL(string: "https://stafflist.app"))
    }

    fileprivate func handle(_ m: [String: Any]) {
        switch m["ev"] as? String {
        case "ready":
            ready = true
            if let d = m["d"] as? Double, d > 0 { length = d }
        case "state":
            let s = m["s"] as? Int ?? -1
            playing = s == 1 || s == 3
            if s == 0 { time = 0 }
        case "time":
            if let t = m["t"] as? Double { time = t }
            if let d = m["d"] as? Double, d > 0 { length = d }
        case "error":
            failed = true
        default: break
        }
    }

    func play() { webView.evaluateJavaScript("if (p) { p.playVideo() }; true", completionHandler: nil) }
    func pause() { webView.evaluateJavaScript("if (p) { p.pauseVideo() }; true", completionHandler: nil) }
    func seek(_ t: Double) {
        time = t
        webView.evaluateJavaScript("if (p && p.seekTo) { p.seekTo(\(t), true) }; true", completionHandler: nil)
    }
    func stop() {
        webView.evaluateJavaScript("if (p) { p.stopVideo() }; true", completionHandler: nil)
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "yt")
    }
}
