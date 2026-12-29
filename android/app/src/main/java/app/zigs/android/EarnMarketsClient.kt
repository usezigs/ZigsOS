package app.zigs.android

import java.time.Instant
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.pow
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

internal data class EarnStrategyItem(
    val id: String,
    val label: String,
    val assetSymbol: String,
    val estApyPct: Double,
    val summary: String,
    val tvlLabel: String? = null,
    val exitLiquidityLabel: String? = null,
    val badge: String? = null,
    val rateFromFeed: Boolean = false,
)

internal data class EarnVaultMarket(
    val id: String,
    val title: String,
    val subtitle: String,
    val asset: OverviewAsset,
    val status: String,
    val live: Boolean,
    val headlineRatePct: Double?,
    val rateLabel: String,
    val privacyBadge: String,
    val riskScore: Int,
    val riskLabel: String,
    val riskNote: String,
    val yieldTitle: String,
    val yieldNote: String,
    val privacyNote: String,
    val flowTitle: String,
    val flowSteps: List<Pair<String, String>>,
    val strategies: List<EarnStrategyItem>,
    val presets: List<Double>,
    val quantizedBuckets: Boolean,
    val expiresAtMs: Long? = null,
)

internal data class EarnHorizon(val id: String, val label: String, val days: Int)

internal val earnHorizons = listOf(
    EarnHorizon("30d", "30D", 30),
    EarnHorizon("90d", "90D", 90),
    EarnHorizon("1y", "1Y", 365),
    EarnHorizon("3y", "3Y", 1095),
)

internal fun estimateEarnReturn(principal: Double, apyPct: Double?, days: Int): Double? {
    if (principal <= 0.0 || apyPct == null || !apyPct.isFinite() || apyPct <= -100.0) return null
    val rate = apyPct / 100.0
    return principal * ((1.0 + rate).pow(days / 365.0) - 1.0)
}

internal fun formatEarnRate(pct: Double?): String {
    if (pct == null || !pct.isFinite()) return "—"
    if (pct > 0.0 && pct < 0.01) return "<0.01%"
    if (pct < 0.0 && pct > -0.01) return ">−0.01%"
    return String.format(Locale.US, "%.2f%%", pct)
}

internal fun formatCompactDollar(usd: Double?): String {
    if (usd == null || !usd.isFinite()) return "—"
    return when {
        usd >= 1_000_000.0 -> String.format(Locale.US, "$%.2fM", usd / 1_000_000.0)
        usd >= 1_000.0 -> String.format(Locale.US, "$%.1fK", usd / 1_000.0)
        else -> String.format(Locale.US, "$%,.0f", usd)
    }
}

internal fun formatCompactSol(sol: Double?): String {
    if (sol == null || !sol.isFinite()) return "—"
    return when {
        sol >= 1_000_000.0 -> String.format(Locale.US, "%.2fM SOL", sol / 1_000_000.0)
        sol >= 1_000.0 -> String.format(Locale.US, "%.1fK SOL", sol / 1_000.0)
        else -> String.format(Locale.US, "%,.1f SOL", sol)
    }
}

internal fun defaultEarnMarkets(): List<EarnVaultMarket> = listOf(
    EarnVaultMarket(
        id = "zigs-zec-yield",
        title = "Shielded ZEC Yield",
        subtitle = "Native Zcash Vault",
        asset = OverviewAsset.Zec,
        status = "degraded",
        live = false,
        headlineRatePct = 1.85,
        rateLabel = "Variable yield · APY",
        privacyBadge = "Wallet separation",
        riskScore = 2,
        riskLabel = "Low–Moderate Risk",
        riskNote = "Smart-contract and utilization risk. High borrowing demand can delay withdrawals.",
        yieldTitle = "Variable Native ZEC Yield",
        yieldNote = "Borrowing demand determines the rate. Withdrawals depend on pool liquidity.",
        privacyNote = "Funds leave your shielded balance through your device approval rule into an isolated vault.",
        flowTitle = "Confidential yield flow",
        flowSteps = listOf(
            "Shielded Wallet" to "Approved locally by your devices",
            "Private Routing" to "Uses a separate deposit address",
            "Isolated Vault" to "Withdrawals depend on pool liquidity",
        ),
        strategies = emptyList(),
        presets = listOf(5.0, 25.0, 100.0),
        quantizedBuckets = false,
    ),
    EarnVaultMarket(
        id = "zigs-zec-credit",
        title = "Private Dollar Credit",
        subtitle = "ZEC Collateral · Isolated Line",
        asset = OverviewAsset.Zec,
        status = "degraded",
        live = false,
        headlineRatePct = 8.50,
        rateLabel = "Borrowing APR",
        privacyBadge = "Isolated Position",
        riskScore = 3,
        riskLabel = "Moderate Risk (Liquidation)",
        riskNote = "If ZEC drops near your liquidation price, collateral may be liquidated to cover debt.",
        yieldTitle = "Unlock Private Dollars Without Selling ZEC",
        yieldNote = "Keep ZEC upside while routing private USD directly to your Private Solana balance or Zigs Cards.",
        privacyNote = "Separate positions reduce direct links. Timing and amounts may still be observable.",
        flowTitle = "Confidential credit flow",
        flowSteps = listOf(
            "Shielded ZEC Collateral" to "Approved locally by your devices",
            "Isolated Credit Vault" to "Collateral is tracked separately",
            "Private USD Settlement" to "Hold privately or fund Zigs Cards",
        ),
        strategies = emptyList(),
        presets = listOf(10.0, 25.0, 100.0),
        quantizedBuckets = false,
    ),
    EarnVaultMarket(
        id = "zigs-zec-composable",
        title = "Composable Yield Vault",
        subtitle = "Automated Multi-Strategy · Isolated",
        asset = OverviewAsset.Zec,
        status = "degraded",
        live = false,
        headlineRatePct = 6.80,
        rateLabel = "Estimated APY",
        privacyBadge = "Disposable Sub-Account",
        riskScore = 4,
        riskLabel = "Elevated Risk",
        riskNote = "Cross-chain bridge, smart-contract, and liquidity-pool impermanent loss risk.",
        yieldTitle = "Multi-Strategy Yield",
        yieldNote = "Captures deeper cross-chain lending and liquidity-pool returns via isolated sub-accounts.",
        privacyNote = "Separate accounts reduce direct links. Amounts and timing can still identify a transfer.",
        flowTitle = "Isolated composable flow",
        flowSteps = listOf(
            "Shielded ZEC Input" to "Approved locally by your devices",
            "Disposable Sub-Account" to "Single-use isolated strategy account",
            "Automated Yield Exit" to "Returns privately to a fresh address",
        ),
        strategies = listOf(
            EarnStrategyItem("conservative-lend", "Conservative Lending", "ZEC", 4.20, "Overcollateralized ZEC lending pool."),
            EarnStrategyItem("balanced-lp", "Balanced Liquidity", "ZEC", 6.80, "Automated multi-pool ZEC liquidity."),
            EarnStrategyItem("active-vault", "Active Yield Strategy", "ZEC", 9.80, "Dynamic liquidity + fee compounding."),
        ),
        presets = listOf(5.0, 25.0, 100.0),
        quantizedBuckets = false,
    ),
    EarnVaultMarket(
        id = "zigs-sol-yield",
        title = "Shielded SOL Yield",
        subtitle = "Staking with automatic rewards",
        asset = OverviewAsset.Sol,
        status = "degraded",
        live = false,
        headlineRatePct = 6.52,
        rateLabel = "Staking APY",
        privacyBadge = "Ring-Shielded Accrual",
        riskScore = 2,
        riskLabel = "Low–Moderate Risk",
        riskNote = "Validator penalties or a faulty contract can cost you SOL. Selling early can return less than your stake.",
        yieldTitle = "Native SOL Staking",
        yieldNote = "Staking rewards are reinvested automatically. Network and exit costs reduce what you keep.",
        privacyNote = "Common SOL amounts help deposits look alike. Timing can still reveal connections.",
        flowTitle = "Ring-to-Ring private staking flow",
        flowSteps = listOf(
            "Private Ring Exit" to "A separate address receives a standard amount of SOL",
            "Stake SOL" to "The pool reinvests rewards automatically",
            "Staking balance" to "The value of your share can rise or fall",
        ),
        strategies = listOf(
            EarnStrategyItem("sol-basket", "Multi-Validator Basket", "SOL", 6.52, "Diversified validator basket compounding silently."),
            EarnStrategyItem("sol-core", "Core Liquid Stake", "SOL", 6.10, "Validator earnings include fees from ordering transactions."),
            EarnStrategyItem("sol-zerofee", "0% validator commission", "SOL", 5.88, "Network and exit fees still apply."),
        ),
        presets = listOf(1.0, 5.0, 10.0, 25.0),
        quantizedBuckets = true,
    ),
    EarnVaultMarket(
        id = "zigs-sol-usd",
        title = "Private Dollar Yield",
        subtitle = "Solana USDC Vaults",
        asset = OverviewAsset.Usdc,
        status = "degraded",
        live = false,
        headlineRatePct = 4.34,
        rateLabel = "Dollar yield · APY",
        privacyBadge = "Ring-Shielded Shares",
        riskScore = 2,
        riskLabel = "Low–Moderate Risk",
        riskNote = "USDC vault shares can lose value. Withdrawals may wait for borrowers to repay and for settlement.",
        yieldTitle = "Private Dollar Yield",
        yieldNote = "Borrowers pay interest into a USDC vault. The value of each share varies.",
        privacyNote = "Standard deposit sizes can reduce links between transfers. Timing is still observable.",
        flowTitle = "Ring-shielded dollar vault flow",
        flowSteps = listOf(
            "Standard amount" to "USDC leaves through a separate address",
            "Vault Share Mint" to "You receive shares with a variable USDC value",
            "Ring-Shielded Shares" to "Withdrawal timing depends on available cash",
        ),
        strategies = listOf(
            EarnStrategyItem("usd-prime", "Core Prime Dollar", "USDC", 4.34, "Overcollateralized prime USDC lending vault."),
            EarnStrategyItem("usd-balanced", "Balanced Dollar Vault", "USDC", 4.85, "Multi-reserve curated USDC lending pool."),
            EarnStrategyItem("usd-rwa", "Treasury & Credit Dollar", "USDC", 5.40, "Diversified credit and treasury-backed USDC vault."),
        ),
        presets = listOf(100.0, 500.0, 1000.0, 5000.0),
        quantizedBuckets = true,
    ),
    EarnVaultMarket(
        id = "zigs-sol-confidential",
        title = "Confidential Vaults",
        subtitle = "Preview · transfers unavailable",
        asset = OverviewAsset.Sol,
        status = "preview",
        live = false,
        headlineRatePct = 6.52,
        rateLabel = "Benchmark APY",
        privacyBadge = "Privacy preview",
        riskScore = 3,
        riskLabel = "Audit-Gated Preview",
        riskNote = "Emerging ZK and MPC vault contracts carry novel cryptography risk; locked pending formal audits.",
        yieldTitle = "Encrypted Benchmark",
        yieldNote = "Targets native staking and dollar yield directly inside encrypted on-chain state.",
        privacyNote = "The design aims to hide balances. Timing and amounts could still reveal connections.",
        flowTitle = "Proposed vault design",
        flowSteps = listOf(
            "Local ZK Proof" to "Devices prove balance without revealing amount",
            "Encrypted Vault State" to "The design aims to conceal changes in value",
            "Silent Private Exit" to "Principal and yield return inside your Private Ring",
        ),
        strategies = listOf(
            EarnStrategyItem("conf-ring-escrow", "Private Ring Escrow Stake", "SOL", 6.52, "Programmable Ring escrow stakes SOL inside encrypted state.", badge = "Audit Gate"),
            EarnStrategyItem("conf-mpc-dollar", "Encrypted MPC Dollar Vault", "USDC", 4.34, "Multi-party encrypted vault accounting with hidden size.", badge = "Mainnet Preview"),
            EarnStrategyItem("conf-stream-vault", "Confidential Streaming Vault", "USDC", 4.79, "Native confidential-transfer vault shares.", badge = "Protocol Audit"),
        ),
        presets = listOf(1.0, 5.0, 10.0, 25.0),
        quantizedBuckets = true,
    ),
)

internal class EarnMarketsClient(
    client: OkHttpClient = OkHttpClient(),
    private val endpoint: String = "https://app.zigs.app/earn/markets",
) {
    private val http = client.newBuilder()
        .callTimeout(8, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    fun fetchMarkets(): List<EarnVaultMarket> {
        val defaults = defaultEarnMarkets()
        return try {
            val req = Request.Builder().url(endpoint).header("X-Zigs-Client", "mobile").get().build()
            http.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return defaults
                val body = res.body?.string() ?: return defaults
                parseMarkets(body, defaults)
            }
        } catch (_: Exception) {
            defaults
        }
    }

    internal fun parseMarkets(
        jsonText: String,
        defaults: List<EarnVaultMarket>,
        nowMs: Long = System.currentTimeMillis(),
    ): List<EarnVaultMarket> {
        val root = JSONObject(jsonText)
        val updated = runCatching { Instant.parse(root.optString("updatedAt")).toEpochMilli() }
            .getOrNull() ?: return defaults
        if (updated > nowMs || updated <= nowMs - 120_000) return defaults
        val arr = root.optJSONArray("markets") ?: return defaults
        val byId = HashMap<String, JSONObject>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val id = obj.optString("id", "")
            if (id.isNotEmpty()) byId[id] = obj
        }
        return defaults.map { base ->
            val remote = byId[base.id] ?: return@map base
            val metrics = remote.optJSONObject("metrics")
            val rate = when (base.id) {
                "zigs-zec-yield" -> optFinite(metrics, "supplyApyPct")
                "zigs-zec-credit" -> optFinite(metrics, "borrowAprPct")?.takeIf { it >= 0 }
                else -> optFinite(metrics, "defaultApyPct")
            }?.takeIf { it > -100 }
            val fromFeed = remote.opt("live") == true && base.status != "preview"
            val strategies = parseStrategies(metrics?.optJSONArray("strategies"), base, fromFeed)
            val sourced = if (base.strategies.isEmpty()) fromFeed
                else strategies.firstOrNull()?.let { it.rateFromFeed && it.estApyPct == rate } == true
            base.copy(
                expiresAtMs = updated + 120_000,
                live = rate != null && sourced,
                headlineRatePct = rate ?: base.headlineRatePct,
                strategies = strategies,
            )
        }
    }

    private fun parseStrategies(
        arr: JSONArray?,
        base: EarnVaultMarket,
        fromFeed: Boolean,
    ): List<EarnStrategyItem> {
        if (arr == null || arr.length() == 0) return base.strategies
        val out = ArrayList<EarnStrategyItem>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val tvlSol = optFinite(o, "tvlSol")?.takeIf { it >= 0 }
            val tvlUsd = optFinite(o, "tvlUsd")?.takeIf { it >= 0 }
            val availUsd = optFinite(o, "availableUsd")?.takeIf { it >= 0 }
            val tvlLabel = when {
                tvlSol != null -> formatCompactSol(tvlSol)
                tvlUsd != null -> formatCompactDollar(tvlUsd)
                else -> null
            }
            val apy = optFinite(o, "estApyPct") ?: continue
            val strategy = base.strategies.find { it.id == o.optString("id") } ?: continue
            if (apy <= -100 || out.any { it.id == strategy.id }) continue
            out += strategy.copy(
                estApyPct = apy,
                rateFromFeed = fromFeed && o.opt("rateFromFeed") == true,
                tvlLabel = tvlLabel,
                exitLiquidityLabel = availUsd?.let(::formatCompactDollar),
            )
        }
        return if (out.isEmpty()) base.strategies else out
    }

    private fun optFinite(obj: JSONObject?, key: String): Double? {
        if (obj == null || !obj.has(key) || obj.isNull(key)) return null
        val v = (obj.opt(key) as? Number)?.toDouble() ?: return null
        return if (v.isFinite()) v else null
    }
}
