package app.zigs.android

import java.math.BigDecimal
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

internal data class GiftCardPackage(
    val id: String,
    val value: String,
    val price: String?,
)

internal data class GiftCardProduct(
    val id: String,
    val name: String,
    val country: String,
    val currency: String,
    val packages: List<GiftCardPackage>,
    val inStock: Boolean,
    val minimum: BigDecimal?,
    val maximum: BigDecimal?,
    val step: BigDecimal?,
) {
    fun acceptsAmount(text: String): Boolean {
        if (!text.matches(Regex("""[0-9]+(\.[0-9]+)?"""))) return false
        val amount = text.toBigDecimalOrNull() ?: return false
        if (amount.signum() <= 0 || !amount.toDouble().isFinite()) return false
        if (BigDecimal.valueOf(amount.toDouble()).compareTo(amount) != 0) return false
        if (minimum != null && amount < minimum) return false
        if (maximum != null && amount > maximum) return false
        return step == null || (step.signum() > 0 && ((amount - (minimum ?: BigDecimal.ZERO)) % step).signum() == 0)
    }
}

internal data class GiftCardRedemption(
    val code: String?,
    val pin: String?,
    val link: String?,
    val instructions: String?,
)

internal data class GiftCardOrder(val status: String, val redemption: GiftCardRedemption?)

internal data class GiftCardInvoice(
    val id: String,
    val status: String,
    val paymentMethod: String?,
    val paymentAddress: String?,
    val paymentAmount: String?,
    val paymentCurrency: String?,
    val expiration: String?,
    val orders: List<GiftCardOrder>,
) {
    fun deadline(): java.time.Instant? = expiration?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() }

    fun payable(): Boolean {
        if (status != "unpaid" || paymentMethod != "usdc_solana" || paymentCurrency != "USDC") return false
        if (orders.isEmpty() || orders.any { it.status != "created" || it.redemption != null }) return false
        if (deadline()?.isAfter(java.time.Instant.now()) != true) return false
        val address = paymentAddress ?: return false
        if (runCatching { NearBase58.decode(address, 32) }.isFailure) return false
        return paymentAmount != null &&
            paymentAmount.matches(Regex("""[0-9]+(\.[0-9]{1,6})?""")) &&
            paymentAmount.toBigDecimal().signum() > 0
    }
}

internal data class GiftCardCatalogResult(
    val configured: Boolean,
    val products: List<GiftCardProduct>,
    val error: String? = null,
)

internal object GiftCardsClient {
    val invoices = mutableMapOf<String, GiftCardInvoice>()
    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private val http = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    private fun baseOrigin(relay: String): String =
        relay.trim().trimEnd('/').ifEmpty { "https://app.zigs.app" }

    suspend fun fetchProducts(relay: String, country: String, query: String): GiftCardCatalogResult =
        withContext(Dispatchers.IO) {
            runCatching {
                val encQ = URLEncoder.encode(query.trim(), "UTF-8")
                val url = "${baseOrigin(relay)}/api/giftcards/products?country=$country&q=$encQ&limit=24"
                val req = Request.Builder()
                    .url(url)
                    .header("X-Zigs-Client", "mobile")
                    .header("Accept", "application/json")
                    .build()
                http.newCall(req).execute().use { res ->
                    val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                    parseCatalog(body, res.code)
                }
            }.getOrElse {
                GiftCardCatalogResult(
                    configured = true,
                    products = emptyList(),
                    error = "Unable to reach the gift card service.",
                )
            }
        }

    internal fun parseCatalog(body: JSONObject, status: Int): GiftCardCatalogResult {
        val configured = body.optBoolean("configured", status != 503)
        if (status !in 200..299 || !configured) {
            return GiftCardCatalogResult(configured, emptyList(), "Gift card catalog unavailable.")
        }
        val products = body.getJSONArray("products")
        return GiftCardCatalogResult(true, List(products.length()) { index ->
            val item = products.getJSONObject(index)
            val packages = item.getJSONArray("packages")
            val range = item.optJSONObject("range")
            GiftCardProduct(
                id = item.getString("id"),
                name = item.getString("name"),
                country = item.optString("country"),
                currency = item.getString("currency"),
                packages = List(packages.length()) { position ->
                    val pkg = packages.getJSONObject(position)
                    GiftCardPackage(pkg.getString("id"), pkg.getString("value"), pkg.field("price"))
                },
                inStock = item.optBoolean("inStock", true),
                minimum = range?.field("min")?.toBigDecimal(),
                maximum = range?.field("max")?.toBigDecimal(),
                step = range?.field("step")?.toBigDecimal(),
            )
        })
    }

    suspend fun createInvoice(
        relay: String,
        productId: String,
        packageId: String?,
        value: Double?,
        paymentMethod: String = "usdc_solana",
    ): Result<GiftCardInvoice> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject().apply {
                put("product_id", productId)
                put("payment_method", paymentMethod)
                if (!packageId.isNullOrBlank()) put("package_id", packageId)
                else if (value != null && value > 0.0) put("value", value)
            }
            val req = Request.Builder()
                .url("${baseOrigin(relay)}/api/giftcards/invoices")
                .header("X-Zigs-Client", "mobile")
                .header("Accept", "application/json")
                .post(payload.toString().toRequestBody(jsonType))
                .build()
            http.newCall(req).execute().use { res ->
                val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                if (!res.isSuccessful) {
                    error(body.optString("error").ifBlank { "Could not create gift card invoice." })
                }
                parseInvoice(body.getJSONObject("invoice"))
            }
        }
    }

    suspend fun fetchInvoice(relay: String, invoiceId: String): Result<GiftCardInvoice> =
        withContext(Dispatchers.IO) {
            runCatching {
                val enc = URLEncoder.encode(invoiceId, "UTF-8")
                val req = Request.Builder()
                    .url("${baseOrigin(relay)}/api/giftcards/invoices/$enc")
                    .header("X-Zigs-Client", "mobile")
                    .header("Accept", "application/json")
                    .build()
                http.newCall(req).execute().use { res ->
                    val body = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                    if (!res.isSuccessful) {
                        error(body.optString("error").ifBlank { "Could not check invoice status." })
                    }
                    parseInvoice(body.getJSONObject("invoice")).also { require(it.id == invoiceId) }
                }
            }
        }

    private fun JSONObject.field(key: String): String? =
        if (isNull(key)) null else optString(key).takeIf { it.isNotBlank() }

    internal fun parseInvoice(inv: JSONObject): GiftCardInvoice {
        val id = inv.getString("id")
        require(id.matches(Regex("[A-Za-z0-9_-]{6,80}")))
        val pay = inv.optJSONObject("payment")
        val orders = inv.getJSONArray("orders")
        return GiftCardInvoice(
            id = id,
            status = inv.field("status") ?: "unknown",
            paymentMethod = pay?.field("method"),
            paymentAddress = pay?.field("address"),
            paymentAmount = pay?.field("amount"),
            paymentCurrency = pay?.field("currency"),
            expiration = if (inv.isNull("expiration")) null else inv.getString("expiration"),
            orders = List(orders.length()) { index ->
                val order = orders.getJSONObject(index)
                val redemption = order.optJSONObject("redemption")?.let { red ->
                    GiftCardRedemption(red.field("code"), red.field("pin"), red.field("link"), red.field("instructions"))
                }
                GiftCardOrder(order.field("status") ?: "Status unavailable", redemption)
            },
        )
    }
}
