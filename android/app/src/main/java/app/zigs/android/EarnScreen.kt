package app.zigs.android

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

internal class EarnPreferences(context: Context) {
    private val preferences = context.getSharedPreferences("zigs-earn", Context.MODE_PRIVATE)

    fun selected(): Set<OverviewAsset> = OverviewAsset.entries.filterTo(mutableSetOf()) { asset ->
        preferences.getBoolean(asset.name, false)
    }

    fun set(asset: OverviewAsset, selected: Boolean) {
        preferences.edit().putBoolean(asset.name, selected).apply()
    }
}

private data class EarnTrack(val asset: OverviewAsset, val chain: String, val description: String)

private val tracks = listOf(
    EarnTrack(OverviewAsset.Zec, "Zcash · Ironwood", "Planned yield opportunities for shielded ZEC."),
    EarnTrack(OverviewAsset.Sol, "Solana · Helius Privacy Rings", "Planned private staking and yield opportunities."),
    EarnTrack(OverviewAsset.Usdc, "Solana · Confidential Dollar", "Planned dollar-denominated yield opportunities."),
)

@Composable
internal fun EarnScreen(page: WalletPage, portfolio: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val preferences = remember(context) { EarnPreferences(context) }
    var selected by remember(preferences) { mutableStateOf(preferences.selected()) }
    val holdings = portfolioHoldings(page).associateBy { it.asset }
    WalletPanel(Modifier.fillMaxWidth()) {
        BoxWithConstraints(Modifier.fillMaxWidth().padding(16.dp)) {
            if (maxWidth >= 640.dp) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) { EarnIntro() }
                WalletAction("View Portfolio", Modifier.wrapContentWidth(), primary = false,
                    icon = R.drawable.zigs_portfolio, action = portfolio)
            } else Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                EarnIntro()
                WalletAction("View Portfolio", primary = false, icon = R.drawable.zigs_portfolio, action = portfolio)
            }
        }
    }
    Text("Upcoming private yield tracks", style = MaterialTheme.typography.titleLarge)
    QuietText("Your interests are saved on this device.")
    val renderTrack: @Composable (EarnTrack, Modifier) -> Unit = { track, modifier ->
        val holding = holdings[track.asset]?.takeIf {
            track.asset == OverviewAsset.Zec || page.solanaMode?.isPrivate == true
        }
        val saved = track.asset in selected
        EarnTrackCard(track, holding, saved, modifier) {
            preferences.set(track.asset, !saved)
            selected = preferences.selected()
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        if (maxWidth >= 720.dp) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            tracks.forEach { track -> renderTrack(track, Modifier.weight(1f)) }
        } else Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            tracks.forEach { track -> renderTrack(track, Modifier.fillMaxWidth()) }
        }
    }
    WalletPanel(Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("How Zigs Earn protects your assets", style = MaterialTheme.typography.titleMedium)
            WalletFact("Multi-device approval", "Deposits and withdrawals follow your wallet’s approval rule.")
            WalletFact("Keys stay on your devices", "Your devices keep custody of your wallet keys.")
            WalletFact("Privacy review", "Zigs checks prospective opportunities for on-chain identity links.")
        }
    }
}

@Composable
private fun EarnIntro() {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        QuietText("Coming soon")
        ScreenTitle("Earn on your private assets", "Upcoming opportunities for private ZEC, SOL, and USDC.")
    }
}

@Composable
private fun EarnTrackCard(track: EarnTrack, holding: PortfolioHolding?, saved: Boolean, modifier: Modifier, toggle: () -> Unit) {
    WalletPanel(modifier) {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                PortfolioCoin(track.asset)
                Column {
                    Text("Private ${track.asset.symbol}", style = MaterialTheme.typography.titleMedium)
                    QuietText(track.chain)
                }
            }
            QuietText(track.description)
            val amount = holding?.amount
            val value = amount?.let { "${it.stripTrailingZeros().toPlainString()} ${track.asset.symbol}" } ?: "—"
            val balanceLabel = if (amount != null && !portfolioFresh(holding.at, nowMillis(), portfolioBalanceFreshMs))
                "Saved private balance" else "Private balance"
            WalletFact(balanceLabel, value)
            val label = if (saved) "Remove saved interest" else "Save interest"
            WalletAction(label, primary = false, modifier = Modifier.fillMaxWidth().semantics {
                selected = saved
                contentDescription = "$label in ${track.asset.symbol}"
            }, action = toggle)
        }
    }
}
