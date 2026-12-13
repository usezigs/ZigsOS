import SwiftUI

struct EarnVaultStrategy: Identifiable {
    let id: String
    let label: String
    let assetSymbol: String
    let estApyPct: Double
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
            id: "zigs-zec-yield", title: "Shielded ZEC Yield", subtitle: "Native Zcash Vault · Instant Exit",
            assetSymbol: "ZEC", status: "live", live: false, ratePct: 1.85, rateLabel: "LIVE VARIABLE YIELD",
            privacyBadge: "Zero Main-Wallet Linkage", riskScore: 2, riskLabel: "Low–Moderate Risk",
            riskNote: "Smart-contract and utilization risk; high utilization can briefly delay instant exits.",
            yieldNote: "Variable native ZEC yield compounding continuously with instant withdrawal.",
            privacyNote: "Funds leave your shielded balance through your device approval rule into an isolated vault.",
            flowTitle: "Confidential yield flow",
            flowSteps: [("Shielded Wallet", "Approved locally by your devices"),
                        ("Private Routing", "Breaks link to your main wallet"),
                        ("Isolated Vault", "Earns native ZEC with instant exit")],
            strategies: [], presets: [5, 25, 100], quantized: false, accent: Color.zigsMint
        ),
        EarnVaultOption(
            id: "zigs-zec-credit", title: "Private Dollar Credit", subtitle: "ZEC Collateral · Isolated Line",
            assetSymbol: "ZEC", status: "live", live: false, ratePct: 8.50, rateLabel: "ISOLATED BORROW APR",
            privacyBadge: "Isolated Position", riskScore: 3, riskLabel: "Moderate Risk (Liquidation)",
            riskNote: "If ZEC drops near your liquidation price, collateral may be liquidated to cover debt.",
            yieldNote: "Unlock private dollars against shielded ZEC without selling your position.",
            privacyNote: "Isolated per-position vault keeps your main balance and spending history private.",
            flowTitle: "Confidential credit flow",
            flowSteps: [("Shielded ZEC Collateral", "Approved locally by your devices"),
                        ("Isolated Credit Vault", "Zero pooled contagion across users"),
                        ("Private USD Settlement", "Hold privately or fund Zigs Cards")],
            strategies: [], presets: [10, 25, 100], quantized: false, accent: Color.zigsLavender
        ),
        EarnVaultOption(
            id: "zigs-zec-composable", title: "Composable Yield Vault", subtitle: "Automated Multi-Strategy · Isolated",
            assetSymbol: "ZEC", status: "live", live: false, ratePct: 6.80, rateLabel: "EST. COMPOSABLE APY",
            privacyBadge: "Disposable Sub-Account", riskScore: 4, riskLabel: "Elevated Risk",
            riskNote: "Cross-chain bridge, smart-contract, and liquidity-pool impermanent loss risk.",
            yieldNote: "Captures multi-strategy lending and LP returns via an isolated disposable sub-account.",
            privacyNote: "Each position runs in a disposable sub-account so your main Zigs wallet stays unlinked.",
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
            id: "zigs-sol-yield", title: "Shielded SOL Yield", subtitle: "Private Ring Staking · Zero Claim Pings",
            assetSymbol: "SOL", status: "live", live: false, ratePct: 6.52, rateLabel: "LIVE SHIELDED STAKING APY",
            privacyBadge: "Ring-Shielded Accrual", riskScore: 2, riskLabel: "Low–Moderate Risk",
            riskNote: "Validator slashing, staking pool smart-contract, and exit-spread risk during volatility.",
            yieldNote: "Appreciating liquid-staking balance compounds validator and MEV rewards with zero claim pings.",
            privacyNote: "Quantized SOL exits your Private Ring via a disposable keypair and re-enters encrypted.",
            flowTitle: "Ring-to-Ring private staking flow",
            flowSteps: [("Private Ring Exit", "Quantized SOL leaves via disposable keypair"),
                        ("Atomic Staking", "Converts in one tx with zero claim pings"),
                        ("Re-Shielded Accrual", "Yield-bearing token compounds inside your Ring")],
            strategies: [
                EarnVaultStrategy(id: "sol-basket", label: "Multi-Validator Basket", assetSymbol: "SOL", estApyPct: 6.52, summary: "Diversified validator basket compounding silently."),
                EarnVaultStrategy(id: "sol-core", label: "Core Liquid Stake", assetSymbol: "SOL", estApyPct: 6.10, summary: "Deepest Solana staking liquidity with MEV rewards."),
                EarnVaultStrategy(id: "sol-zerofee", label: "Zero-Fee Validator Pool", assetSymbol: "SOL", estApyPct: 5.88, summary: "0%-commission staking pool with zero claim pings."),
            ], presets: [1, 5, 10, 25], quantized: true, accent: Color(red: 0.96, green: 0.62, blue: 0.04)
        ),
        EarnVaultOption(
            id: "zigs-sol-usd", title: "Private Dollar Yield", subtitle: "Solana USDC Vaults · Live Exit Liquidity",
            assetSymbol: "USDC", status: "live", live: false, ratePct: 4.34, rateLabel: "30-DAY REALIZED DOLLAR APY",
            privacyBadge: "Ring-Shielded Shares", riskScore: 2, riskLabel: "Low–Moderate Risk",
            riskNote: "Borrower utilization can temporarily cap instant withdrawals; verify exit liquidity first.",
            yieldNote: "Overcollateralized USDC vaults compound continuously into an appreciating receipt share.",
            privacyNote: "Quantized USDC deposits via a disposable account and re-enters encrypted as vault shares.",
            flowTitle: "Ring-shielded dollar vault flow",
            flowSteps: [("Quantized Dollar Exit", "Standard USDC bucket exits via disposable account"),
                        ("Vault Share Mint", "Mints appreciating dollar vault shares in one tx"),
                        ("Ring-Shielded Shares", "Vault shares re-enter encrypted with live liquidity")],
            strategies: [
                EarnVaultStrategy(id: "usd-prime", label: "Core Prime Dollar", assetSymbol: "USDC", estApyPct: 4.34, summary: "Overcollateralized prime USDC lending vault."),
                EarnVaultStrategy(id: "usd-balanced", label: "Balanced Dollar Vault", assetSymbol: "USDC", estApyPct: 4.85, summary: "Multi-reserve curated USDC lending pool."),
                EarnVaultStrategy(id: "usd-rwa", label: "Treasury & Credit Dollar", assetSymbol: "USDC", estApyPct: 5.40, summary: "Diversified credit and treasury-backed USDC vault."),
            ], presets: [100, 500, 1000, 5000], quantized: true, accent: Color(red: 0.08, green: 0.72, blue: 0.65)
        ),
        EarnVaultOption(
            id: "zigs-sol-confidential", title: "Confidential Vaults", subtitle: "Encrypted State · Zero Public Hop",
            assetSymbol: "SOL", status: "preview", live: false, ratePct: 6.52, rateLabel: "BENCHMARK CONFIDENTIAL APY",
            privacyBadge: "Zero Public Hop", riskScore: 3, riskLabel: "Audit-Gated Preview",
            riskNote: "Emerging ZK and MPC vault contracts carry novel cryptography risk; locked pending audits.",
            yieldNote: "Targets native staking and dollar yield directly inside encrypted on-chain state.",
            privacyNote: "No plaintext conversion hop: deposit size, share balance, and yield stay encrypted end-to-end.",
            flowTitle: "End-to-end encrypted vault flow",
            flowSteps: [("Local ZK Proof", "Devices prove balance without revealing amount"),
                        ("Encrypted Vault State", "Yield accrues inside ciphertext with 0 public hops"),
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
    @State private var vaults = defaultNativeEarnVaults()
    @State private var activeId = "zigs-zec-yield"
    @State private var strategyId: String? = nil
    @State private var horizonId = "1y"
    @State private var amount: Double = 25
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
        guard active.id != "zigs-zec-credit", ratePct > 0, amount > 0 else { return [] }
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
                    .font(.system(size: 11, weight: .semibold, design: .monospaced))
                    .foregroundStyle(Color.zigsMint)
                Text("Put private Zcash & Solana to work").font(.title2.weight(.semibold))
                Text("Simulate shielded yield, private credit, or encrypted vaults and verify your privacy boundary.")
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
                            amount = v.presets.count > 1 ? v.presets[1] : (v.presets.first ?? 10)
                            routeNotice = nil
                            scrubIdx = nil
                        } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(v.title).font(.caption.weight(.semibold)).lineLimit(1)
                                    Spacer(minLength: 4)
                                    Circle().fill(v.accent).frame(width: 7, height: 7)
                                }
                                HStack(alignment: .firstTextBaseline) {
                                    Text(String(format: "%.2f%%", v.ratePct)).font(.headline.monospacedDigit())
                                    Spacer()
                                    Text(v.status == "preview" ? "Audit Gate" : "Live")
                                        .font(.caption2).foregroundStyle(Color.mist)
                                }
                            }
                            .frame(width: 164)
                            .padding(12)
                            .background(Color.white.opacity(isOn ? 0.09 : 0.04), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .strokeBorder(isOn ? v.accent : Color.white.opacity(0.1), lineWidth: isOn ? 1.5 : 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            Card {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(active.rateLabel).font(.caption2).foregroundStyle(Color.mist)
                            Text(String(format: "%.2f%%", ratePct))
                                .font(.system(size: 30, weight: .bold, design: .rounded))
                                .foregroundStyle(active.accent)
                        }
                        Spacer()
                        Text(active.privacyBadge)
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .background(active.accent.opacity(0.15), in: Capsule())
                            .foregroundStyle(active.accent)
                    }

                    if compoundingCurve.count >= 2 {
                        let idx = min(max(scrubIdx ?? (compoundingCurve.count - 1), 0), compoundingCurve.count - 1)
                        let dayAt = Int((horizon.days * Double(idx)) / Double(compoundingCurve.count - 1))
                        let valAt = compoundingCurve[idx]
                        let gainAt = max(valAt - amount, 0)
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text("Projected balance · Day \(dayAt)").font(.caption).foregroundStyle(Color.mist)
                                Spacer()
                                Text(unit == "USDC"
                                     ? String(format: "$%.2f (+$%.2f)", valAt, gainAt)
                                     : String(format: "%.4f %@ (+%.4f)", valAt, unit, gainAt))
                                    .font(.caption.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(active.accent)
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
                                .frame(maxWidth: .infinity).padding(.vertical, 7)
                                .background(horizonId == h.id ? active.accent.opacity(0.2) : Color.white.opacity(0.05),
                                            in: RoundedRectangle(cornerRadius: 8))
                                .buttonStyle(.plain)
                        }
                    }

                    if !active.strategies.isEmpty {
                        VStack(spacing: 8) {
                            ForEach(active.strategies) { s in
                                let on = s.id == activeStrategy?.id
                                Button {
                                    strategyId = s.id
                                    amount = s.assetSymbol == "USDC" ? 1000 : (active.presets.count > 1 ? active.presets[1] : 10)
                                    routeNotice = nil
                                } label: {
                                    VStack(alignment: .leading, spacing: 2) {
                                        HStack {
                                            Text(s.label).font(.subheadline.weight(.semibold))
                                            Spacer()
                                            Text(String(format: "%.2f%%", s.estApyPct))
                                                .font(.subheadline.weight(.bold)).foregroundStyle(active.accent)
                                        }
                                        Text(s.summary).font(.caption).foregroundStyle(Color.mist)
                                    }
                                    .padding(10)
                                    .background(Color.white.opacity(on ? 0.08 : 0.03), in: RoundedRectangle(cornerRadius: 10))
                                    .overlay(RoundedRectangle(cornerRadius: 10)
                                        .strokeBorder(on ? active.accent : Color.white.opacity(0.08), lineWidth: 1))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    let presets = unit == "USDC" ? [100.0, 500.0, 1000.0, 5000.0] : active.presets
                    HStack(spacing: 8) {
                        ForEach(presets, id: \.self) { p in
                            let label = unit == "USDC" ? String(format: "$%.0f", p) : "\(Int(p)) \(unit)"
                            Button(label) { amount = p; routeNotice = nil }
                                .font(.caption.weight(.semibold))
                                .frame(maxWidth: .infinity).padding(.vertical, 7)
                                .background(amount == p ? active.accent.opacity(0.2) : Color.white.opacity(0.05),
                                            in: RoundedRectangle(cornerRadius: 8))
                                .buttonStyle(.plain)
                        }
                    }

                    if active.quantized {
                        Text("Quantized privacy bucket · reduces amount-correlation across Ring exits.")
                            .font(.caption).foregroundStyle(active.accent)
                    }

                    if active.id == "zigs-zec-credit" {
                        LabeledContent("Simulated collateral", value: formatValue(amount, plus: false))
                        LabeledContent("Variable borrow APR", value: String(format: "%.2f%%", ratePct))
                        LabeledContent("Max LTV / Liquidation", value: "66.7% / 71.4%")
                    } else {
                        LabeledContent("Projected (\(horizon.label))", value: formatValue(projectedGain, plus: true))
                        LabeledContent("Est. ending balance", value: formatValue(amount + projectedGain, plus: false))
                    }

                    if let notice = routeNotice {
                        Text(notice).font(.caption).foregroundStyle(Color.signal)
                    }

                    if active.status == "preview" {
                        Button(auditAlertSaved ? "Activation Alert Saved Locally" : "Notify Me When Audit Gate Opens") {
                            auditAlertSaved.toggle()
                        }
                        .primaryButton()
                    } else {
                        Button("Verify Route & Deploy \(formatValue(amount, plus: false))") {
                            routeNotice = active.id == "zigs-sol-usd"
                                ? "Verified Private USDC Ring routing activates once staging audit completes. Unverified transfers are blocked."
                                : "Verified route quote required before deploying funds. Zigs blocks unverified transfers."
                        }
                        .primaryButton()
                    }
                }
            }

            Card {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Yield, Risk & Privacy Breakdown").font(.nativeHeadline)
                    Text("Expected yield: \(active.yieldNote)").font(.nativeCaption).foregroundStyle(Color.mist)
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
        .task { await loadLiveMarkets() }
    }

    private func formatValue(_ v: Double, plus: Bool) -> String {
        let prefix = plus ? "+" : ""
        if unit == "USDC" { return String(format: "%@$%.2f", prefix, v) }
        return String(format: "%@%.4f %@", prefix, v, unit)
    }

    private func loadLiveMarkets() async {
        guard let url = URL(string: "https://app.zigs.app/earn/markets") else { return }
        var req = URLRequest(url: url)
        req.setValue("mobile", forHTTPHeaderField: "X-Zigs-Client")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = root["markets"] as? [[String: Any]] else { return }
        var byId: [String: [String: Any]] = [:]
        for item in list { if let id = item["id"] as? String { byId[id] = item } }
        await MainActor.run {
            vaults = vaults.map { base in
                guard let remote = byId[base.id] else { return base }
                var copy = base
                if let st = remote["status"] as? String { copy.status = st }
                if let lv = remote["live"] as? Bool { copy.live = lv }
                if let m = remote["metrics"] as? [String: Any] {
                    if let r = (m["supplyApyPct"] ?? m["borrowAprPct"] ?? m["defaultApyPct"]) as? Double {
                        copy.ratePct = r
                    }
                }
                return copy
            }
        }
    }
}
