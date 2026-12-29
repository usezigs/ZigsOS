package app.zigs.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class GiftCardInvoiceTest {
    private val invoice = GiftCardsClient.parseInvoice(JSONObject("""
        {"id":"fixture-order","status":"unpaid","expiration":"2099-01-01T00:00:00Z",
         "payment":{"address":"22222222222222222222222222222222222222222222","currency":"USDC","method":"usdc_solana","amount":"25.050001"},
         "orders":[{"status":"created","redemption":null}]}
    """))

    @Test
    fun paymentRequiresConsistentInvoice() {
        assertTrue(invoice.payable())
        for (status in listOf("payment_detected", "payment_confirmed", "pending", "complete", "unknown", "denied")) {
            assertFalse(invoice.copy(status = status).payable())
        }
        assertFalse(invoice.copy(paymentMethod = "usdc_base").payable())
        assertFalse(invoice.copy(expiration = "2000-01-01T00:00:00Z").payable())
        assertFalse(invoice.copy(paymentAddress = "invalid").payable())
        assertFalse(invoice.copy(expiration = null).payable())
        assertFalse(invoice.copy(expiration = "invalid").payable())
        assertFalse(invoice.copy(paymentAmount = "0").payable())
        assertFalse(invoice.copy(paymentAmount = "1.0000001").payable())
        assertFalse(invoice.copy(orders = emptyList()).payable())
    }

    @Test
    fun distinguishesUnavailableMalformedAndEmptyCatalogs() {
        assertFalse(GiftCardsClient.parseCatalog(JSONObject(), 503).configured)
        assertTrue(runCatching { GiftCardsClient.parseCatalog(JSONObject(), 200) }.isFailure)
        val empty = GiftCardsClient.parseCatalog(JSONObject("""{"products":[]}"""), 200)
        assertTrue(empty.products.isEmpty() && empty.error == null)
        val product = GiftCardsClient.parseCatalog(JSONObject("""
            {"products":[{"id":"example","name":"Example","currency":"USD","packages":[],
            "range":{"min":"10.25","max":30,"step":0.5}}]}
        """), 200).products.single()
        assertTrue(product.acceptsAmount("10.75"))
        for (amount in listOf("", "9.75", "10.50", "30.25", "NaN", "1e2")) {
            assertFalse(product.acceptsAmount(amount))
        }
    }

    @Test
    fun preservesMixedDeliveryAndNullFields() {
        val mixed = GiftCardsClient.parseInvoice(JSONObject("""
            {"id":"fixture-order","status":"pending","orders":[
              {"status":"delivered","redemption":{"code":"example","pin":null}},
              {"status":"pending","redemption":null},
              {"status":"delivered","redemption":{"pin":"example-pin"}}]}
        """))
        assertEquals(listOf("delivered", "pending", "delivered"), mixed.orders.map { it.status })
        assertEquals(null, mixed.orders.first().redemption?.pin)
        assertEquals("example-pin", mixed.orders.last().redemption?.pin)
        assertFalse(invoice.copy(orders = mixed.orders).payable())
    }
}
