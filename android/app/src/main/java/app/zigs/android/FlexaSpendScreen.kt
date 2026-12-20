package app.zigs.android

import android.content.Context
import android.content.ContextWrapper
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp

private tailrec fun Context.findComponentActivity(): ComponentActivity? = when (this) {
    is ComponentActivity -> this
    is ContextWrapper -> baseContext.findComponentActivity()
    else -> null
}

private fun parseBalance(raw: String?): Double =
    raw?.replace(",", "")?.trim()?.toDoubleOrNull()?.coerceAtLeast(0.0) ?: 0.0

@Composable
internal fun FlexaSpendScreen(
    page: WalletPage,
    onTransactionRequest: (FlexaCheckoutRequest) -> Unit,
    onPayViaSend: () -> Unit,
) {
    val context = LocalContext.current
    val view = LocalView.current
    var privacyAccepted by rememberSaveable(page.walletGroup) { mutableStateOf(false) }
    var statusMessage by rememberSaveable { mutableStateOf<String?>(null) }

    val configured = FlexaSpendBridge.isConfigured
    val isSharedVault = page.rules.approvals > 1
    val walletId = page.walletGroup.orEmpty().ifBlank { "zigs-vault" }
    val walletName = page.walletName.ifBlank { "Zigs Vault" }

    val zecSpendable = (page.balance?.whole("spendable") ?: 0L).toDouble() / 100_000_000.0
    val balances = mapOf(
        FlexaAsset.Zec to zecSpendable.coerceAtLeast(0.0),
        FlexaAsset.Sol to parseBalance(page.publicSolanaBalance?.sol),
        FlexaAsset.Usdc to parseBalance(page.publicSolanaBalance?.usdc),
    )

    ScreenTitle("Flexa", "Checkout with ZEC, SOL or USDC")

    SettingsPanel("Pay with Flexa") {
        QuietText(
            "Pay in store with a live flexcode or online via QR without card numbers, " +
                "pre-funded balances, or sharing private keys. Your device signs and broadcasts directly.",
        )
        Row(
            Modifier.fillMaxWidth().padding(top = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            FlexaAsset.entries.forEach { asset ->
                Text(
                    asset.symbol,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
        if (isSharedVault) {
            StatusText(
                "This is a ${page.rules.approvals}-of-${page.rules.devices} vault. " +
                    "Checkout can expire while you wait. Have the required devices ready before you start.",
            )
        }
    }

    SettingsPanel("What others can see") {
        QuietText(
            "ZEC payments show the amount and Flexa’s transparent address on chain. Public SOL and USDC also show the sending address. " +
                "The Flexa app integration receives your wallet name, a hashed wallet ID and spendable balances.",
        )
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Checkbox(
                checked = privacyAccepted,
                onCheckedChange = {
                    ZigsHapticGrammar.tick(view)
                    privacyAccepted = it
                },
            )
            Text(
                "I understand Flexa receives my checkout session and IP when opened.",
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.weight(1f),
            )
        }
    }

    SettingsPanel(if (configured) "In-store checkout" else "Online checkout") {
        if (configured) {
            WalletAction(
                "Open Flexa Pay",
                enabled = !page.busy && privacyAccepted,
                action = {
                    ZigsHapticGrammar.select(view)
                    val activity = context.findComponentActivity()
                    if (activity == null) {
                        statusMessage = "Unable to open Flexa from this window."
                    } else {
                        val opened = FlexaSpendBridge.openCheckout(
                            activity = activity,
                            walletId = walletId,
                            walletName = walletName,
                            balances = balances,
                            onTransactionRequest = onTransactionRequest,
                        )
                        statusMessage = if (opened) null else "Flexa publishable key is not configured."
                    }
                },
            )
        } else {
            QuietText(
                "In-store codes are unavailable in this build. Use Send to review an online payment.",
            )
        }
        WalletAction(
            "Pay a Flexa QR / link via Send",
            primary = !configured,
            enabled = !page.busy,
            action = {
                ZigsHapticGrammar.select(view)
                onPayViaSend()
            },
        )
        statusMessage?.let { StatusText(it) }
    }
}
