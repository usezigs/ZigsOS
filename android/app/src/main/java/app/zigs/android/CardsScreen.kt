package app.zigs.android

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.input.KeyboardType

@Composable
internal fun CardsScreen(
    page: WalletPage, wallet: WalletViewModel, protect: () -> Unit,
    fundPublic: (CardsFunding) -> Unit, swap: () -> Unit,
) {
    val cards = page.cards
    val closed = cards.availability != CardsAvailability.Enabled
    ScreenTitle("Cards", if (closed) "Consumer cards" else "Zigs U.S. Prepaid · Solana Mainnet USDC")
    if (closed) {
        CardsAvailabilityPanel(cards.availability, page.busy, wallet::openCards)
    } else if (page.protection != DeviceProtection.Unlocked) {
        SettingsPanel("Protect your card wallet") {
            QuietText("Use your screen lock or biometrics to protect the key that controls your card account.")
            WalletAction("Protect this device", enabled = !page.busy, action = protect)
        }
    } else {
        val account = cards.account
        when {
            account == null -> CardsSignIn(page.busy, wallet::signInCards, wallet::restoreCardsBackup)
            !cards.backupVerified -> CardsBackupForm(page.busy, wallet::saveCardsBackup)
            account.payer == null -> SettingsPanel("Link a Solana card account") {
                QuietText("Link your dedicated Solana USDC card account before requesting a card.")
                WalletAction("Link Solana card account", enabled = !page.busy, action = wallet::linkCardsAccount)
            }
            else -> {
                if (!account.issuerConnected) SettingsPanel("Activate card account") {
                    QuietText("Activate your linked Solana card account to request quotes and issue cards.")
                    WalletAction("Activate card account", enabled = !page.busy, action = wallet::connectCardsIssuer)
                }
                if (account.issuerConnected || account.order != null || cards.pending != null) {
                    CardsOrderScreen(page, CardsActions(wallet::quoteCard, wallet::reviewCardOrder,
                        wallet::approveCardPayment, wallet::closeCardReview, wallet::checkCardOrder, wallet::cancelCardOrder,
                        wallet::startAnotherCard, wallet::refreshCardsInventory, wallet::loadOlderCards,
                        wallet::checkCardBalance, fundPublic, swap))
                }
            }
        }
    }
    cards.error?.let { ErrorMessage(it) }
}

@Composable
internal fun CardsAvailabilityPanel(availability: CardsAvailability, busy: Boolean, retry: () -> Unit) {
    when (availability) {
        CardsAvailability.Disabled -> SettingsPanel("Cards are not available yet") {
            QuietText("Card accounts, funding, and prepaid cards are in development for this wallet.")
        }
        CardsAvailability.Unavailable -> SettingsPanel("Cards availability could not be checked") {
            WalletAction("Try again", primary = false, enabled = !busy, action = retry)
        }
        CardsAvailability.Reading -> StatusText("Checking Cards availability…")
        CardsAvailability.Enabled -> Unit
    }
}

@Composable
private fun CardsSignIn(busy: Boolean, signIn: () -> Unit, restore: (Uri, String) -> Unit) {
    SettingsPanel("Sign in to Cards") {
        QuietText("Sign in with this device or restore a backed-up card wallet.")
        WalletAction("Sign in to Cards", enabled = !busy, action = signIn)
        SettingsDisclosure("Restore card wallet") {
            var file by remember { mutableStateOf<Uri?>(null) }
            var passphrase by remember { mutableStateOf("") }
            val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { selected ->
                if (selected != null) file = selected
            }
            WalletAction(if (file == null) "Choose encrypted backup" else "Change backup file",
                primary = false, enabled = !busy) { picker.launch(arrayOf("application/json", "application/octet-stream")) }
            WalletField(passphrase, { passphrase = it }, "Backup passphrase", busy, KeyboardType.Password, secret = true)
            WalletAction("Restore and sign in", enabled = !busy && file != null && passphrase.isNotEmpty()) {
                restore(checkNotNull(file), passphrase)
                passphrase = ""
            }
        }
    }
}

@Composable
private fun CardsBackupForm(busy: Boolean, save: (Uri, String, String) -> Unit) {
    var passphrase by remember { mutableStateOf("") }
    var confirmation by remember { mutableStateOf("") }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) {
            save(uri, passphrase, confirmation)
            passphrase = ""
            confirmation = ""
        }
    }
    SettingsPanel("Back up your card wallet") {
        QuietText("Save an encrypted backup so you can recover your card wallet if this device is lost.")
        WalletField(passphrase, { passphrase = it }, "Backup passphrase", busy, KeyboardType.Password, secret = true)
        WalletField(confirmation, { confirmation = it }, "Repeat passphrase", busy, KeyboardType.Password, secret = true)
        QuietText("Use at least 16 characters with 8 different characters.")
        WalletAction("Save encrypted backup", enabled = !busy && passphrase == confirmation &&
            CardsIdentity.validPassphrase(passphrase)) { picker.launch("zigs-card-wallet.json") }
    }
}
