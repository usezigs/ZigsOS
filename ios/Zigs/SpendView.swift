import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

enum SpendModule: String, CaseIterable, Identifiable {
    case cards = "Cards"
    case flexa = "Flexa"
    case giftCards = "Gift cards"
    var id: String { rawValue }
    var symbol: String {
        switch self {
        case .cards: "creditcard"
        case .flexa: "qrcode"
        case .giftCards: "giftcard"
        }
    }
}

private struct GiftCardPackageItem: Decodable, Identifiable, Sendable {
    let id: String
    let value: String
    let price: String?

    enum CodingKeys: String, CodingKey { case id, value, price }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        if let s = try? c.decode(String.self, forKey: .value) { value = s }
        else if let d = try? c.decode(Double.self, forKey: .value) { value = String(d) }
        else { value = "" }
        if let s = try? c.decodeIfPresent(String.self, forKey: .price) { price = s }
        else if let d = try? c.decodeIfPresent(Double.self, forKey: .price) { price = String(d) }
        else { price = nil }
    }
}

private struct GiftCardRange: Decodable, Sendable {
    let minimum: Decimal?
    let maximum: Decimal?
    let step: Decimal?

    enum CodingKeys: String, CodingKey { case min, max, step }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        func decimal(_ key: CodingKeys) throws -> Decimal? {
            if let text = try? values.decode(String.self, forKey: key),
               let value = Decimal(string: text) { return value }
            return try values.decodeIfPresent(Decimal.self, forKey: key)
        }
        minimum = try decimal(.min)
        maximum = try decimal(.max)
        step = try decimal(.step)
    }

    func allows(_ amount: Decimal) -> Bool {
        if let minimum, amount < minimum { return false }
        if let maximum, amount > maximum { return false }
        guard let step else { return true }
        guard step > 0 else { return false }
        var increments = (amount - (minimum ?? 0)) / step
        var whole = Decimal()
        NSDecimalRound(&whole, &increments, 0, .plain)
        return increments == whole
    }
}

private struct GiftCardProductItem: Decodable, Identifiable, Sendable {
    let id: String
    let name: String
    let country: String
    let currency: String
    let packages: [GiftCardPackageItem]
    let inStock: Bool?
    let range: GiftCardRange?
}

private struct GiftCardCatalogResponse: Decodable, Sendable {
    let configured: Bool?
    let products: [GiftCardProductItem]?
    let error: String?
}

private struct GiftCardPaymentInfo: Decodable, Sendable {
    let method: String?
    let address: String?
    let amount: String?
    let currency: String?

    enum CodingKeys: String, CodingKey { case method, address, amount, currency }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        method = try c.decodeIfPresent(String.self, forKey: .method)
        address = try c.decodeIfPresent(String.self, forKey: .address)
        currency = try c.decodeIfPresent(String.self, forKey: .currency)
        if let s = try? c.decodeIfPresent(String.self, forKey: .amount) { amount = s }
        else if let d = try? c.decode(Decimal.self, forKey: .amount) { amount = NSDecimalNumber(decimal: d).stringValue }
        else { amount = nil }
    }
}

private struct GiftCardRedemptionInfo: Decodable, Sendable {
    let code: String?
    let pin: String?
    let link: String?
    let instructions: String?
}

private struct GiftCardOrderItem: Decodable, Sendable {
    let id: String?
    let status: String?
    let redemption: GiftCardRedemptionInfo?
}

private struct GiftCardInvoiceItem: Decodable, Sendable {
    let id: String?
    let status: String?
    let payment: GiftCardPaymentInfo?
    let orders: [GiftCardOrderItem]?
    let expiration: String?

    var valid: Bool {
        id?.range(of: "^[A-Za-z0-9_-]{6,80}$", options: .regularExpression) != nil && orders != nil
    }

    var statusLabel: String {
        switch status {
        case "unpaid": "Awaiting payment"
        case "payment_detected": "Payment detected · awaiting confirmation"
        case "payment_confirmed": "Payment confirmed"
        case "pending": "Preparing your gift card"
        case "complete": "Order complete"
        case "blocked": "Invoice blocked"
        case "denied": "Payment rejected"
        case "payment_error": "Payment issue"
        case "expired": "Invoice expired"
        default: "Status unavailable"
        }
    }

    // A Solana address must decode to exactly 32 bytes, including leading zeros.
    private func isSolanaAddress(_ address: String) -> Bool {
        guard (32...44).contains(address.utf8.count) else { return false }
        let alphabet = Array("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".utf8)
        var bytes = [Int]()
        for character in address.utf8 {
            guard var carry = alphabet.firstIndex(of: character) else { return false }
            for index in bytes.indices {
                carry += 58 * bytes[index]
                bytes[index] = carry % 256
                carry /= 256
            }
            if carry > 0 { bytes.append(carry) }
        }
        return bytes.count + address.prefix(while: { $0 == "1" }).count == 32
    }

    var payable: Bool {
        guard status == "unpaid", payment?.method == "usdc_solana", payment?.currency == "USDC",
              let address = payment?.address, isSolanaAddress(address),
              let amount = payment?.amount, amount.range(of: "^[0-9]+([.][0-9]{1,6})?$", options: .regularExpression) != nil,
              let value = Decimal(string: amount), value > 0,
              let orders, !orders.isEmpty, orders.allSatisfy({ $0.status == "created" && $0.redemption == nil })
        else { return false }
        return (deadline ?? .distantPast) > Date()
    }

    var deadline: Date? {
        guard let expiration else { return nil }
        let iso = ISO8601DateFormatter()
        if let date = iso.date(from: expiration) { return date }
        iso.formatOptions.insert(.withFractionalSeconds)
        return iso.date(from: expiration)
    }
}

private struct GiftCardInvoiceResponse: Decodable, Sendable {
    let invoice: GiftCardInvoiceItem?
    let error: String?
}

struct NativeSpendView: View {
    @State private var module: SpendModule = .cards
    @State private var invoice: GiftCardInvoiceItem?

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Spend")
                    .font(.title2.weight(.semibold))
                Text("Choose how to spend.")
                    .font(.subheadline)
                    .foregroundStyle(Color.inkMuted)
            }

            Picker("Spend option", selection: $module) {
                ForEach(SpendModule.allCases) { item in
                    Label(item.rawValue, systemImage: item.symbol).tag(item)
                }
            }
            .pickerStyle(.segmented)
            .onChange(of: module) { _, _ in ZigsHaptics.tick() }

            switch module {
            case .cards: SpendCardsPanel()
            case .flexa: SpendFlexaPanel()
            case .giftCards: SpendGiftCardsPanel(invoice: $invoice)
            }
        }
    }
}

private struct SpendCardsPanel: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var flipped = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Button {
                ZigsHaptics.tick()
                withAnimation(reduceMotion ? nil : Instrument.motion) { flipped.toggle() }
            } label: {
                VStack(alignment: .leading, spacing: 18) {
                    HStack {
                        Text("EXAMPLE · ZIGS VIRTUAL CARD")
                            .font(.caption.weight(.semibold))
                            .tracking(1.1)
                            .foregroundStyle(Color.signal)
                        Spacer()
                        Image(systemName: flipped ? "arrow.uturn.backward" : "creditcard.fill")
                            .foregroundStyle(Color.inkMuted)
                            .accessibilityHidden(true)
                    }
                    Text(flipped ? "U.S. prepaid card" : "••••  ••••  ••••  4821")
                        .font(.title3.monospacedDigit().weight(.semibold))
                    Text("Ordering unavailable here")
                        .font(.caption)
                        .foregroundStyle(Color.inkMuted)
                    if flipped {
                        Text("Funding and payment are separate approvals. The card account uses public USDC on Solana.")
                            .font(.subheadline)
                    }
                    Text(flipped ? "Show example front" : "Show how funding works")
                        .font(.subheadline.weight(.medium))
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(flipped ? "Show example front" : "Show how funding works")
            .accessibilityValue(flipped
                ? "Example back. Ordering unavailable here. Funding and payment are separate approvals using public USDC on Solana."
                : "Example front. Ordering unavailable here.")

            VStack(alignment: .leading, spacing: 8) {
                SectionLabel(text: "Where to order")
                Text("Check Cards in Zigs on the web or Android for availability. Confirm the merchant processes payments in the U.S. before ordering.")
                    .font(.subheadline)
                    .foregroundStyle(Color.inkMuted)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .modifier(SatinSurface())
        }
    }
}

private struct SpendFlexaPanel: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionLabel(text: "Flexa · ZEC, SOL & USDC")
            Text("For in-store checkout, use Zigs on Android or Seeker with Flexa enabled.")
            Text("Have the required signing devices ready before checkout expires.")
            Text("ZEC payments reveal the amount and Flexa’s transparent address on chain. Public SOL and USDC transfers also show the sending address.")
                .font(.subheadline)
                .foregroundStyle(Color.inkMuted)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(SatinSurface())
    }
}

private struct SpendGiftCardsPanel: View {
    private let countries = ["US", "ES", "GB", "DE", "FR", "CA", "NL"]
    private func regionName(_ code: String) -> String {
        Locale.current.localizedString(forRegionCode: code) ?? code
    }
    private let baseURL = "https://app.zigs.app"

    @State private var country = "US"
    @State private var query = ""
    @State private var loading = false
    @State private var loaded = false
    @State private var products: [GiftCardProductItem] = []
    @State private var selected: GiftCardProductItem?
    @State private var selectedPackageId: String?
    @State private var customAmount = ""
    @Binding var invoice: GiftCardInvoiceItem?
    @Environment(\.scenePhase) private var phase
    @State private var stale = true
    @State private var revealed: Int?
    @State private var closing = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if invoice == nil {
                VStack(alignment: .leading, spacing: 10) {
                    SectionLabel(text: "Gift cards · USDC on Solana")
                    Text("Choose where the card will be redeemed. Cards may only work in that country.")
                        .font(.subheadline)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(countries, id: \.self) { code in
                                Button(regionName(code)) {
                                    guard country != code else { return }
                                    ZigsHaptics.tick()
                                    selected = nil
                                    products = []
                                    country = code
                                }
                                .buttonStyle(.bordered)
                                .tint(country == code ? Color.signal : Color.inkMuted)
                                .accessibilityAddTraits(country == code ? .isSelected : [])
                            }
                        }
                    }
                    HStack(spacing: 8) {
                        TextField("Search brands", text: $query)
                            .textFieldStyle(.roundedBorder)
                        Button("Search") {
                            ZigsHaptics.tick()
                            Task { await loadCatalog() }
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(loading)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
                .disabled(loading)
            }
            if loading {
                if invoice != nil { ProgressView("Checking delivery…") }
                else if selected != nil { ProgressView("Creating invoice…") }
                else { ProgressView("Loading brands…") }
            }
            if loaded && products.isEmpty && error == nil && !loading && invoice == nil {
                Text("No brands found. Try another name or country.")
            }

            if let error {
                VStack(alignment: .leading, spacing: 6) {
                    SectionLabel(text: "Gift cards")
                    Text(error).font(.subheadline)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }

            if invoice == nil, let product = selected {
                VStack(alignment: .leading, spacing: 10) {
                    SectionLabel(text: product.name)
                    Text("Redemption country · \(regionName(country))").font(.subheadline)
                    if !product.packages.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(product.packages) { pkg in
                                    Button("\(pkg.value) \(product.currency)") {
                                        ZigsHaptics.tick()
                                        selectedPackageId = pkg.id
                                        customAmount = ""
                                    }
                                    .buttonStyle(.bordered)
                                    .tint(selectedPackageId == pkg.id ? Color.signal : Color.inkMuted)
                                    .accessibilityAddTraits(selectedPackageId == pkg.id ? .isSelected : [])
                                }
                            }
                        }
                    } else {
                        Text("Amount (\(product.currency))").font(.caption)
                        TextField("Amount (\(product.currency))", text: $customAmount)
                            .textFieldStyle(.roundedBorder)
                        if let range = product.range {
                            let limits = [
                                range.minimum.map { "Minimum \($0)" },
                                range.maximum.map { "Maximum \($0)" },
                                range.step.map { "Increments of \($0)" }
                            ].compactMap { $0 }
                            Text(limits.joined(separator: " · ")).font(.caption)
                        }
                    }
                    Text("Bitrefill receives your selection. Creating an invoice sends no money.").font(.caption)
                    Button(invoiceButtonLabel(for: product)) {
                        ZigsHaptics.select()
                        Task { await createInvoice(for: product) }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(!validAmount)
                }
                .disabled(loading)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }

            if let inv = invoice {
                VStack(alignment: .leading, spacing: 10) {
                    SectionLabel(text: stale ? "Last known · " + inv.statusLabel : inv.statusLabel)
                    if stale || (inv.status == "unpaid" && !inv.payable) {
                        Text("Check delivery before paying. Use only a verified invoice with a current deadline.")
                    }
                    if let deadline = inv.expiration { Text("Payment deadline: \(deadline)") }
                    if let amt = inv.payment?.amount {
                        Text("Amount: \(amt) \(inv.payment?.currency ?? "")")
                            .font(.subheadline.monospacedDigit())
                    }
                    if !stale, !loading, phase == .active, inv.payable, let addr = inv.payment?.address {
                        Text("Public USDC transfer on Solana. If you already paid, check delivery first.")
                        Text(addr)
                            .font(.caption.monospaced())
                            .textSelection(.enabled)
                        CopyButton(text: addr, label: "Copy one-time address", sensitive: true)
                            .buttonStyle(.bordered)
                            .task(id: inv.expiration) {
                                guard let deadline = inv.deadline else { return }
                                while deadline > Date() {
                                    let wait = max(0, min(86400, deadline.timeIntervalSinceNow))
                                    do { try await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)) }
                                    catch { return }
                                }
                                if !Task.isCancelled { stale = true }
                            }
                    }
                    if let invId = inv.id {
                        Button("Check delivery") {
                            ZigsHaptics.tick()
                            Task { await refreshInvoice(id: invId) }
                        }
                        .buttonStyle(.bordered)
                        .disabled(loading)
                    }
                    ForEach(Array((inv.orders ?? []).enumerated()), id: \.offset) { index, order in
                        Text("Item \(index + 1) · \(order.status ?? "Status unavailable")")
                        if let red = order.redemption {
                            Button(revealed == index ? "Hide details" : "Show redemption details") {
                                revealed = revealed == index ? nil : index
                            }
                            if revealed == index && phase == .active {
                                redemptionDetails(red)
                            }
                        }
                    }
                    Button("Close invoice", role: .destructive) { closing = true }
                        .disabled(loading)
                        .confirmationDialog("Save your codes privately first. Closing removes the invoice from view and keeps the order active.",
                                            isPresented: $closing, titleVisibility: .visible) {
                            Button("Close invoice", role: .destructive) {
                                invoice = nil
                                revealed = nil
                                error = nil
                            }
                        }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }

            if invoice == nil && !products.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    SectionLabel(text: "Available brands · \(regionName(country))")
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 8)], spacing: 8) {
                        ForEach(products) { item in
                            Button(item.inStock == false ? item.name + " · Sold out" : item.name) {
                                ZigsHaptics.tick()
                                selected = item
                                selectedPackageId = nil
                                customAmount = ""
                                error = nil
                            }
                            .buttonStyle(.bordered)
                            .disabled(loading || item.inStock == false)
                            .tint(selected?.id == item.id ? Color.signal : Color.inkMuted)
                        }
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }
        }
        .task(id: invoice == nil ? country : "") {
            if invoice == nil { await loadCatalog() }
        }
        .onChange(of: phase) { _, phase in
            if phase != .active { revealed = nil; stale = true }
        }
    }

    private func invoiceButtonLabel(for product: GiftCardProductItem) -> String {
        let amount = product.packages.first { $0.id == selectedPackageId }?.value ?? customAmount
        guard validAmount else { return "Create invoice" }
        return "Create invoice · \(amount) \(product.currency) · \(regionName(country))"
    }

    private var validAmount: Bool {
        if let selected, !selected.packages.isEmpty {
            return selected.packages.contains { $0.id == selectedPackageId && !$0.id.isEmpty && !$0.value.isEmpty }
        }
        guard customAmount.range(of: "^[0-9]+([.][0-9]+)?$", options: .regularExpression) != nil,
              let value = Decimal(string: customAmount), value > 0,
              let number = Double(customAmount), number.isFinite,
              Decimal(string: String(number)) == value else { return false }
        return selected?.range?.allows(value) ?? true
    }

    @ViewBuilder
    private func redemptionDetails(_ red: GiftCardRedemptionInfo) -> some View {
        Text("Anyone with these details may use this card. Other apps may read the clipboard before the copy expires in two minutes.").font(.caption)
        if let code = red.code {
            Text("Code: \(code)").font(.subheadline.monospaced().weight(.semibold))
            CopyButton(text: code, label: "Copy gift card code", sensitive: true)
        }
        if let pin = red.pin { Text("PIN: \(pin)").font(.caption.monospaced()) }
        if let link = red.link {
            if let url = URL(string: link), url.scheme?.lowercased() == "https",
               let host = url.host, !host.isEmpty, url.user == nil, url.password == nil {
                Text("Redemption site · \(host)").font(.subheadline)
                Text(verbatim: link).font(.caption).textSelection(.enabled)
                CopyButton(text: link, label: "Copy redemption link", sensitive: true)
            } else {
                Text("Redemption link unavailable. Check delivery again.").font(.caption)
            }
        }
        if let info = red.instructions { Text(info).font(.caption) }
    }

    private func loadCatalog() async {
        guard !loading, invoice == nil else { return }
        selected = nil
        products = []
        loading = true
        error = nil
        defer { loading = false }
        var comps = URLComponents(string: "\(baseURL)/api/giftcards/products")
        comps?.queryItems = [
            URLQueryItem(name: "country", value: country),
            URLQueryItem(name: "q", value: query),
            URLQueryItem(name: "limit", value: "24"),
        ]
        guard let url = comps?.url else { return }
        var req = URLRequest(url: url)
        req.setValue("mobile", forHTTPHeaderField: "X-Zigs-Client")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, res) = try await URLSession.shared.data(for: req)
            let status = (res as? HTTPURLResponse)?.statusCode ?? 0
            let decoded = try JSONDecoder().decode(GiftCardCatalogResponse.self, from: data)
            loaded = true
            if decoded.configured == false {
                error = "Gift cards are unavailable right now."
            } else if (200..<300).contains(status), let catalog = decoded.products {
                products = catalog
            } else {
                products = []
                error = "Could not load brands. Search again."
            }
        } catch {
            self.error = "Unable to reach the gift card service."
        }
    }

    private func createInvoice(for product: GiftCardProductItem) async {
        guard !loading, invoice == nil, selected?.id == product.id, validAmount else { return }
        loading = true
        error = nil
        defer { loading = false }
        guard let url = URL(string: "\(baseURL)/api/giftcards/invoices") else { return }
        var payload: [String: Any] = [
            "product_id": product.id,
            "payment_method": "usdc_solana",
        ]
        if let pkg = selectedPackageId, !pkg.isEmpty { payload["package_id"] = pkg }
        else if let val = Double(customAmount), val > 0 { payload["value"] = val }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("mobile", forHTTPHeaderField: "X-Zigs-Client")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        do {
            let (data, res) = try await URLSession.shared.data(for: req)
            let status = (res as? HTTPURLResponse)?.statusCode ?? 0
            let decoded = try JSONDecoder().decode(GiftCardInvoiceResponse.self, from: data)
            if (200..<300).contains(status), let inv = decoded.invoice, inv.valid {
                selected = nil
                stale = phase != .active
                invoice = inv
            } else {
                error = "Could not verify the invoice. Check your selection and try again."
            }
        } catch {
            self.error = "Unable to create gift card invoice."
        }
    }

    private func refreshInvoice(id: String) async {
        guard !loading, invoice?.id == id else { return }
        stale = true
        revealed = nil
        loading = true
        error = nil
        defer { loading = false }
        let enc = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        guard let url = URL(string: "\(baseURL)/api/giftcards/invoices/\(enc)") else { return }
        var req = URLRequest(url: url)
        req.setValue("mobile", forHTTPHeaderField: "X-Zigs-Client")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, res) = try await URLSession.shared.data(for: req)
            let status = (res as? HTTPURLResponse)?.statusCode ?? 0
            let decoded = try JSONDecoder().decode(GiftCardInvoiceResponse.self, from: data)
            if (200..<300).contains(status), let inv = decoded.invoice, inv.valid, inv.id == id {
                stale = phase != .active
                invoice = inv
            } else {
                error = "Showing the last invoice. Check delivery again before paying."
            }
        } catch {
            self.error = "Showing the last invoice. Check delivery again before paying."
        }
    }
}
