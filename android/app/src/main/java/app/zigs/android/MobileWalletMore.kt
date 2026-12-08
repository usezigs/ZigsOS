package app.zigs.android

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

internal enum class MoreDestination(val label: String, val icon: Int) {
    Earn("Earn", R.drawable.zigs_earn),
    Portfolio("Portfolio", R.drawable.zigs_portfolio),
    Cards("Cards", R.drawable.zigs_cards),
    Swap("Swap", R.drawable.zigs_swap),
    Requests("Payment requests", R.drawable.zigs_wallet),
    Settings("Settings", R.drawable.zigs_settings),
    Security("Security & access", R.drawable.zigs_security),
    Recovery("Recovery", R.drawable.zigs_copy),
    Protection("Device protection", R.drawable.zigs_security),
    Recipients("Address book", R.drawable.zigs_people),
    Wallets("Your wallets", R.drawable.zigs_wallet),
    Messages("Messages", R.drawable.zigs_people),
    Business("Business and Enterprise", R.drawable.zigs_wallet),
    Plans("Wallet plan", R.drawable.zigs_wallet),
    Enterprise("Upgrade to Enterprise", R.drawable.zigs_wallet),
}

@Composable
internal fun MobileWalletMore(
    busy: Boolean, unread: Int, preferences: WalletDevicePreferences,
    settingsOpen: Boolean, setSettingsOpen: (Boolean) -> Unit, open: (MoreDestination) -> Unit,
    paymentsOpen: Boolean, setPaymentsOpen: (Boolean) -> Unit,
    dismiss: () -> Unit, navigation: @Composable () -> Unit,
) {
    Dialog(onDismissRequest = dismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val deviceSettings by preferences.settings.collectAsState()
        ZigsTheme(deviceSettings.appearance) {
            BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
                Box(Modifier.matchParentSize().pointerInput(dismiss) { detectTapGestures { dismiss() } })
                val colors = MaterialTheme.colorScheme
                val menuHeight = (maxHeight - 148.dp).coerceIn(100.dp, 600.dp)
                Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().semantics { paneTitle = "Wallet menu" }) {
                    Surface(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 8.dp)
                        .heightIn(max = menuHeight), shape = RoundedCornerShape(16.dp),
                        color = colors.surface, border = BorderStroke(1.dp, colors.outlineVariant),
                        shadowElevation = 12.dp) {
                        Column(Modifier.fillMaxWidth()) {
                            MoreMenuDestinations(busy, unread, settingsOpen, setSettingsOpen, open,
                                paymentsOpen, setPaymentsOpen, Modifier.weight(1f, fill = false))
                            MoreAppearance(deviceSettings.appearance, preferences::setAppearance)
                        }
                    }
                    navigation()
                }
            }
    }
    }
}

@Composable
private fun MoreMenuDestinations(busy: Boolean, unread: Int, settingsOpen: Boolean, setSettingsOpen: (Boolean) -> Unit,
    open: (MoreDestination) -> Unit, paymentsOpen: Boolean, setPaymentsOpen: (Boolean) -> Unit, modifier: Modifier,
) {
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, top = 12.dp)) {
        MoreMenuRow(MoreDestination.Earn, busy, open)
        MoreMenuRow(MoreDestination.Portfolio, busy, open)
        MorePaymentsHeading(paymentsOpen, setPaymentsOpen)
        if (paymentsOpen) {
            MoreMenuRow(MoreDestination.Requests, busy, open)
            MoreMenuRow(MoreDestination.Swap, busy, open)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            MoreMenuRow(MoreDestination.Settings, busy, open, Modifier.weight(1f))
            IconButton(onClick = { setSettingsOpen(!settingsOpen) },
                modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                    .semantics { stateDescription = if (settingsOpen) "Expanded" else "Collapsed" }) {
                Box(Modifier.rotate(if (settingsOpen) -90f else 90f)) {
                    Glyph(R.drawable.zigs_chevronright, if (settingsOpen) "Hide wallet settings links"
                        else "Show wallet settings links")
                }
            }
        }
        if (settingsOpen) Column(Modifier.padding(start = 16.dp)) {
            MoreMenuRow(MoreDestination.Security, busy, open)
            MoreMenuRow(MoreDestination.Recovery, busy, open)
            MoreMenuRow(MoreDestination.Protection, busy, open)
            MoreMenuRow(MoreDestination.Recipients, busy, open)
            MoreMenuRow(MoreDestination.Wallets, busy, open)
        }
        MoreMenuHeading("More")
        MoreMenuRow(MoreDestination.Messages, busy, open,
            detail = unread.takeIf { it > 0 }?.let(::unreadMessagesLabel))
        MoreMenuRow(MoreDestination.Cards, busy, open)
        MoreMenuRow(MoreDestination.Plans, busy, open)
        MoreMenuRow(MoreDestination.Business, busy, open)
        MoreMenuRow(MoreDestination.Enterprise, busy, open)
    }
}

@Composable
private fun MorePaymentsHeading(open: Boolean, setOpen: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = if (open) "Hide payment links"
        else "Show payment links") { setOpen(!open) }
        .semantics {
            contentDescription = "Payment links"
            stateDescription = if (open) "Expanded" else "Collapsed"
        }
        .heightIn(min = 48.dp).padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        MoreHeadingText("Payments")
        Box(Modifier.rotate(if (open) -90f else 90f)) { Glyph(R.drawable.zigs_chevronright) }
    }
}

@Composable
private fun MoreMenuHeading(title: String) {
    Box(Modifier.padding(start = 12.dp, top = 14.dp, bottom = 4.dp)) { MoreHeadingText(title) }
}

@Composable
private fun MoreHeadingText(title: String) {
    Text(title.uppercase(), Modifier.semantics { heading() }, color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, letterSpacing = 0.88.sp))
}

@Composable
private fun MoreAppearance(appearance: WalletAppearance, setAppearance: (WalletAppearance) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(Modifier.padding(start = 12.dp, top = 4.dp, bottom = 8.dp),
        shape = RoundedCornerShape(8.dp), color = colors.surfaceVariant,
        border = BorderStroke(1.dp, colors.outlineVariant)) {
        Row(Modifier.selectableGroup()) {
            for ((option, icon) in listOf(
                WalletAppearance.Light to R.drawable.zigs_appearance_light,
                WalletAppearance.Dark to R.drawable.zigs_appearance_dark,
                WalletAppearance.System to R.drawable.zigs_appearance_system,
            )) {
                val active = option == appearance
                Box(Modifier.size(48.dp).selectable(active, role = Role.RadioButton) { setAppearance(option) }
                    .semantics {
                        contentDescription = "${option.label} appearance"
                        if (active) stateDescription = "Selected"
                    }, contentAlignment = Alignment.Center) {
                    Surface(shape = RoundedCornerShape(6.dp), color = if (active) colors.surface else colors.surfaceVariant,
                        border = if (active) BorderStroke(1.dp, colors.outline) else null) {
                        Box(Modifier.size(34.dp), contentAlignment = Alignment.Center) {
                            Glyph(icon, tint = if (active) colors.onSurface else colors.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MoreMenuRow(destination: MoreDestination, busy: Boolean, open: (MoreDestination) -> Unit,
    modifier: Modifier = Modifier, detail: String? = null,
) {
    Surface(onClick = { open(destination) }, enabled = !busy, modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(8.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Glyph(destination.icon, tint = MaterialTheme.colorScheme.onSurfaceVariant)
            Column(Modifier.weight(1f)) {
                Text(destination.label, style = MaterialTheme.typography.bodyMedium)
                detail?.let { QuietText(it) }
            }
            if (destination == MoreDestination.Enterprise) Glyph(R.drawable.zigs_chevronright)
        }
    }
}
