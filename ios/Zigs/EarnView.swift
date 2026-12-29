import SwiftUI

struct EarnVaultStrategy: Identifiable {
    let id: String
    let label: String
    let assetSymbol: String
    var estApyPct: Double
    var rateFromFeed = false
    let summary: String
    var tvlLabel: String? = nil
    var exitLiquidityLabel: String? = nil
}

struct EarnVaultOption: Identifiable {
    let id: String
    let title: String
    let subtitle: String
    let assetSymbol: String
    var status: String
    var live: Bool
    var ratePct: Double
    let rateLabel: String
    let privacyBadge: String
    let riskScore: Int
    let riskLabel: String
    let riskNote: String
    let yieldNote: String
    let privacyNote: String
    let flowTitle: String
    let flowSteps: [(String, String)]
    var strategies: [EarnVaultStrategy]
    let presets: [Double]
    let quantized: Bool
    let accent: Color

    var rateBadge: String {
        if status == "preview" { return "Preview" }
        return live ? "Estimate" : "Example"
    }
}

private let earnHorizons: [(id: String, label: String, days: Double)] = [
    ("30d", "30D", 30),
    ("90d", "90D", 90),
    ("1y", "1Y", 365),
    ("3y", "3Y", 1095),
]

private func defaultNativeEarnVaults() -> [EarnVaultOption] {
    [
        EarnVaultOption(
            id: "zigs-zec-yield", title: "Shielded ZEC Yield", subtitle: "Native Zcash Vault",
            assetSymbol: "ZEC", status: "degraded", live: false, ratePct: 1.85, rateLabel: "Variable yield · APY",
            privacyBadge: "Wallet separation", riskScore: 2, riskLabel: "Low–Moderate Risk",
            riskNote: "Smart-contract and utilization risk; high utilization can delay withdrawals.",
            yieldNote: "Borrowing demand determines the rate. Withdrawals depend on pool liquidity.",
            privacyNote: "Funds leave your shielded balance through your device approval rule into an isolated vault.",
            flowTitle: "Confidential yield flow",
            flowSteps: [("Shielded Wallet", "Approved locally by your devices"),
                        ("Private Routing", "Uses a separate deposit address"),
                        ("Isolated Vault", "Withdrawals depend on pool liquidity")],
            strategies: [], presets: [5, 25, 100], quantized: false, accent: Color.zigsMint
        ),
        EarnVaultOption(
            id: "zigs-zec-credit", title: "Private Dollar Credit", subtitle: "ZEC Collateral · Isolated Line",
            assetSymbol: "ZEC", status: "degraded", live: false, ratePct: 8.50, rateLabel: "Borrowing APR",
            privacyBadge: "Isolated Position", riskScore: 3, riskLabel: "Moderate Risk (Liquidation)",
            riskNote: "If ZEC drops near your liquidation price, collateral may be liquidated to cover debt.",
            yieldNote: "Unlock private dollars against shielded ZEC without selling your position.",
            privacyNote: "Separate positions reduce direct links. Timing and amounts may still be observable.",
            flowTitle: "Confidential credit flow",
            flowSteps: [("Shielded ZEC Collateral", "Approved locally by your devices"),
                        ("Isolated Credit Vault", "Collateral is tracked separately"),
                        ("Private USD Settlement", "Hold privately or fund Zigs Cards")],
            strategies: [], presets: [10, 25, 100], quantized: false, accent: Color.zigsLavender
        ),
        EarnVaultOption(
            id: "zigs-zec-composable", title: "Composable Yield Vault", subtitle: "Automated Multi-Strategy · Isolated",
            assetSymbol: "ZEC", status: "degraded", live: false, ratePct: 6.80, rateLabel: "Estimated APY",
            privacyBadge: "Disposable Sub-Account", riskScore: 4, riskLabel: "Elevated Risk",
            riskNote: "Cross-chain bridge, smart-contract, and liquidity-pool impermanent loss risk.",
            yieldNote: "Captures multi-strategy lending and LP returns via an isolated disposable sub-account.",
            privacyNote: "Separate accounts reduce direct links. Amounts and timing can still identify a transfer.",
            flowTitle: "Isolated composable flow",
            flowSteps: [("Shielded ZEC Input", "Approved locally by your devices"),
                        ("Disposable Sub-Account", "Single-use isolated strategy account"),
                        ("Automated Yield Exit", "Returns privately to a fresh address")],
            strategies: [
                EarnVaultStrategy(id: "conservative-lend", label: "Conservative Lending", assetSymbol: "ZEC", estApyPct: 4.20, summary: "Overcollateralized ZEC lending pool."),
                EarnVaultStrategy(id: "balanced-lp", label: "Balanced Liquidity", assetSymbol: "ZEC", estApyPct: 6.80, summary: "Automated multi-pool ZEC liquidity."),
                EarnVaultStrategy(id: "active-vault", label: "Active Yield Strategy", assetSymbol: "ZEC", estApyPct: 9.80, summary: "Dynamic liquidity and fee compounding."),
            ], presets: [5, 25, 100], quantized: false, accent: Color(red: 0.22, green: 0.74, blue: 0.97)
        ),
        EarnVaultOption(
            id: "zigs-sol-yield", title: "Shielded SOL Yield", subtitle: "Staking with automatic rewards",
            assetSymbol: "SOL", status: "degraded", live: false, ratePct: 6.52, rateLabel: "Staking APY",
            privacyBadge: "Ring-Shielded Accrual", riskScore: 2, riskLabel: "Low–Moderate Risk",
            riskNote: "Validator penalties or a faulty contract can cost you SOL. Selling early can return less than your stake.",
            yieldNote: "Staking rewards are reinvested automatically. Network and exit costs reduce what you keep.",
            privacyNote: "Common SOL amounts help deposits look alike. Timing can still reveal connections.",
            flowTitle: "Ring-to-Ring private staking flow",
            flowSteps: [("Private Ring Exit", "A separate address receives a standard amount of SOL"),
                        ("Stake SOL", "The pool reinvests rewards automatically"),
                        ("Staking balance", "The value of your share can rise or fall")],
            strategies: [
                EarnVaultStrategy(id: "sol-basket", label: "Multi-Validator Basket", assetSymbol: "SOL", estApyPct: 6.52, summary: "Diversified validator basket compounding silently."),
                EarnVaultStrategy(id: "sol-core", label: "Core Liquid Stake", assetSymbol: "SOL", estApyPct: 6.10, summary: "Validator earnings include fees from ordering transactions."),
                EarnVaultStrategy(id: "sol-zerofee", label: "0% validator commission", assetSymbol: "SOL", estApyPct: 5.88, summary: "Network and exit fees still apply."),
            ], presets: [1, 5, 10, 25], quantized: true, accent: Color(red: 0.96, green: 0.62, blue: 0.04)
        ),
        EarnVaultOption(
            id: "zigs-sol-usd", title: "Private Dollar Yield", subtitle: "Solana USDC Vaults",
            assetSymbol: "USDC", status: "degraded", live: false, ratePct: 4.34, rateLabel: "Dollar yield · APY",
            privacyBadge: "Ring-Shielded Shares", riskScore: 2, riskLabel: "Low–Moderate Risk",
            riskNote: "USDC vault shares can lose value. Withdrawals may wait for borrowers to repay and for settlement.",
            yieldNote: "Borrowers pay interest into a USDC vault. The value of each share varies.",
            privacyNote: "Standard deposit sizes can reduce links between transfers. Timing is still observable.",
            flowTitle: "Ring-shielded dollar vault flow",
            flowSteps: [("Standard amount", "USDC leaves through a separate address"),
                        ("Vault Share Mint", "You receive shares with a variable USDC value"),
                        ("Ring-Shielded Shares", "Withdrawal timing depends on available cash")],
            strategies: [
                EarnVaultStrategy(id: "usd-prime", label: "Core Prime Dollar", assetSymbol: "USDC", estApyPct: 4.34, summary: "Overcollateralized prime USDC lending vault."),
                EarnVaultStrategy(id: "usd-balanced", label: "Balanced Dollar Vault", assetSymbol: "USDC", estApyPct: 4.85, summary: "Multi-reserve curated USDC lending pool."),
                EarnVaultStrategy(id: "usd-rwa", label: "Treasury & Credit Dollar", assetSymbol: "USDC", estApyPct: 5.40, summary: "Diversified credit and treasury-backed USDC vault."),
            ], presets: [100, 500, 1000, 5000], quantized: true, accent: Color(red: 0.08, green: 0.72, blue: 0.65)
        ),
        EarnVaultOption(
            id: "zigs-sol-confidential", title: "Confidential Vaults", subtitle: "Preview · transfers unavailable",
            assetSymbol: "SOL", status: "preview", live: false, ratePct: 6.52, rateLabel: "Benchmark APY",
            privacyBadge: "Privacy preview", riskScore: 3, riskLabel: "Audit-Gated Preview",
            riskNote: "Emerging ZK and MPC vault contracts carry novel cryptography risk; locked pending audits.",
            yieldNote: "Targets native staking and dollar yield directly inside encrypted on-chain state.",
            privacyNote: "The design aims to hide balances. Timing and amounts could still reveal connections.",
            flowTitle: "Proposed vault design",
            flowSteps: [("Local ZK Proof", "Devices prove balance without revealing amount"),
                        ("Encrypted Vault State", "The design aims to conceal changes in value"),
                        ("Silent Private Exit", "Principal and yield return inside your Private Ring")],
            strategies: [
                EarnVaultStrategy(id: "conf-ring-escrow", label: "Private Ring Escrow Stake", assetSymbol: "SOL", estApyPct: 6.52, summary: "Programmable Ring escrow stakes SOL inside encrypted state."),
                EarnVaultStrategy(id: "conf-mpc-dollar", label: "Encrypted MPC Dollar Vault", assetSymbol: "USDC", estApyPct: 4.34, summary: "Multi-party encrypted vault accounting with hidden size."),
                EarnVaultStrategy(id: "conf-stream-vault", label: "Confidential Streaming Vault", assetSymbol: "USDC", estApyPct: 4.79, summary: "Native confidential-transfer vault shares."),
            ], presets: [1, 5, 10, 25], quantized: true, accent: Color(red: 0.51, green: 0.55, blue: 0.97)
        ),
    ]
}

struct NativeEarnView: View {
    @Binding var refreshID: Int
    private struct MarketTask: Equatable {
        let phase: ScenePhase
        let refreshID: Int
    }
    @Environment(\.scenePhase) private var scenePhase
    @State private var vaults = defaultNativeEarnVaults()
    @State private var marketDate: Date?
    @State private var activeId = "zigs-zec-yield"
    @State private var strategyId: String? = nil
    @State private var horizonId = "1y"
    @State private var amounts: [String: Double] = [:]
    private var amount: Double {
        amounts[unit] ?? (unit == "USDC" ? 1000 : unit == "SOL" ? 10 : 25)
    }
    @State private var routeNotice: String? = nil
    @AppStorage("zigs.earn.notify.confidential") private var auditAlertSaved = false

    private var active: EarnVaultOption {
        vaults.first { $0.id == activeId } ?? vaults[0]
    }
    private var activeStrategy: EarnVaultStrategy? {
        active.strategies.first { $0.id == strategyId } ?? active.strategies.first
    }
    private var ratePct: Double {
        activeStrategy?.estApyPct ?? active.ratePct
    }
    private var unit: String {
        activeStrategy?.assetSymbol ?? active.assetSymbol
    }
    private var horizon: (id: String, label: String, days: Double) {
        earnHorizons.first { $0.id == horizonId } ?? earnHorizons[2]
    }
    @State private var scrubIdx: Int? = nil

    private var compoundingCurve: [Double] {
        guard active.id != "zigs-zec-credit", ratePct > -100, amount > 0 else { return [] }
        return (0..<24).map { idx in
            let day = Double(Int((horizon.days * Double(idx)) / 23.0))
            return amount * pow(1.0 + ratePct / 100.0, day / 365.0)
        }
    }

    private var projectedGain: Double {
        amount * (pow(1.0 + ratePct / 100.0, horizon.days / 365.0) - 1.0)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 4) {
                Text("ZIGS PRIVATE YIELD & CREDIT")
                    .font(.system(.caption, design: .monospaced).weight(.semibold))
                    .foregroundStyle(Color.mist)
                Text("Earn and borrow").font(.title2.weight(.semibold))
                Text("Compare simulated returns and borrowing costs. Transfers are unavailable here.")
                    .font(.nativeSubheadline).foregroundStyle(Color.mist)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(vaults) { v in
                        let isOn = v.id == active.id
                        Button {
                            ZigsHaptics.select()
                            activeId = v.id
                            strategyId = v.strategies.first?.id
                            routeNotice = nil
                            scrubIdx = nil
                        } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(v.title).font(.nativeSubheadline.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
                                    Spacer(minLength: 4)
                                    Circle().fill(v.accent).frame(width: 7, height: 7)
                                }
                                Text(String(format: "%.2f%%", v.ratePct)).font(.headline.monospacedDigit())
                                Text(v.rateBadge).font(.nativeCaption).foregroundStyle(Color.mist)
                                if v.live, let marketDate {
                                    Text(marketDate.formatted()).font(.nativeCaption).foregroundStyle(Color.mist)
                                }
                            }
                            .frame(width: 182, alignment: .leading)
                            .padding(12)
                            .background(isOn ? Color.inset : Color.room, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .strokeBorder(isOn ? Color.primary : Color.line, lineWidth: isOn ? 1.5 : 1))
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(isOn ? .isSelected : [])
                    }
                }
            }

            Card {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(active.rateLabel).font(.nativeCaption).foregroundStyle(Color.mist)
                            if !(activeStrategy?.rateFromFeed ?? active.live) {
                                Text("Illustrative rate").font(.nativeCaption).foregroundStyle(Color.mist)
                            }
                            Text(String(format: "%.2f%%", ratePct))
                                .font(.title.weight(.semibold).monospacedDigit())
                                .foregroundStyle(Color.primary)
                        }
                        Spacer()
                        Text(active.privacyBadge)
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .background(active.accent.opacity(0.15), in: Capsule())
                            .foregroundStyle(Color.primary)
                    }

                    if let marketDate, activeStrategy?.rateFromFeed ?? active.live {
                        Text("Estimate updated \(marketDate.formatted())")
                            .font(.nativeCaption).foregroundStyle(Color.mist)
                    }
                    if let strategy = activeStrategy, strategy.estApyPct != active.ratePct {
                        Text("The vault tile shows the default rate. This projection uses \(strategy.label).")
                            .font(.nativeCaption)
                    }
                    if compoundingCurve.count >= 2 {
                        let idx = min(max(scrubIdx ?? (compoundingCurve.count - 1), 0), compoundingCurve.count - 1)
                        let dayAt = Int((horizon.days * Double(idx)) / Double(compoundingCurve.count - 1))
                        let valAt = compoundingCurve[idx]
                        let gainAt = valAt - amount
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text("Projected balance · Day \(dayAt)").font(.caption).foregroundStyle(Color.mist)
                                Spacer()
                                Text("\(formatValue(valAt, plus: false)) (\(formatValue(gainAt, plus: true)))")
                                    .font(.caption.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(Color.primary)
                            }
                            ZigsScrubChart(values: compoundingCurve, accent: active.accent, scrubIndex: $scrubIdx)
                        }
                    }

                    HStack(spacing: 8) {
                        ForEach(earnHorizons, id: \.id) { h in
                            Button(h.label) {
                                ZigsHaptics.tick()
                                horizonId = h.id
                                scrubIdx = nil
                            }
                                .font(.caption.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                                .background(horizonId == h.id ? active.accent.opacity(0.2) : Color.inset,
                                            in: RoundedRectangle(cornerRadius: 8))
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(horizonId == h.id ? .isSelected : [])
                        }
                    }

                    if !active.strategies.isEmpty {
                        VStack(spacing: 8) {
                            ForEach(active.strategies) { s in
                                let on = s.id == activeStrategy?.id
                                Button {
                                    strategyId = s.id
                                    scrubIdx = nil
                                    routeNotice = nil
                                } label: {
                                    VStack(alignment: .leading, spacing: 2) {
                                        HStack {
                                            Text(s.label).font(.subheadline.weight(.semibold))
                                                .fixedSize(horizontal: false, vertical: true)
                                            Spacer()
                                            Text(String(format: "%.2f%%", s.estApyPct))
                                                .font(.subheadline.weight(.bold)).foregroundStyle(Color.primary)
                                                .fixedSize()
                                        }
                                        if !s.rateFromFeed {
                                            Text("Illustrative rate").font(.nativeCaption).foregroundStyle(Color.mist)
                                        }
                                        if active.status == "preview" {
                                            Text("\(s.assetSymbol) · Transfers unavailable pending audit")
                                                .font(.nativeCaption).foregroundStyle(Color.mist)
                                        } else {
                                            Text(s.summary).font(.nativeCaption).foregroundStyle(Color.mist)
                                        }
                                    }
                                    .padding(10)
                                    .background(on ? Color.inset : Color.room, in: RoundedRectangle(cornerRadius: 10))
                                    .overlay(RoundedRectangle(cornerRadius: 10)
                                        .strokeBorder(on ? Color.primary : Color.line, lineWidth: 1))
                                }
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(on ? .isSelected : [])
                            }
                        }
                    }

                    let presets = unit == "USDC" ? [100.0, 500.0, 1000.0, 5000.0] : active.presets
                    HStack(spacing: 8) {
                        ForEach(presets, id: \.self) { p in
                            let label = "\(Int(p)) \(unit)"
                            Button(label) {
                                amounts[unit] = p
                                scrubIdx = nil
                                routeNotice = nil
                            }
                                .font(.caption.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                                .background(amount == p ? active.accent.opacity(0.2) : Color.inset,
                                            in: RoundedRectangle(cornerRadius: 8))
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(amount == p ? .isSelected : [])
                        }
                    }

                    if active.quantized {
                        Text("Standard amounts help deposits look alike. Timing can still reveal connections.")
                            .font(.caption).foregroundStyle(Color.primary)
                    }

                    if active.id == "zigs-zec-credit" {
                        LabeledContent("Simulated collateral", value: formatValue(amount, plus: false))
                        LabeledContent("Variable borrow APR", value: String(format: "%.2f%%", ratePct))
                        let cost = 100 * ratePct / 100 * horizon.days / 365
                        LabeledContent("Example interest on 100 USDC · \(horizon.label)",
                                       value: String(format: "%.2f USDC", cost))
                        Text("Assumes a constant rate and simple interest, before fees. Actual limits and liquidation terms require a quote.")
                            .font(.nativeCaption).foregroundStyle(Color.mist)
                    } else {
                        LabeledContent("Projected (\(horizon.label))", value: formatValue(projectedGain, plus: true))
                        LabeledContent("Est. ending balance", value: formatValue(amount + projectedGain, plus: false))
                    }

                    Text(active.riskNote).font(.nativeSubheadline)
                    if let notice = routeNotice {
                        Text(notice).font(.caption).foregroundStyle(Color.signal)
                    }

                    if active.status == "preview" {
                        Text("Transfers are unavailable pending security review. This reminder stays on this device. You can remove it here. No notifications are sent.")
                            .font(.nativeCaption).foregroundStyle(Color.mist)
                        Button(auditAlertSaved ? "Remove local reminder" : "Save a reminder on this device") {
                            auditAlertSaved.toggle()
                        }
                        .primaryButton()
                    } else {
                        Button("View transfer requirements") {
                            routeNotice = active.id == "zigs-sol-usd"
                                ? "USDC deposits require an audited route. Deposits are currently unavailable."
                                : "Check the vault, destination, fees and where you can withdraw before funding. This view only simulates amounts."
                        }
                        .primaryButton()
                    }
                }
            }

            Card {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Yield, Risk & Privacy Breakdown").font(.nativeHeadline)
                    Text("How it works: \(active.yieldNote)").font(.nativeCaption).foregroundStyle(Color.mist)
                    Text("Risk profile (\(active.riskLabel)): \(active.riskNote)").font(.nativeCaption).foregroundStyle(Color.mist)
                    Text("Privacy (\(active.privacyBadge)): \(active.privacyNote)").font(.nativeCaption).foregroundStyle(Color.mist)
                }
            }

            Card {
                VStack(alignment: .leading, spacing: 8) {
                    Text(active.flowTitle).font(.nativeHeadline)
                    ForEach(Array(active.flowSteps.enumerated()), id: \.offset) { idx, step in
                        LabeledContent("0\(idx + 1) · \(step.0)", value: step.1)
                            .font(.nativeCaption)
                    }
                }
            }
        }
        #if os(macOS)
        .toolbar {
            ToolbarItem(placement: .automatic) {
                Button("Refresh markets", systemImage: "arrow.clockwise") {
                    refreshID += 1
                }
            }
        }
        #endif
        .task(id: MarketTask(phase: scenePhase, refreshID: refreshID)) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                let started = Date()
                await loadLiveMarkets()
                // Failed reads and nearly expired snapshots still respect the feed's cache window.
                let cooldown = min(60, 60 + started.timeIntervalSinceNow)
                if cooldown > 0 {
                    try? await Task.sleep(nanoseconds: UInt64(cooldown * 1_000_000_000))
                }
            }
        }
    }

    private func formatValue(_ v: Double, plus: Bool) -> String {
        let prefix = v < 0 ? "−" : plus && v > 0 ? "+" : ""
        if unit == "USDC" { return String(format: "%@$%.2f", prefix, abs(v)) }
        return String(format: "%@%.4f %@", prefix, abs(v), unit)
    }

    private func marketRate(_ raw: Any?) -> Double? {
        guard let number = raw as? NSNumber,
              CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue.isFinite, number.doubleValue > -100 else { return nil }
        return number.doubleValue
    }

    private func reported(_ raw: Any?) -> Bool {
        guard let flag = raw as? NSNumber else { return false }
        return CFGetTypeID(flag) == CFBooleanGetTypeID() && flag.boolValue
    }

    @MainActor private func loadLiveMarkets() async {
        vaults = defaultNativeEarnVaults()
        marketDate = nil
        let timestamp = ISO8601DateFormatter()
        timestamp.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let url = URL(string: "https://app.zigs.app/earn/markets") else { return }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        req.setValue("mobile", forHTTPHeaderField: "X-Zigs-Client")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let stamp = root["updatedAt"] as? String,
              let updated = timestamp.date(from: stamp),
              updated.timeIntervalSinceNow > -120, updated.timeIntervalSinceNow <= 0,
              !Task.isCancelled,
              let list = root["markets"] as? [[String: Any]] else { return }
        var byId: [String: [String: Any]] = [:]
        for item in list { if let id = item["id"] as? String { byId[id] = item } }
        if !Task.isCancelled {
            marketDate = updated
            vaults = defaultNativeEarnVaults().map { base in
                guard let remote = byId[base.id] else { return base }
                var copy = base
                let sourced = base.status != "preview" && reported(remote["live"])
                guard let metrics = remote["metrics"] as? [String: Any] else { return copy }
                let key: String
                switch base.id {
                case "zigs-zec-yield": key = "supplyApyPct"
                case "zigs-zec-credit": key = "borrowAprPct"
                default: key = "defaultApyPct"
                }
                let strategies = metrics["strategies"] as? [[String: Any]] ?? []
                for index in base.strategies.indices {
                    let id = base.strategies[index].id
                    guard let item = strategies.first(where: { $0["id"] as? String == id }),
                          let apy = marketRate(item["estApyPct"]) else { continue }
                    copy.strategies[index].estApyPct = apy
                    copy.strategies[index].rateFromFeed = sourced && reported(item["rateFromFeed"])
                }
                if let rate = marketRate(metrics[key]), key != "borrowAprPct" || rate >= 0 {
                    copy.ratePct = rate
                    if let first = copy.strategies.first {
                        copy.live = first.rateFromFeed && first.estApyPct == rate
                    } else {
                        copy.live = sourced
                    }
                }
                return copy
            }
        }
        let remaining = max(0, 120 + updated.timeIntervalSinceNow)
        try? await Task.sleep(nanoseconds: UInt64(remaining * 1_000_000_000))
        if !Task.isCancelled {
            marketDate = nil
            vaults = defaultNativeEarnVaults()
        }
    }
}
