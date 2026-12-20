import SwiftUI
import CryptoKit

/// Presentation destinations. Selecting one never changes a wallet's permission gates.
enum NativeWorkspace: String, CaseIterable, Identifiable {
    case overview = "Home", swap = "Swap", earn = "Earn", spend = "Spend"
    case approvals = "Approvals", activity = "History"
    case chats = "Messaging", settings = "Settings"
    case security = "Security", addressBook = "Address book", help = "How Zigs works"
    var id: String { rawValue }
    var symbol: String {
        switch self {
        case .overview: "square.grid.2x2"
        case .swap: "arrow.triangle.swap"
        case .earn: "chart.line.uptrend.xyaxis"
        case .spend: "creditcard"
        case .approvals: "checkmark.seal"
        case .activity: "clock.arrow.circlepath"
        case .chats: "bubble.left.and.bubble.right"
        case .settings: "slider.horizontal.3"
        case .security: "shield.lefthalf.filled"
        case .addressBook: "person.crop.rectangle.stack"
        case .help: "questionmark.circle"
        }
    }
    var needsWallet: Bool { [.overview, .approvals, .activity, .security].contains(self) }
}

struct NativeNavigation: View {
    let selected: NativeWorkspace
    var approvals = 0
    let choose: (NativeWorkspace) -> Void
    private static let sidebarItems: [NativeWorkspace] = [
        .overview, .swap, .earn, .spend, .activity, .chats, .settings,
        .security, .addressBook, .help,
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Self.sidebarItems) { item in navRow(item) }
        }
    }

    private func navRow(_ item: NativeWorkspace) -> some View {
        let isSelected = selected == item || (item == .activity && selected == .approvals)
        let title = item == .activity ? "Activity" : item.rawValue
        return Button { choose(item) } label: {
            WalletNavigationItem(title: title, symbol: item.symbol,
                selected: isSelected, count: item == .activity ? approvals : 0)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// Decorative artwork derived only from accepted public wallet metadata. No keys or network I/O.
struct WalletIdentity: View {
    var seed: String?
    var size: CGFloat = 52
    var body: some View {
        let digest = seed.map { Array(SHA256.hash(data: Data($0.utf8))) } ?? [UInt8](repeating: 128, count: 32)
        Canvas { context, canvas in
            let rect = CGRect(origin: .zero, size: canvas).insetBy(dx: 2, dy: 2)
            context.clip(to: Path(ellipseIn: rect))
            context.fill(Path(ellipseIn: rect), with: .linearGradient(
                Gradient(colors: [Color(white: 0.86), Color(white: 0.39), Color(white: 0.11)]),
                startPoint: .zero, endPoint: CGPoint(x: canvas.width, y: canvas.height)))
            for i in 0..<17 {
                let y = CGFloat(i) / 16 * canvas.height
                let offset = (CGFloat(digest[i]) / 255 - 0.5) * canvas.width * 0.6
                var path = Path()
                path.move(to: CGPoint(x: -8, y: y))
                path.addCurve(to: CGPoint(x: canvas.width + 8, y: y + offset),
                    control1: CGPoint(x: canvas.width * 0.28, y: y - canvas.height * 0.3),
                    control2: CGPoint(x: canvas.width * 0.65, y: y + canvas.height * 0.35 + offset))
                context.stroke(path, with: .color(Color.black.opacity(0.65)), lineWidth: max(1, canvas.width / 23))
            }
        }
        .frame(width: size, height: size)
        .overlay(Circle().strokeBorder(Color.metal.opacity(0.5)))
        .shadow(color: .black.opacity(0.18), radius: 5, y: 3)
        .accessibilityHidden(true)
    }
}

struct NativeWalletHeader: View {
    let name: String
    let network: String
    let rule: String
    var seed: String?
    let home: () -> Void
    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            WalletIdentity(seed: seed)
            VStack(alignment: .leading, spacing: 5) {
                Text(name).font(.nativeHeadline).fixedSize(horizontal: false, vertical: true)
                Text(network + " · " + rule).font(.nativeCaption).foregroundStyle(Color.mist)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            Button(action: home) { Image(systemName: "house").frame(width: 44, height: 44) }
                .buttonStyle(.plain).accessibilityLabel("Return to wallets")
                .help("Return to wallets")
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.room)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.line).frame(height: 1) }
    }
}

struct ZebraEmblem: View {
    var size: CGFloat = 112
    var body: some View {
        Image("Logo").resizable().scaledToFit().padding(size * 0.12)
            .frame(width: size, height: size)
            .background(LinearGradient(colors: [Color(white: 0.2), Color(white: 0.07)],
                startPoint: .topLeading, endPoint: .bottomTrailing), in: Circle())
            .overlay(Circle().strokeBorder(LinearGradient(colors: [Color(white: 0.85), Color(white: 0.3), Color(white: 0.6)],
                startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 3))
            .shadow(color: .black.opacity(0.2), radius: 12, y: 8)
            .accessibilityHidden(true)
    }
}

struct NativeWelcome: View {
    let create: () -> Void
    let join: () -> Void
    let restore: () -> Void
    let learn: () -> Void
    var returning = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var slide = 0
    @ScaledMetric(relativeTo: .body) private var pagerHeight: CGFloat = 196

    private let slides: [(eyebrow: String, title: String, body: String)] = [
        ("PRIVATE BY DEFAULT · ZCASH + SOLANA", "Private by design.\nSecured together.", "Hold shielded Zcash and private Solana together — designed like a private neobank with zero public balance trail."),
        ("THRESHOLD PROTECTION", "No single phone\ncan be drained.", "Approve payments across your own devices or team. No seed phrase lying around and no single device holds the full key."),
        ("PRIVATE EARN · 6 VERIFIED VAULTS", "Put private cash\nto work.", "Earn privately on shielded ZEC, SOL, and USDC with quantized privacy buckets and transparent exit liquidity.")
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            if returning {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 36) { returningIntro; ZebraEmblem(size: 148) }
                    VStack(alignment: .leading, spacing: 20) { ZebraEmblem(size: 96); returningIntro }
                }
            } else {
                onboardingPager
            }
            ZigsEdgeDivider()
            AdaptiveRow {
                Button("Create wallet", systemImage: "plus") {
                    ZigsHaptics.select()
                    create()
                }.primaryButton()
                Button("Join wallet", systemImage: "link") {
                    ZigsHaptics.select()
                    join()
                }
                Button("Recover", systemImage: "arrow.down.doc", action: restore)
            }
            Button("How Zigs works", systemImage: "arrow.up.right", action: learn)
                .buttonStyle(.plain).foregroundStyle(Color.zigsMint).frame(minHeight: 44)
        }
        .padding(24)
        .modifier(SatinSurface(radius: 28, highlight: true))
    }

    private var onboardingPager: some View {
        VStack(alignment: .leading, spacing: 14) {
            #if os(iOS)
            TabView(selection: $slide) {
                ForEach(slides.indices, id: \.self) { index in
                    slideCard(slides[index]).tag(index)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .frame(minHeight: pagerHeight)
            .onChange(of: slide) { _, _ in ZigsHaptics.tick() }
            #else
            slideCard(slides[slide])
            #endif

            HStack(spacing: 8) {
                ForEach(slides.indices, id: \.self) { i in
                    Button {
                        slide = i
                        ZigsHaptics.tick()
                    } label: {
                        Capsule()
                            .fill(slide == i ? Color.zigsMint : Color.mist)
                            .frame(width: slide == i ? 24 : 6, height: 6)
                            .animation(reduceMotion ? nil : .spring(response: 0.28, dampingFraction: 0.8), value: slide)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Slide \(i + 1) of \(slides.count)")
                    .accessibilityAddTraits(slide == i ? .isSelected : [])
                }
            }
            .frame(maxWidth: .infinity, alignment: .center)
        }
    }

    private func slideCard(_ item: (eyebrow: String, title: String, body: String)) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(item.eyebrow)
                .font(.system(.caption, design: .monospaced).weight(.medium))
                .tracking(1.3)
                .foregroundStyle(Color.zigsMint)
            Text(item.title)
                .font(.system(.title, design: .default).weight(.semibold)).tracking(-0.8)
                .fixedSize(horizontal: false, vertical: true)
            Text(item.body)
                .font(.nativeBody).foregroundStyle(Color.mist)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var returningIntro: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("PRIVATE MULTISIG NEOBANK")
                .font(.system(.caption, design: .monospaced).weight(.medium))
                .tracking(1.4)
                .foregroundStyle(Color.zigsMint)
            Text("Your wallets.\nShared control.")
                .font(.system(.largeTitle, design: .default).weight(.semibold)).tracking(-1)
                .fixedSize(horizontal: false, vertical: true)
            Text("A private wallet, controlled together. Each device keeps a key share. Every payment needs your agreed approvals.")
                .font(.nativeBody).foregroundStyle(Color.mist).fixedSize(horizontal: false, vertical: true)
        }.frame(maxWidth: 520, alignment: .leading)
    }
}

/// An unavailable quote never supplies a numeric wallet valuation.
struct NativePortfolioSummary: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionLabel(text: "USD estimate")
            Text("Price unavailable").font(.title2.weight(.semibold))
            Text("See your balance in ZEC below.")
                .font(.nativeCaption).foregroundStyle(Color.mist)
        }.accessibilityElement(children: .combine)
    }
}

struct NativeUnavailableAsset: View {
    let symbol: String
    let name: String
    let detail: String
    @State private var expanded = false
    var body: some View {
        Card {
            DisclosureGroup(isExpanded: $expanded) {
                Text(detail).font(.nativeSubheadline).foregroundStyle(Color.mist).padding(.top, 8)
                Text("Do not deposit this asset into a Zcash address.")
                    .font(.nativeCaption.weight(.medium)).foregroundStyle(Color.bad)
            } label: {
                HStack(spacing: 12) {
                    Text(symbol).font(.nativeHeadline).frame(width: 40, height: 40).modifier(InsetSurface())
                    VStack(alignment: .leading, spacing: 3) {
                        Text(name).font(.nativeSubheadline.weight(.semibold))
                        Text("Unavailable · do not deposit").font(.nativeCaption).foregroundStyle(Color.mist)
                    }
                }.frame(minHeight: 48)
            }.tint(.mist)
        }
    }
}

private struct NativeHomeKey: EnvironmentKey {
    static let defaultValue: @MainActor @Sendable () -> Void = {}
}
extension EnvironmentValues {
    var nativeHome: @MainActor @Sendable () -> Void {
        get { self[NativeHomeKey.self] }
        set { self[NativeHomeKey.self] = newValue }
    }
}

struct NativeCreationProgress: View {
    let step: Int
    let titles: [String]
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                ForEach(titles.indices, id: \.self) { i in
                    RoundedRectangle(cornerRadius: 2).fill(i <= step ? Color.signal : Color.line).frame(height: 3)
                }
            }.accessibilityHidden(true)
            Text("Step \(step + 1) of \(titles.count)").font(.nativeCaption).foregroundStyle(Color.mist)
        }.accessibilityLabel("Step \(step + 1) of \(titles.count): " + titles[step])
    }
}

struct NativeRuleDiagram: View {
    let required: Int
    let total: Int
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 44))], alignment: .leading, spacing: 10) {
                ForEach(0..<max(0, min(total, 7)), id: \.self) { i in
                    Image(systemName: i < required ? "person.fill.checkmark" : "person")
                        .font(.title3).foregroundStyle(i < required ? Color.signal : Color.mist)
                        .frame(width: 44, height: 44).modifier(InsetSurface())
                }
            }
            Text("Any \(required) of \(total). Every payment.").font(.nativeSubheadline.weight(.semibold))
        }.padding(.vertical, 8).accessibilityElement(children: .ignore)
            .accessibilityLabel("Illustration: any \(required) of \(total) signers approve. This is not a live approval status.")
    }
}

struct NativeTransactionSummary: View {
    let title: String
    let detail: String
    let amount: Int
    var incoming = false
    let status: String
    var kind: BadgeKind = .plain
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: incoming ? "arrow.down.left" : "arrow.up.right")
                    .foregroundStyle(incoming ? Color.good : Color.mist)
                    .frame(width: 36, height: 36).modifier(InsetSurface()).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.nativeSubheadline.weight(.medium)).foregroundStyle(Color.primary)
                        .fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading)
                    Text(detail).font(.nativeCaption).foregroundStyle(Color.mist)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.nativeCaption).foregroundStyle(Color.mist).accessibilityHidden(true)
            }
            AdaptiveRow {
                Money(zat: amount, size: 17, sign: incoming ? "in" : "out")
                Badge(text: status, kind: kind)
            }
        }.padding(.vertical, 12).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .contentShape(Rectangle())
    }
}

struct NativeSavedWalletSummary: View {
    let name: String
    let network: String
    let rule: String
    var viewOnly = false
    var amount: Int?
    var status: String?
    var pending = 0
    var unread = 0
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                Avatar(text: initials(name), size: 40)
                VStack(alignment: .leading, spacing: 5) {
                    Text(name).font(.nativeHeadline).foregroundStyle(Color.primary)
                        .fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading)
                    Text(network + " · " + rule).font(.nativeCaption).foregroundStyle(Color.mist)
                        .fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.nativeCaption).foregroundStyle(Color.mist)
                    .accessibilityHidden(true)
            }
            AdaptiveRow(spacing: 8) {
                if let amount { Money(zat: amount, size: 15) }
                if let status { Badge(text: status) }
                if viewOnly { Badge(text: "View only") }
                if pending > 0 { Badge(text: "\(pending) to approve", kind: .warn) }
                if unread > 0 { Badge(text: "\(unread) new", kind: .info) }
            }
        }.padding(16).frame(maxWidth: .infinity, minHeight: 80, alignment: .leading)
            .contentShape(Rectangle())
    }
}

/// Standardized 5-level mobile haptic grammar across Zigs iOS.
enum ZigsHaptics {
    static func tick() {
        #if os(iOS)
        UISelectionFeedbackGenerator().selectionChanged()
        #endif
    }

    static func select() {
        #if os(iOS)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        #endif
    }

    static func confirm() {
        #if os(iOS)
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        #endif
    }

    static func success() {
        #if os(iOS)
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        #endif
    }

    static func warning() {
        #if os(iOS)
        UINotificationFeedbackGenerator().notificationOccurred(.warning)
        #endif
    }
}

/// Physical Slide-to-Confirm gesture pill for irreversible financial actions on iOS.
struct ZigsSlideToConfirm: View {
    let label: String
    var confirmedLabel = "Confirmed"
    var enabled = true
    var accent: Color = .signal
    let onConfirm: () -> Void

    @State private var dragX: CGFloat = 0
    @State private var confirmed = false
    @State private var crossedMidpoint = false

    private let trackHeight: CGFloat = 56
    private let thumbSize: CGFloat = 48
    private let pad: CGFloat = 4

    var body: some View {
        GeometryReader { geo in
            let maxDrag = max(1, geo.size.width - thumbSize - pad * 2)
            let progress = min(1, max(0, dragX / maxDrag))

            ZStack(alignment: .leading) {
                Capsule()
                    .fill(confirmed ? accent.opacity(0.22) : Color.secondary.opacity(0.14))

                Capsule()
                    .fill(accent.opacity(0.28))
                    .frame(width: thumbSize + pad * 2 + dragX)

                Text(confirmed ? confirmedLabel : label)
                    .font(.nativeHeadline)
                    .foregroundStyle(confirmed ? accent : Color.primary)
                    .opacity(confirmed ? 1 : max(0.15, 1 - progress * 1.15))
                    .frame(maxWidth: .infinity)

                Circle()
                    .fill(enabled ? accent : Color.gray.opacity(0.4))
                    .frame(width: thumbSize, height: thumbSize)
                    .overlay(
                        Image(systemName: confirmed ? "checkmark" : "chevron.right")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(Color.black)
                    )
                    .offset(x: pad + dragX)
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { value in
                                guard enabled, !confirmed else { return }
                                let next = min(maxDrag, max(0, value.translation.width))
                                dragX = next
                                let ratio = next / maxDrag
                                if ratio >= 0.5 && !crossedMidpoint {
                                    crossedMidpoint = true
                                    ZigsHaptics.tick()
                                } else if ratio < 0.45 && crossedMidpoint {
                                    crossedMidpoint = false
                                }
                            }
                            .onEnded { _ in
                                guard enabled, !confirmed else { return }
                                if dragX / maxDrag >= 0.86 {
                                    confirmed = true
                                    ZigsHaptics.confirm()
                                    withAnimation(.spring(response: 0.28, dampingFraction: 0.78)) {
                                        dragX = maxDrag
                                    }
                                    onConfirm()
                                } else {
                                    crossedMidpoint = false
                                    withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
                                        dragX = 0
                                    }
                                }
                            }
                    )
            }
        }
        .frame(height: trackHeight)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction {
            guard enabled, !confirmed else { return }
            confirmed = true
            ZigsHaptics.confirm()
            onConfirm()
        }
    }
}

/// Finger-scrubbable interactive price/yield chart with haptic tick per data point on iOS.
struct ZigsScrubChart: View {
    let values: [Double]
    var accent: Color = .zigsMint
    @Binding var scrubIndex: Int?
    @State private var lastHapticIndex = -1

    var body: some View {
        GeometryReader { geo in
            Canvas { context, size in
                guard values.count >= 2, let minV = values.min(), let maxV = values.max() else { return }
                let span = max(maxV - minV, 1e-9)
                let padY: CGFloat = 12
                let usableH = max(1, size.height - padY * 2)
                let stepX = size.width / CGFloat(values.count - 1)

                let pts = values.enumerated().map { i, v in
                    CGPoint(x: CGFloat(i) * stepX, y: padY + CGFloat(1 - (v - minV) / span) * usableH)
                }

                var line = Path()
                line.move(to: pts[0])
                for i in 1..<pts.count {
                    let prev = pts[i - 1]
                    let curr = pts[i]
                    let midX = (prev.x + curr.x) / 2
                    line.addCurve(to: curr, control1: CGPoint(x: midX, y: prev.y), control2: CGPoint(x: midX, y: curr.y))
                }

                var fill = line
                fill.addLine(to: CGPoint(x: pts.last!.x, y: size.height))
                fill.addLine(to: CGPoint(x: pts.first!.x, y: size.height))
                fill.closeSubpath()

                context.fill(fill, with: .linearGradient(
                    Gradient(colors: [accent.opacity(0.28), accent.opacity(0.0)]),
                    startPoint: .zero,
                    endPoint: CGPoint(x: 0, y: size.height)
                ))
                context.stroke(line, with: .color(accent), style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))

                if let idx = scrubIndex, pts.indices.contains(idx) {
                    let p = pts[idx]
                    var rule = Path()
                    rule.move(to: CGPoint(x: p.x, y: 0))
                    rule.addLine(to: CGPoint(x: p.x, y: size.height))
                    context.stroke(rule, with: .color(accent.opacity(0.45)), lineWidth: 1.2)
                    context.fill(Path(ellipseIn: CGRect(x: p.x - 9, y: p.y - 9, width: 18, height: 18)), with: .color(accent.opacity(0.24)))
                    context.fill(Path(ellipseIn: CGRect(x: p.x - 4.5, y: p.y - 4.5, width: 9, height: 9)), with: .color(accent))
                }
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        guard values.count >= 2, geo.size.width > 1 else { return }
                        let frac = min(1, max(0, value.location.x / geo.size.width))
                        let idx = min(values.count - 1, max(0, Int((frac * CGFloat(values.count - 1)).rounded())))
                        if idx != lastHapticIndex {
                            lastHapticIndex = idx
                            scrubIndex = idx
                            ZigsHaptics.tick()
                        }
                    }
                    .onEnded { _ in
                        scrubIndex = nil
                        lastHapticIndex = -1
                    }
            )
        }
        .frame(height: 148)
    }
}

/// Tactile mobile numpad with haptic ticks per key press on iOS.
struct ZigsTactileNumpad: View {
    @Binding var value: String
    let symbol: String
    var maxDecimals: Int = 8
    var enabled: Bool = true

    private let grid: [[String]] = [
        ["1", "2", "3"],
        ["4", "5", "6"],
        ["7", "8", "9"],
        [".", "0", "⌫"],
    ]

    var body: some View {
        VStack(spacing: 10) {
            Text("\(value.isEmpty ? "0" : value) \(symbol)")
                .font(.system(size: 32, weight: .semibold, design: .monospaced))
                .monospacedDigit()
                .frame(maxWidth: .infinity)
            ForEach(grid, id: \.self) { row in
                HStack(spacing: 8) {
                    ForEach(row, id: \.self) { key in
                        Button {
                            press(key)
                        } label: {
                            Text(key)
                                .font(.system(size: 20, weight: .medium, design: .monospaced))
                                .frame(maxWidth: .infinity)
                                .frame(height: 48)
                                .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .disabled(!enabled)
                    }
                }
            }
        }
    }

    private func press(_ key: String) {
        guard enabled else { return }
        ZigsHaptics.tick()
        let cur = value.trimmingCharacters(in: .whitespaces)
        switch key {
        case "⌫":
            if !cur.isEmpty { value = String(cur.dropLast()) }
        case ".":
            if !cur.contains(".") { value = cur.isEmpty ? "0." : cur + "." }
        default:
            if let dot = cur.firstIndex(of: "."),
               cur.distance(from: dot, to: cur.endIndex) - 1 >= maxDecimals { return }
            value = cur == "0" ? key : cur + key
        }
    }
}

/// Phase 16: Lightweight pulsing skeleton placeholder honoring iOS Reduce Motion.
struct ZigsSkeleton: View {
    var height: CGFloat = 16
    var cornerRadius: CGFloat = 8
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulse = false

    var body: some View {
        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            .fill(Color.primary.opacity(reduceMotion ? 0.10 : (pulse ? 0.16 : 0.07)))
            .frame(height: height)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) {
                    pulse = true
                }
            }
    }
}
