package app.zigs.android

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.launch

private val giftCardCountries = listOf("US", "ES", "GB", "DE", "FR", "CA", "NL")

private fun regionName(code: String) =
    java.util.Locale.Builder().setRegion(code).build().getDisplayCountry(java.util.Locale.ENGLISH)

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun GiftCardsScreen(
    page: WalletPage,
    onPaySolanaUsdc: (address: String, amount: String) -> Unit,
    onSettleViaSwap: () -> Unit,
) {
    val wallet = page.walletGroup ?: return
    androidx.compose.runtime.key(wallet) {
        GiftCardCatalog(wallet, onPaySolanaUsdc, onSettleViaSwap)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GiftCardCatalog(
    wallet: String,
    onPaySolanaUsdc: (address: String, amount: String) -> Unit,
    onSettleViaSwap: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val view = LocalView.current
    var country by rememberSaveable { mutableStateOf("US") }
    var query by rememberSaveable { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var loaded by remember { mutableStateOf(false) }
    var products by remember { mutableStateOf<List<GiftCardProduct>>(emptyList()) }
    var selected by remember { mutableStateOf<GiftCardProduct?>(null) }
    var selectedPackageId by remember { mutableStateOf<String?>(null) }
    var customAmount by rememberSaveable { mutableStateOf("") }
    var invoice by remember { mutableStateOf(GiftCardsClient.invoices[wallet]) }
    var stale by remember { mutableStateOf(invoice != null) }
    var closing by remember { mutableStateOf(false) }
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    var revealed by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(lifecycle) {
        if (lifecycle != Lifecycle.State.RESUMED) {
            stale = true
            revealed = null
        }
    }
    var error by remember { mutableStateOf<String?>(null) }

    fun loadCatalog() {
        if (loading || invoice != null) return
        loading = true
        selected = null
        products = emptyList()
        scope.launch {
            error = null
            val res = GiftCardsClient.fetchProducts("", country, query)
            loaded = true
            products = res.products
            error = if (!res.configured) "Gift cards are unavailable right now."
                else res.error?.let { "$it Try searching again for ${regionName(country)}." }
            loading = false
        }
    }

    LaunchedEffect(invoice == null) { loadCatalog() }

    ScreenTitle("Gift cards", "Pay in USDC on Solana")

    if (invoice == null) SettingsPanel("Browse catalog") {
        QuietText("Choose where the card will be redeemed. Cards may only work in that country.")
        FlowRow(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            giftCardCountries.forEach { code ->
                FilterChip(
                    selected = country == code, enabled = !loading,
                    onClick = {
                        ZigsHapticGrammar.tick(view)
                        country = code
                        loadCatalog()
                    },
                    label = { Text(regionName(code)) },
                )
            }
        }
        OutlinedTextField(
            value = query, enabled = !loading,
            onValueChange = { query = it },
            label = { Text("Search brands") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        WalletAction("Search", enabled = !loading, action = {
            ZigsHapticGrammar.select(view)
            loadCatalog()
        })
    }

    if (loading) {
        when {
            invoice != null -> QuietText("Checking delivery…")
            selected != null -> QuietText("Creating invoice…")
            else -> {
                StatusText("Loading brands · ${regionName(country)}")
                ZigsSkeletonCard(lines = 3)
            }
        }
    }

    error?.let { msg ->
        SettingsPanel("Gift cards") { StatusText(msg) }
    }
    if (loaded && !loading && products.isEmpty() && error == null && invoice == null) {
        QuietText("No brands found. Try another name or country.")
    }

    selected?.let { product ->
        SettingsPanel(product.name) {
            QuietText("Redemption country · ${regionName(country)}")
            if (product.packages.isNotEmpty()) {
                FlowRow(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    product.packages.forEach { pkg ->
                        FilterChip(
                            selected = selectedPackageId == pkg.id, enabled = !loading,
                            onClick = {
                                ZigsHapticGrammar.tick(view)
                                selectedPackageId = pkg.id
                                customAmount = ""
                            },
                            label = { Text("${pkg.value} ${product.currency}") },
                        )
                    }
                }
            } else {
                OutlinedTextField(
                    value = customAmount, enabled = !loading,
                    onValueChange = { customAmount = it; selectedPackageId = null },
                    label = { Text("Amount (${product.currency})") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                val limits = listOfNotNull(
                    product.minimum?.let { "Minimum $it" },
                    product.maximum?.let { "Maximum $it" },
                    product.step?.let { "Increments of $it" },
                )
                if (limits.isNotEmpty()) QuietText(limits.joinToString(" · "))
            }
            val valid = if (product.packages.isEmpty()) product.acceptsAmount(customAmount)
                else !selectedPackageId.isNullOrBlank()
            QuietText("Bitrefill receives your selection. Creating an invoice sends no money.")
            WalletAction("Create invoice", enabled = valid && !loading) {
                if (loading) return@WalletAction
                loading = true
                ZigsHapticGrammar.select(view)
                scope.launch {
                    error = null
                    GiftCardsClient.createInvoice(
                        relay = "",
                        productId = product.id,
                        packageId = selectedPackageId,
                        value = customAmount.toDoubleOrNull(),
                    ).onSuccess {
                        GiftCardsClient.invoices[wallet] = it
                        selected = null
                        stale = lifecycle != Lifecycle.State.RESUMED
                        invoice = it
                    }
                        .onFailure { error = "Could not verify the invoice. Check your selection and try again." }
                    loading = false
                }
            }
        }
    }

    invoice?.let { inv ->
        LaunchedEffect(inv, stale) {
            if (!stale && inv.payable()) {
                val remaining = requireNotNull(inv.deadline()).toEpochMilli() - System.currentTimeMillis()
                kotlinx.coroutines.delay(remaining.coerceAtLeast(0) + 1)
                stale = true
            }
        }
        SettingsPanel(if (stale) "Last known · " + invoiceLabel(inv.status) else invoiceLabel(inv.status)) {
            if (stale || (inv.status == "unpaid" && !inv.payable())) {
                QuietText("Check delivery before paying. Use only a verified invoice with a current deadline.")
            }
            inv.paymentAmount?.let { WalletFact("Invoice amount", "$it ${inv.paymentCurrency.orEmpty()}".trim()) }
            inv.expiration?.let { WalletFact("Payment deadline", it) }
            fun openPayment(action: () -> Unit) {
                if (stale || loading || lifecycle != Lifecycle.State.RESUMED) return
                stale = true
                if (inv.payable()) action()
            }
            if (!stale && !loading && lifecycle == Lifecycle.State.RESUMED && inv.payable()) {
                val address = requireNotNull(inv.paymentAddress)
                WalletFact("USDC on Solana · Public transfer", address)
                QuietText("Already paid? Check delivery first. Review the address, amount and fees before approval.")
                WalletAction("Review in Send") {
                    openPayment { onPaySolanaUsdc(address, requireNotNull(inv.paymentAmount)) }
                }
                WalletAction("Open Swap", primary = false) { openPayment(onSettleViaSwap) }
            }
            inv.orders.forEachIndexed { index, order ->
                WalletFact("Item ${index + 1}", order.status)
                order.redemption?.let { red ->
                    val visible = revealed == index && lifecycle == Lifecycle.State.RESUMED
                    WalletAction(if (visible) "Hide details" else "Show redemption details", primary = false) {
                        revealed = if (visible) null else index
                    }
                    if (visible) RedemptionDetails(red)
                }
            }
            WalletAction("Check delivery", primary = false, enabled = !loading) {
                if (loading) return@WalletAction
                loading = true
                revealed = null
                stale = true
                error = null
                scope.launch {
                    GiftCardsClient.fetchInvoice("", inv.id)
                        .onSuccess {
                            GiftCardsClient.invoices[wallet] = it
                            invoice = it
                            stale = lifecycle != Lifecycle.State.RESUMED
                        }
                        .onFailure { error = "Showing the last invoice. Check delivery again before paying." }
                    loading = false
                }
            }
            if (closing) {
                WalletFact("Invoice", inv.id)
                QuietText("Save your codes privately first. Closing removes this invoice from view and keeps the order active.")
                WalletAction("Close invoice", enabled = !loading) {
                    GiftCardsClient.invoices.remove(wallet)
                    invoice = null
                    error = null
                    closing = false
                    revealed = null
                }
            }
            WalletAction(if (closing) "Keep invoice" else "Invoice details", primary = false) { closing = !closing }
        }
    }

    if (products.isNotEmpty() && invoice == null) {
        SettingsPanel("Available brands · ${regionName(country)}") {
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                products.forEach { item ->
                    FilterChip(
                        selected = selected?.id == item.id, enabled = !loading && item.inStock,
                        onClick = {
                            ZigsHapticGrammar.select(view)
                            selected = item
                            selectedPackageId = null
                            customAmount = ""
                            error = null
                        },
                        label = { Text(if (item.inStock) item.name else item.name + " · Sold out") },
                    )
                }
            }
        }
    }
}

private fun invoiceLabel(status: String) = when (status) {
    "unpaid" -> "Awaiting payment"
    "payment_detected" -> "Payment detected · awaiting confirmation"
    "payment_confirmed" -> "Payment confirmed"
    "pending" -> "Preparing your gift card"
    "complete" -> "Order complete"
    "blocked" -> "Invoice blocked"
    "denied" -> "Payment rejected"
    "payment_error" -> "Payment issue"
    "expired" -> "Invoice expired"
    else -> "Status unavailable"
}

@Composable
private fun RedemptionDetails(red: GiftCardRedemption) {
    QuietText("Keep these details private. Anyone with them may use this card.")
    red.code?.let { code ->
        WalletFact("Gift card code", code)
        QuietText("Other apps may read a copied code. Clear the clipboard after use.")
        CopyAction(code, "Copy gift card code", sensitive = true)
    }
    red.pin?.let { WalletFact("PIN", it) }
    red.link?.let { WalletFact("Redemption link", it) }
    red.instructions?.let { QuietText(it) }
}
