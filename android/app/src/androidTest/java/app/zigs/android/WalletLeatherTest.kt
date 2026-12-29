package app.zigs.android

import android.graphics.BitmapFactory
import android.graphics.Color
import androidx.compose.ui.geometry.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WalletLeatherTest {
    @Test
    fun walletOpeningRequiresVisibleArtworkAndOnlyPlaysOnce() {
        val art = identity(WalletNetwork.Mainnet, 0)
        val saved = SavedWallet("4".repeat(20), "Example wallet", WalletPage().rules, artwork = art)
        val selection = WalletOpeningSelection()
        val tile = Rect(20f, 104f, 369f, 260f)
        selection.viewport = Rect(0f, 0f, 390f, 844f)
        selection.select(saved, Rect.Zero)
        assertNull(selection.request)
        selection.select(saved, tile)
        val first = checkNotNull(selection.request)
        assertEquals(art, first.identity)
        selection.clear()
        selection.select(saved, tile)
        selection.clear(first)
        selection.started(checkNotNull(selection.request))
        selection.clear()
        selection.select(saved, tile)
        assertNull(selection.request)
    }

    @Test
    fun leatherDescriptorsMatchWebAcrossBothNetworks() {
        val records = listOf(
            Fixture(WalletNetwork.Mainnet, 0, LeatherTier.Common, "Tide", "#4d7898", setOf(), false, false),
            Fixture(WalletNetwork.Mainnet, 2, LeatherTier.Uncommon, "Current", "#9d515a", setOf(4, 2), true, true),
            Fixture(WalletNetwork.Mainnet, 11, LeatherTier.Rare, "Crosswind", "#63866c", setOf(2, 0), false, false),
            Fixture(WalletNetwork.Mainnet, 121, LeatherTier.Elite, "Confluence", "#9d515a", setOf(1, 0, 2), true, false),
            Fixture(WalletNetwork.Testnet, 0, LeatherTier.Common, "Sweep", "#63866c", setOf(2), false, false),
            Fixture(WalletNetwork.Testnet, 3, LeatherTier.Uncommon, "Current", "#9d515a", setOf(4, 1), true, false),
            Fixture(WalletNetwork.Testnet, 8, LeatherTier.Rare, "Fan", "#63866c", setOf(3, 0, 2), true, false),
            Fixture(WalletNetwork.Testnet, 47, LeatherTier.Elite, "Crest", "#b46f4e", setOf(0, 2, 3), false, false),
        )
        records.forEach { fixture ->
            val art = identity(fixture.network, fixture.suffix).leather()
            assertEquals(fixture.tier, art.tier)
            assertEquals(fixture.pattern, art.pattern.name)
            assertEquals(Color.parseColor(fixture.accent), art.accent)
            assertEquals(fixture.bands, art.accentBands)
            assertEquals(fixture.mirror, art.mirror)
            assertEquals(fixture.ivory, art.ivory)
        }
    }

    @Test
    fun artworkUsesOnlyTheVerifiedAddressOnTheSelectedNetwork() {
        val identity = identity(WalletNetwork.Testnet, 0)
        val wallet = doc("address" to identity.address, "network" to "testnet", "birthday" to 123L)
        val ready = WalletPage(started = true, setup = SetupState("Wallet ready", wallet = wallet))
        assertEquals(identity, ready.setupArtIdentity())
        assertEquals(identity.leather(), ready.copy(walletName = "Renamed wallet").setupArtIdentity()?.leather())
        assertNull(ready.copy(setup = SetupState("Waiting for devices")).setupArtIdentity())
        assertNull(ready.copy(rules = ready.rules.copy(network = WalletNetwork.Mainnet)).setupArtIdentity())
        assertNull(ready.copy(protection = DeviceProtection.Locked).setupArtIdentity())
    }

    @Test
    fun storedArtworkRequiresTheCheckedRecordForThatWallet() {
        val group = "2".repeat(20)
        val network = WalletNetwork.Mainnet
        val identity = identity(network, 11)
        val wallet = doc("address" to identity.address, "network" to "mainnet", "birthday" to 123L)
        fun checked(path: String = "meta/wallet", seat: Int = 1) =
            doc("checkedWallet" to JSONArray(listOf("zigs-doc-v1", group, path, seat, wallet)).toString())
        assertEquals(identity, savedWalletArtIdentity(group, checked(), network))
        assertNull(savedWalletArtIdentity("3".repeat(20), checked(), network))
        assertNull(savedWalletArtIdentity(group, checked("verify/1"), network))
        assertNull(savedWalletArtIdentity(group, checked(seat = 2), network))
        assertNull(savedWalletArtIdentity(group, checked(), WalletNetwork.Testnet))
        assertNull(savedWalletArtIdentity(group, wallet, network))
        assertNull(savedWalletArtIdentity(group, doc("checkedWallet" to "unreadable"), network))
        wallet.remove("birthday")
        assertNull(savedWalletArtIdentity(group, checked(), network))
    }

    @Test
    fun nativeCanvasRendersTheCardAndEachStripePattern() {
        val assets = InstrumentationRegistry.getInstrumentation().targetContext.assets
        val texture = assets.open("pebbled-leather.png").use { BitmapFactory.decodeStream(it) }
        val mark = assets.open("rail-zebra.png").use { BitmapFactory.decodeStream(it) }
        val common = renderWalletLeather(identity(WalletNetwork.Mainnet, 0).leather(), texture, mark)
        val rare = renderWalletLeather(identity(WalletNetwork.Mainnet, 11).leather(), texture, mark)
        assertEquals(448, common.width)
        assertEquals(Color.TRANSPARENT, common.getPixel(0, 0))
        assertEquals(255, Color.alpha(common.getPixel(145, 260)))
        assertNotEquals(common.getPixel(145, 260), rare.getPixel(145, 260))
        val commonTile = renderWalletLeatherTile(identity(WalletNetwork.Mainnet, 0).leather(), texture, mark)
        val rareTile = renderWalletLeatherTile(identity(WalletNetwork.Mainnet, 11).leather(), texture, mark)
        assertEquals(640, commonTile.width)
        assertEquals(288, commonTile.height)
        assertEquals(Color.TRANSPARENT, commonTile.getPixel(0, 0))
        assertEquals(255, Color.alpha(commonTile.getPixel(120, 160)))
        assertNotEquals(commonTile.getPixel(482, 156), rareTile.getPixel(482, 156))
    }

    private fun identity(network: WalletNetwork, suffix: Int) =
        WalletArtIdentity(network, network.addressPrefix + "q".repeat(160) + suffix)

    private data class Fixture(
        val network: WalletNetwork, val suffix: Int, val tier: LeatherTier, val pattern: String,
        val accent: String, val bands: Set<Int>, val mirror: Boolean, val ivory: Boolean,
    )
}
