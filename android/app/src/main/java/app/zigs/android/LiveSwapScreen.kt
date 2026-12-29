package app.zigs.android

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.math.BigInteger
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.delay

internal data class LiveSwapActions(
    val page: WalletPage, val open: (LiveSwapRequest) -> Unit, val show: (String?) -> Unit,
    val refresh: (String) -> Unit, val fundZec: (String) -> Unit = {}, val openPayment: (String) -> Unit = {},
    val fundSol: (String) -> Unit = {}, val openSolPayment: (String) -> Unit = {},
    val fundPrivateSol: (String) -> Unit = {}, val openPrivatePayment: (String) -> Unit = {},
)

internal fun swapAddresses(page: WalletPage, route: LiveSwapRoute, typedRecipient: String): LiveSwapAddresses? {
    val privateSolana = page.privateSolana?.privateIdentity
    val privateMode = page.solanaMode?.isPrivate == true || privateSolana != null
    val plain = page.publicSolana?.identity?.takeUnless { privateMode }
    return when (route) {
        LiveSwapRoute.ZecToSol -> LiveSwapAddresses(route, plain?.address ?: return null,
            page.publicZec?.identity?.address ?: return null, "Public Zcash refund address")
        LiveSwapRoute.SolToZec -> LiveSwapAddresses(route, page.address ?: return null,
            privateSolana?.feeAddress ?: plain?.address ?: return null,
            if (privateSolana == null) "Public Solana refund address" else "This device’s SOL refund address")
        LiveSwapRoute.PrivateSolToUsdc -> LiveSwapAddresses(route, typedRecipient.trim(),
            privateSolana?.feeAddress ?: return null, "This device’s SOL refund address")
    }
}

internal fun liveRoute(page: WalletPage?, ask: SwapQuoteRequest): LiveSwapRoute? {
    if (page?.rules?.network != WalletNetwork.Mainnet || page.swapAvailability?.standard != true) return null
    val route = LiveSwapRoute.entries.firstOrNull { it.from == ask.from && it.to == ask.to } ?: return null
    return route.takeIf { route != LiveSwapRoute.PrivateSolToUsdc ||
        (page.swapAvailability.privateUsdc && page.privateSolana?.privateIdentity != null) }
}

@Composable
internal fun LiveQuoteConsent(
    live: LiveSwapActions, route: LiveSwapRoute, request: SwapQuoteRequest, validUntil: Instant,
) {
    val page = live.page
    var recipient by rememberSaveable { mutableStateOf("") }
    val addresses = swapAddresses(page, route, recipient)
    var confirming by remember(addresses, request) { mutableStateOf(false) }
    if (route == LiveSwapRoute.PrivateSolToUsdc) {
        WalletField(recipient, { recipient = it }, "USDC recipient on Solana Mainnet",
            busy = page.busy, keyboard = KeyboardType.Uri)
    }
    if (addresses == null) {
        StatusText(if (route == LiveSwapRoute.ZecToSol) "Finish setting up Public Solana and the public Zcash refund address."
            else "Verify the receiving and refund addresses for this wallet.")
        return
    }
    WalletPanel {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (route != LiveSwapRoute.PrivateSolToUsdc) SwapAddress("Receiving address", addresses.recipient)
            SwapAddress(addresses.refundLabel, addresses.refund)
            WalletFact("Wallet approvals", page.rules.summary)
            WalletFact("Routing", if (route.privacy == "basic") "Confidential NEAR Intents" else "Public NEAR Intents")
        }
    }
    if (route == LiveSwapRoute.ZecToSol) {
        QuietText("The deposit and any ZEC refund use public Zcash addresses.")
    } else if (page.privateSolana?.privateIdentity != null) {
        QuietText("The deposit leaves the private SOL balance publicly. This device controls any SOL refund.")
    }
    if (route == LiveSwapRoute.PrivateSolToUsdc) {
        QuietText("People can link the public SOL deposit and the USDC payout on Solana.")
    }
    WalletAction("Continue to live quote", enabled = addresses.recipient.isNotBlank() && !page.busy) {
        confirming = true
    }
    if (confirming) {
        AlertDialog(onDismissRequest = { confirming = false }, title = { Text("Share swap details?") },
            text = {
                val privacy = if (route.privacy == "basic") "confidential" else "public"
                Text("Request ${route.from.symbol} to ${route.to.symbol} with $privacy routing. " +
                    "NEAR Intents will receive the payout and refund addresses, amount and slippage.")
            },
            confirmButton = {
                TextButton(onClick = {
                    confirming = false
                    if (Instant.now().isBefore(validUntil)) live.open(LiveSwapRequest(request, addresses))
                }) { Text("Get live quote") }
            },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Cancel") } })
    }
}

@Composable
private fun cutoffPassed(cutoff: Instant): Boolean {
    var passed by remember(cutoff) { mutableStateOf(Instant.now() >= cutoff) }
    LaunchedEffect(cutoff) {
        while (!passed) {
            val left = Duration.between(Instant.now(), cutoff).toMillis()
            delay(left.coerceIn(1L, 60_000L))
            passed = Instant.now() >= cutoff
        }
    }
    return passed || Instant.now() >= cutoff
}

@Composable
private fun SwapRecoveryGuidance(record: LiveSwapRecord) {
    val progress = record.progress
    val asset = record.quote.request.route.from
    when (progress.status) {
        LiveSwapStatus.Incomplete -> {
            WalletFact("Expected deposit", asset.format(record.quote.request.estimate.amount))
            WalletFact("Deposit reported by NEAR Intents", progress.depositedAmount?.let(asset::format) ?: "Amount unavailable")
            QuietText("Keep the transaction IDs and check status with NEAR Intents before sending anything else.")
        }
        LiveSwapStatus.Failed, LiveSwapStatus.RefundReported -> {
            WalletFact("Refund reported by NEAR Intents", progress.refundedAmount?.let(asset::format)
                ?: if (progress.status == LiveSwapStatus.Failed) "No refund confirmed" else "Amount unavailable")
            QuietText("Check the ${asset.symbol} refund address below for a credit. Keep the transaction IDs for NEAR Intents support.")
        }
        else -> Unit
    }
}

@Composable
internal fun LiveSwapReceipt(record: LiveSwapRecord, actions: LiveSwapActions) {
    val quote = record.quote
    val ask = quote.request
    val progress = record.progress
    val expired = cutoffPassed(quote.cutoff)
    val approvalsClosed = cutoffPassed(quote.cutoff.minusSeconds(1_800))
    val pending = progress.status == LiveSwapStatus.Pending
    val payout = record.zecPayout
    val solPayout = record.solPayout
    val usdcPayout = record.usdcPayout
    val publicSol = ask.route == LiveSwapRoute.SolToZec &&
        actions.page.publicSolana?.identity?.address == ask.addresses.refund && actions.page.solanaMode?.isPrivate != true
    val privateSol = ask.route.from == SwapAsset.Sol && actions.page.privateSolana?.privateIdentity?.let {
        it.mode == SolanaSetupMode.PrivateMainnet && it.feeAddress == ask.addresses.refund
    } == true
    val checkingZec = ask.route == LiveSwapRoute.SolToZec && (publicSol || privateSol) &&
        (solPayout == null || solPayout.zatoshi < BigInteger(quote.minimum))
    val checkingUsdc = ask.route == LiveSwapRoute.PrivateSolToUsdc && privateSol &&
        (usdcPayout == null || usdcPayout.units < BigInteger(quote.minimum))
    val awaitingPayout = progress.status == LiveSwapStatus.PayoutReported &&
        ((ask.route == LiveSwapRoute.ZecToSol && payout == null) || checkingZec || checkingUsdc)
    val watching = !progress.status.terminal || awaitingPayout || progress.status == LiveSwapStatus.Failed
    LaunchedEffect(quote.deposit, watching) {
        delay(1_000)
        while (watching) {
            actions.refresh(quote.deposit)
            delay(60_000)
        }
    }
    ScreenTitle("Live swap", "${ask.route.from.symbol} to ${ask.route.to.symbol}")
    StatusText(record.statusLabel())
    if (expired && (pending || progress.status == LiveSwapStatus.Unknown)) {
        QuietText("Deposit expired. Do not send funds. Check status to track an earlier payment.")
    }
    WalletPanel {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SwapRecoveryGuidance(record)
            if (progress.status != LiveSwapStatus.Incomplete) {
                WalletFact(if (pending && !expired) "Exact deposit" else "Quoted deposit", ask.route.from.format(ask.estimate.amount))
            }
            WalletFact("Quoted payout", ask.route.to.format(quote.output))
            WalletFact("Minimum payout", ask.route.to.format(quote.minimum))
            payout?.let { WalletFact("Finalized in this wallet", SwapAsset.Sol.format(it.lamports.toString())) }
            solPayout?.let { WalletFact("Confirmed in this wallet", SwapAsset.Zec.format(it.zatoshi.toString())) }
            usdcPayout?.let { WalletFact("Finalized at the receiving address", SwapAsset.Usdc.format(it.units.toString())) }
            WalletFact("Deposit cutoff · local", swapLocalTime(quote.cutoff))
            WalletFact("Deposit cutoff", swapUtc.format(quote.cutoff))
            if (pending && !expired) SwapAddress("Deposit address", quote.deposit)
            else {
                WalletFact("Deposit reference", quote.deposit.take(6) + "…" + quote.deposit.takeLast(6))
                var expanded by remember(quote.deposit) { mutableStateOf(false) }
                TextButton(onClick = { expanded = !expanded }) {
                    Text(if (expanded) "Hide original address" else "Compare original address")
                }
                if (expanded) {
                    QuietText("For checking earlier transfers only. Do not send funds here.")
                    Text(quote.deposit)
                }
            }
            SwapAddress("Receiving address", ask.addresses.recipient)
            SwapAddress(ask.addresses.refundLabel, ask.addresses.refund)
            progress.originTxs.forEach { SwapAddress("Deposit transaction reported", it) }
            when {
                payout != null -> payout.credits.forEach { SwapAddress("Finalized Solana transaction · slot ${it.slot}", it.txId) }
                solPayout != null -> solPayout.credits.forEach { SwapAddress("Confirmed Zcash transaction · block ${it.height}", it.txId) }
                usdcPayout != null -> usdcPayout.credits.forEach { SwapAddress("Finalized Solana transaction · slot ${it.slot}", it.txId) }
                else -> progress.destinationTxs.forEach { SwapAddress("Destination transaction reported", it) }
            }
        }
    }
    if (payout == null && solPayout == null && usdcPayout == null && progress.status == LiveSwapStatus.PayoutReported) {
        QuietText(when {
            awaitingPayout && checkingZec -> "Checking for the confirmed ZEC payout to this wallet."
            awaitingPayout && checkingUsdc -> "Checking for the finalized USDC payout at the receiving address."
            awaitingPayout -> "Checking for the finalized SOL payout to this wallet."
            else -> "Check the receiving wallet for delivery."
        })
    } else if (awaitingPayout && solPayout != null) {
        QuietText("Checking for the rest of the ZEC payout.")
    } else if (awaitingPayout && usdcPayout != null) {
        QuietText("Checking for the rest of the USDC payout.")
    } else if (pending && !expired) {
        if (ask.route.from == SwapAsset.Sol && !publicSol && !privateSol) {
            QuietText("Open the Solana wallet linked to this quote to fund the deposit.")
        }
    }
    if (ask.route == LiveSwapRoute.ZecToSol) {
        val proposal = actions.page.payments.firstOrNull { quote.matchesZecDeposit(it.review) }
        if (proposal != null) {
            StatusText(proposal.status)
            WalletAction("Open deposit payment", enabled = !actions.page.busy) { actions.openPayment(proposal.review.id) }
        } else if (pending && !expired) {
            if (!approvalsClosed) {
                WalletAction("Review ZEC deposit", enabled = !actions.page.busy) { actions.fundZec(quote.deposit) }
            } else QuietText("The approval window closes 30 minutes before the deposit cutoff.")
        }
    }
    if (publicSol) PublicSolSwapDeposit(record, actions, approvalsClosed)
    if (privateSol) PrivateSolSwapDeposit(record, actions, approvalsClosed)
    WalletAction("Check status", primary = false, enabled = !actions.page.busy) { actions.refresh(quote.deposit) }
    WalletAction("Back to swap", primary = false, enabled = !actions.page.busy) { actions.show(null) }
}

@Composable
private fun PrivateSolSwapDeposit(record: LiveSwapRecord, actions: LiveSwapActions, approvalsClosed: Boolean) {
    val quote = record.quote
    val mark = PrivateSolSwapMark.from(quote)
    val page = actions.page
    val proposal = page.privateSolanaPayments.firstOrNull { it.swap == mark }
    if (proposal != null) {
        StatusText(page.privateSolanaStatus(proposal.id) ?: proposal.state.label)
        val receipt = page.privateSolanaReceipts.any { it.id == proposal.id && it.status != PrivateSolanaSettlement.Failed }
        if (receipt || !proposal.state.historyOnly) {
            WalletAction("Open deposit payment", enabled = !page.busy) { actions.openPrivatePayment(proposal.id) }
        }
        return
    }
    val request = page.privateSolanaRequest.takeIf { page.privateSolanaRequestDeposit == quote.deposit }
    request?.let { StatusText(it.text) }
    if (request == PrivateSolanaRequestStatus.Checking || request == PrivateSolanaRequestStatus.Ready ||
        record.progress.status != LiveSwapStatus.Pending) return
    when {
        approvalsClosed -> QuietText("The approval window closed 30 minutes before the deposit cutoff.")
        quote.request.route == LiveSwapRoute.PrivateSolToUsdc && page.swapAvailability?.privateUsdc != true ->
            QuietText("This server has private SOL to USDC deposits disabled.")
        page.privateSolanaProving?.enabled != true -> QuietText("Turn on local proving in Private Solana settings to fund this deposit.")
        else -> WalletAction("Review SOL deposit", enabled = !page.busy) { actions.fundPrivateSol(quote.deposit) }
    }
}

@Composable
private fun PublicSolSwapDeposit(record: LiveSwapRecord, actions: LiveSwapActions, approvalsClosed: Boolean) {
    val quote = record.quote
    val proposal = actions.page.solanaPayments.firstOrNull {
        it.swap?.deposit == quote.deposit && it.swap.cutoff == quote.cutoff && it.swap.routing == quote.request.routing
    }
    if (proposal != null) {
        StatusText(proposal.status)
        WalletAction("Open deposit payment", enabled = !actions.page.busy) { actions.openSolPayment(proposal.id) }
    } else if (record.progress.status == LiveSwapStatus.Pending && quote.cutoff > Instant.now()) {
        if (!approvalsClosed) {
            WalletAction("Review SOL deposit", enabled = !actions.page.busy) { actions.fundSol(quote.deposit) }
        } else QuietText("The approval window closes 30 minutes before the deposit cutoff.")
    }
}

@Composable
internal fun LiveSwapHistory(actions: LiveSwapActions) {
    if (actions.page.liveSwaps.isEmpty()) return
    Text("Swap history", style = MaterialTheme.typography.titleLarge)
    WalletPanel {
        Column {
            actions.page.liveSwaps.forEach { record ->
                val quote = record.quote
                val route = quote.request.route
                PaymentListRow("${route.from.symbol} to ${route.to.symbol}",
                    "${route.from.format(quote.request.estimate.amount)} · ${record.statusLabel()}",
                    enabled = !actions.page.busy) { actions.show(quote.deposit) }
            }
        }
    }
}

private fun LiveSwapRecord.statusLabel(): String {
    usdcPayout?.let {
        return if (it.units >= BigInteger(quote.minimum)) "Payout finalized at the receiving address"
        else "USDC finalized so far is below the quoted minimum"
    }
    solPayout?.let {
        return if (it.zatoshi >= BigInteger(quote.minimum)) "Payout confirmed in this wallet"
        else "ZEC confirmed so far is below the quoted minimum"
    }
    val payout = zecPayout ?: return progress.status.label
    return if (payout.lamports >= BigInteger(quote.minimum)) "Payout finalized in this wallet"
        else "Finalized payout is below the quoted minimum"
}

@Composable
internal fun SwapAddress(label: String, address: String) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        QuietText(label)
        ExactText(address)
    }
}

internal val swapUtc = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss 'UTC'").withZone(ZoneOffset.UTC)
