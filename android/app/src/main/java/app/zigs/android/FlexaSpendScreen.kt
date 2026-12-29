package app.zigs.android

import android.content.Context
import android.content.ContextWrapper
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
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
import androidx.compose.ui.semantics.Role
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
    var statusMessage by rememberSaveable(page.walletGroup) { mutableStateOf<String?>(null) }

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
        QuietText("Use the merchant’s payment details in Send. Check the asset, network and exact amount before approval.")
        if (configured) QuietText("For an in-store code, open Flexa Pay on this device.")
        else QuietText("In-store codes require Zigs with Flexa enabled on Android or Seeker.")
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
            "ZEC payments show the amount and Flexa’s transparent address on chain. Public SOL and USDC also show the sending address.",
        )
    }
    if (configured) SettingsPanel("In-store checkout") {
        QuietText("Opening Flexa Pay shares your wallet name, hashed wallet ID and spendable balances with Flexa.")
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(
                value = privacyAccepted,
                role = Role.Checkbox,
                onValueChange = {
                    ZigsHapticGrammar.tick(view)
                    privacyAccepted = it
                },
            ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Checkbox(checked = privacyAccepted, onCheckedChange = null)
            Text(
                "I understand Flexa receives my checkout session and IP when opened.",
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.weight(1f),
            )
        }
        WalletAction("Open Flexa Pay", enabled = !page.busy && privacyAccepted) {
            ZigsHapticGrammar.select(view)
            val activity = context.findComponentActivity()
            statusMessage = when {
                activity == null -> "Reopen Spend in the main Zigs window to start checkout."
                FlexaSpendBridge.openCheckout(activity, walletId, walletName, balances, onTransactionRequest) -> null
                else -> "Flexa Pay is unavailable. Ask the merchant for online payment details."
            }
        }
        statusMessage?.let { StatusText(it) }
    }
    SettingsPanel("Online checkout") {
        QuietText("Have the merchant’s payment address ready. Opening Send starts a separate review.")
        WalletAction(
            "Open Send for Flexa",
            primary = !configured,
            enabled = !page.busy,
            action = {
                ZigsHapticGrammar.select(view)
                onPayViaSend()
            },
        )
    }
}
