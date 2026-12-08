package app.zigs.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import java.math.BigDecimal
import java.math.MathContext

internal enum class OverviewAsset(val symbol: String, val drawable: Int) {
    Zec("ZEC", R.drawable.zigs_zec), Sol("SOL", R.drawable.zigs_sol), Usdc("USDC", R.drawable.zigs_usdc),
}

internal data class OverviewAssetBalance(
    val asset: OverviewAsset,
    val network: String,
    val privateAmount: BigDecimal?,
    val publicAmount: BigDecimal?,
    val publicMinimum: Boolean = false,
    val privateSaved: Boolean = false,
) {
    val total: BigDecimal? get() = privateAmount?.let { private -> publicAmount?.let(private::add) }
    val totalText: String? get() = amountText(total, publicMinimum)
    val privateText: String? get() = amountText(privateAmount)
    val publicText: String? get() = amountText(publicAmount, publicMinimum)

    private fun amountText(amount: BigDecimal?, minimum: Boolean = false): String? = amount?.let {
        val prefix = if (minimum) "At least " else ""
        "$prefix${it.stripTrailingZeros().toPlainString()} ${asset.symbol}"
    }
}

internal fun overviewAssets(page: WalletPage): List<OverviewAssetBalance> {
    val zec = page.balance?.whole("spendable")?.let { spendable ->
        BigDecimal.valueOf(spendable, 8).add(BigDecimal.valueOf(page.balance.whole("pending") ?: 0L, 8))
    }
    val publicZec = (page.publicZecFunds as? PublicZecFunds.Ready)?.takeUnless {
        page.rules.network == WalletNetwork.Mainnet && it.at != null &&
            !portfolioFresh(it.at, nowMillis(), portfolioBalanceFreshMs)
    }?.balance
    val publicSolana = page.publicSolanaBalance
    val privateSolana = page.privateSolanaFunds?.balance
    val noPrivateSolana = page.solanaMode == SolanaSetupMode.Public
    val privateSol = if (noPrivateSolana) BigDecimal.ZERO else privateSolana?.sol?.toBigDecimalOrNull()
    val privateUsdc = if (noPrivateSolana) BigDecimal.ZERO else privateSolana?.usdc?.toBigDecimalOrNull()
    val privateSaved = privateSolana != null && page.privateSolanaFunds !is PrivateSolanaFunds.Ready
    val publicUsdc = publicSolana?.let {
        when {
            it.usdcError != null -> null
            it.usdc == null -> BigDecimal.ZERO
            else -> it.usdc.toBigDecimalOrNull()
        }
    }
    val solanaNetwork = SolanaSetupMode.privateMode(page.rules.network).networkLabel
    return listOf(
        OverviewAssetBalance(OverviewAsset.Zec, page.rules.network.label, zec,
            publicZec?.let { BigDecimal.valueOf(it.total, 8) }, publicMinimum = publicZec?.more == true,
            privateSaved = zec != null && !page.zcashHistoryCurrent),
        OverviewAssetBalance(OverviewAsset.Sol, solanaNetwork, privateSol, publicSolana?.sol?.toBigDecimalOrNull(),
            privateSaved = privateSaved),
        OverviewAssetBalance(OverviewAsset.Usdc, solanaNetwork, privateUsdc, publicUsdc, privateSaved = privateSaved),
    )
}

@Composable
internal fun OverviewAssetRows(
    page: WalletPage,
    assets: List<OverviewAssetBalance>,
    moveSolana: ((BalanceMoveDirection, String) -> Unit)?,
    makeZecPrivate: (() -> Unit)?,
    makeZecPublic: ((String, String) -> Unit)?,
) {
    var direction by remember(page.walletGroup) { mutableStateOf<BalanceMoveDirection?>(null) }
    var zecAddress by remember(page.walletGroup) { mutableStateOf<String?>(null) }
    var reviewing by remember(page.walletGroup) { mutableStateOf(false) }
    var privacyAsset by remember(page.walletGroup, page.rules.network) { mutableStateOf<OverviewAsset?>(null) }
    val privacyAssets = assets.map { it.asset }.filter { overviewPrivacyAvailable(page, it) }
    WalletPanel(Modifier.fillMaxWidth()) {
        Column {
            assets.forEachIndexed { index, balance ->
                if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                val publicFunded = (balance.publicAmount?.signum() ?: 0) > 0
                val privateFunded = (balance.privateAmount?.signum() ?: 0) > 0
                val showPrivacy = balance.asset in privacyAssets
                OverviewAssetCard(balance, if (showPrivacy) ({ privacyAsset = balance.asset }) else null) {
                    when (balance.asset) {
                        OverviewAsset.Zec -> page.publicZec?.identity?.let { identity ->
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (makeZecPrivate != null) {
                                    OverviewMoveAction("private", "ZEC", !page.busy && publicFunded && page.zcashHistoryCurrent &&
                                        page.zecMove?.canReplace != false && page.zecMoveError == null,
                                        Modifier.weight(1f), action = makeZecPrivate)
                                }
                                if (makeZecPublic != null) {
                                    val spendable = page.balance?.whole("spendable") ?: 0L
                                    OverviewMoveAction("public", "ZEC", !page.busy && spendable > 0 && page.zcashHistoryCurrent,
                                        Modifier.weight(1f)) {
                                        reviewing = false
                                        zecAddress = identity.address
                                    }
                                }
                            }
                        }
                        OverviewAsset.Sol -> if (moveSolana != null && page.publicSolana?.identity != null &&
                            page.privateSolana?.privateIdentity != null) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OverviewMoveAction("private", "SOL", !page.busy && publicFunded, Modifier.weight(1f)) {
                                    reviewing = false
                                    direction = BalanceMoveDirection.ToPrivate
                                }
                                val checkingMove = page.privateSolanaRequest == PrivateSolanaRequestStatus.Checking
                                OverviewMoveAction("public", "SOL", !page.busy && privateFunded && !balance.privateSaved &&
                                    page.privateSolanaProving?.enabled == true && !checkingMove, Modifier.weight(1f)) {
                                    reviewing = false
                                    direction = BalanceMoveDirection.ToPublic
                                }
                            }
                        }
                        OverviewAsset.Usdc -> Unit
                    }
                }
            }
        }
    }
    privacyAsset?.takeIf { it in privacyAssets }
        ?.let { BalancePrivacySheet(it, dismiss = { privacyAsset = null }) }
    LaunchedEffect(privacyAsset, privacyAssets) {
        val selected = privacyAsset ?: return@LaunchedEffect
        if (selected !in privacyAssets) privacyAsset = null
    }
    val selected = direction
    if (selected != null && moveSolana != null) {
        BalanceMoveDialog(selected, page.walletName, page.publicSolanaBalance?.sol,
            page.privateSolanaFunds?.balance?.sol, page.busy, { direction = null }, page.error.takeIf { reviewing }) { amount ->
            reviewing = true
            moveSolana(selected, amount)
        }
    }
    val receivingAddress = zecAddress
    if (receivingAddress != null && makeZecPublic != null) {
        val zec = assets.first()
        BalanceMoveDialog(BalanceMoveDirection.ToPublic, page.walletName,
            zec.publicText?.removeSuffix(" ZEC"), zec.privateText?.removeSuffix(" ZEC"), page.busy,
            { zecAddress = null }, page.error.takeIf { reviewing }, unit = "ZEC", receivingAddress = receivingAddress) { amount ->
            reviewing = true
            makeZecPublic(amount, receivingAddress)
        }
    }
}

@Composable
private fun OverviewAssetCard(balance: OverviewAssetBalance, privacy: (() -> Unit)?, actions: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = CircleShape) {
                Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) {
                    Glyph(balance.asset.drawable, tint = Color.Unspecified)
                }
            }
            Column(Modifier.weight(1f)) {
                Text(balance.asset.symbol, style = MaterialTheme.typography.titleMedium)
                QuietText(balance.network)
            }
            Text(balance.totalText ?: "—", Modifier.weight(1.05f), fontFamily = FontFamily.Monospace,
                style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.End)
        }
        if (privacy != null) BalancePrivacyEntry(balance.asset, privacy)
        OverviewBalanceSplit(balance, compact = true)
        if (balance.privateSaved) QuietText("Saved private balance")
        actions()
    }
}

@Composable
internal fun OverviewBalanceSplit(balance: OverviewAssetBalance, compact: Boolean = false) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f)) {
                if (!compact) QuietText("Private")
                BalanceSideAmount(balance.privateText, balance.asset.symbol, "Private", compact)
            }
            Column(Modifier.weight(1f)) {
                if (!compact) QuietText("Public")
                BalanceSideAmount(balance.publicText, balance.asset.symbol, "Public", compact)
            }
        }
        val scheme = MaterialTheme.colorScheme
        val total = balance.total
        if (total != null && total.signum() > 0 && !balance.publicMinimum) {
            Row(Modifier.fillMaxWidth().height(4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                val private = checkNotNull(balance.privateAmount).divide(total, MathContext.DECIMAL32).toFloat()
                val public = checkNotNull(balance.publicAmount).divide(total, MathContext.DECIMAL32).toFloat()
                if (private > 0) Box(Modifier.weight(private).height(4.dp).clip(CircleShape).background(scheme.primary))
                if (public > 0) Box(Modifier.weight(public).height(4.dp).border(1.dp, scheme.outline, CircleShape))
            }
        } else Box(Modifier.fillMaxWidth().height(4.dp).clip(CircleShape).background(scheme.outlineVariant))
    }
}

@Composable
private fun BalanceSideAmount(value: String?, symbol: String, side: String, inlineLabel: Boolean) {
    val display = value?.removeSuffix(" $symbol") ?: "—"
    val description = value?.let { "$side $it" } ?: "$side $symbol balance unavailable"
    Text(if (inlineLabel) "$side $display" else display,
        modifier = Modifier.semantics { contentDescription = description },
        style = if (inlineLabel) MaterialTheme.typography.bodySmall else MaterialTheme.typography.labelLarge,
        color = if (inlineLabel) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)
}

@Composable
private fun OverviewMoveAction(direction: String, asset: String, enabled: Boolean, modifier: Modifier = Modifier,
    action: () -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    OutlinedButton(onClick = action, enabled = enabled, contentPadding = PaddingValues(horizontal = 8.dp),
        shape = CircleShape, border = BorderStroke(1.dp, if (enabled) scheme.outline else scheme.outlineVariant),
        modifier = modifier.heightIn(min = 48.dp).semantics { contentDescription = "Make $asset $direction" }) {
        Text("Make $direction", style = MaterialTheme.typography.labelMedium)
    }
}
