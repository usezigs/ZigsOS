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

private struct GiftCardProductItem: Decodable, Identifiable, Sendable {
    let id: String
    let name: String
    let country: String
    let currency: String
    let packages: [GiftCardPackageItem]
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
        else if let d = try? c.decodeIfPresent(Double.self, forKey: .amount) { amount = String(d) }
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
}

private struct GiftCardInvoiceResponse: Decodable, Sendable {
    let invoice: GiftCardInvoiceItem?
    let error: String?
}

private func copyText(_ value: String) {
    #if os(iOS)
    UIPasteboard.general.string = value
    #elseif os(macOS)
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(value, forType: .string)
    #endif
}

struct NativeSpendView: View {
    @State private var module: SpendModule = .cards

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Spend")
                    .font(.title2.weight(.semibold))
                Text("Virtual cards, Flexa in-store checkout, and white-label gift cards.")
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
            case .giftCards: SpendGiftCardsPanel()
            }
        }
    }
}

private struct SpendCardsPanel: View {
    @State private var flipped = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Button {
                ZigsHaptics.tick()
                withAnimation(.spring(response: 0.4, dampingFraction: 0.8)) { flipped.toggle() }
            } label: {
                VStack(alignment: .leading, spacing: 18) {
                    HStack {
                        Text("ZIGS VIRTUAL CARD")
                            .font(.caption.weight(.semibold))
                            .tracking(1.1)
                            .foregroundStyle(Color.signal)
                        Spacer()
                        Image(systemName: flipped ? "eye.slash" : "creditcard.fill")
                            .foregroundStyle(Color.inkMuted)
                    }
                    Text(flipped ? "Tap to return to card front" : "••••  ••••  ••••  4821")
                        .font(.title3.monospacedDigit().weight(.semibold))
                    Text("Funded privately from Shielded ZEC or Solana USDC · US prepaid program")
                        .font(.caption)
                        .foregroundStyle(Color.inkMuted)
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }
            .buttonStyle(.plain)

            VStack(alignment: .leading, spacing: 8) {
                SectionLabel(text: "Non-custodial prepaid cards")
                Text("Issue single-use or reloadable prepaid cards without linking your primary vault or bank account. Manage full card ordering from Zigs Web or Android while native iOS checkout completes.")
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
    @State private var privacyAccepted = false
    private let publishableKey = (Bundle.main.object(forInfoDictionaryKey: "FLEXA_PUBLISHABLE_KEY") as? String)?
        .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                SectionLabel(text: "Flexa · ZEC, SOL & USDC")
                Text("Pay in store with a live flexcode or online via QR without card numbers, pre-funded balances, or sharing private keys. Your device signs and broadcasts directly.")
                    .font(.subheadline)
                    .foregroundStyle(Color.inkMuted)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .modifier(SatinSurface())

            VStack(alignment: .leading, spacing: 10) {
                SectionLabel(text: "Privacy & settlement disclosure")
                Text("Flexa receives only a SHA-256 hash of your wallet ID, spendable balances, and the final broadcast tx signature. Paying with ZEC sends a shielded-to-transparent transfer to Flexa.")
                    .font(.caption)
                    .foregroundStyle(Color.inkMuted)
                Toggle("I understand Flexa's privacy & ZEC deshielding notice", isOn: $privacyAccepted)
                    .font(.subheadline)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .modifier(SatinSurface())

            VStack(alignment: .leading, spacing: 8) {
                SectionLabel(text: publishableKey.isEmpty ? "Flexa key required" : "Flexa Spend SDK ready")
                Text(publishableKey.isEmpty
                    ? "Set FLEXA_PUBLISHABLE_KEY in Info.plist and add the flexa-ios SwiftPM package (1.1.4+) to activate live in-store flexcodes."
                    : "Flexa publishable key detected. Ready for live non-custodial flexcode checkout.")
                    .font(.caption)
                    .foregroundStyle(Color.inkMuted)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .modifier(SatinSurface())
        }
    }
}

private struct SpendGiftCardsPanel: View {
    private let countries = ["US", "ES", "GB", "DE", "FR", "CA", "NL"]
    private let baseURL = "https://app.zigs.app"

    @State private var country = "US"
    @State private var query = ""
    @State private var loading = false
    @State private var configured = true
    @State private var products: [GiftCardProductItem] = []
    @State private var selected: GiftCardProductItem?
    @State private var selectedPackageId: String?
    @State private var customAmount = ""
    @State private var invoice: GiftCardInvoiceItem?
    @State private var error: String?
    @State private var copiedNote: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 10) {
                SectionLabel(text: "White-label gift cards · Shielded ZEC & Solana")
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(countries, id: \.self) { code in
                            Button(code) {
                                ZigsHaptics.tick()
                                country = code
                            }
                            .buttonStyle(.bordered)
                            .tint(country == code ? Color.signal : Color.inkMuted)
                        }
                    }
                }
                HStack(spacing: 8) {
                    TextField("Search brands (Amazon, Uber, Apple…)", text: $query)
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

            if let error {
                VStack(alignment: .leading, spacing: 6) {
                    SectionLabel(text: configured ? "Catalog status" : "Bitrefill key required")
                    Text(error).font(.subheadline)
                    if !configured {
                        Text("Configure BITREFILL_API_KEY (or BITREFILL_API_ID + BITREFILL_API_SECRET) on the Zigs Worker.")
                            .font(.caption)
                            .foregroundStyle(Color.inkMuted)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }

            if let product = selected {
                VStack(alignment: .leading, spacing: 10) {
                    SectionLabel(text: product.name)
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
                                }
                            }
                        }
                    } else {
                        TextField("Amount (\(product.currency))", text: $customAmount)
                            .textFieldStyle(.roundedBorder)
                    }
                    Button("Create anonymous invoice") {
                        ZigsHaptics.confirm()
                        Task { await createInvoice(for: product) }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(loading)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }

            if let inv = invoice {
                VStack(alignment: .leading, spacing: 10) {
                    SectionLabel(text: "Invoice · \(inv.status ?? "pending")")
                    Text("Settle anonymously from Shielded ZEC (NEAR Intents Swap) or Solana USDC. No email or Bitrefill account is sent.")
                        .font(.caption)
                        .foregroundStyle(Color.inkMuted)
                    if let amt = inv.payment?.amount {
                        Text("Amount: \(amt) \(inv.payment?.currency ?? "")")
                            .font(.subheadline.monospacedDigit())
                    }
                    if let addr = inv.payment?.address {
                        Text(addr)
                            .font(.caption.monospaced())
                            .textSelection(.enabled)
                        Button("Copy one-time address") {
                            ZigsHaptics.success()
                            copyText(addr)
                            copiedNote = "Address copied"
                        }
                        .buttonStyle(.bordered)
                    }
                    if let invId = inv.id {
                        Button("Check delivery") {
                            ZigsHaptics.tick()
                            Task { await refreshInvoice(id: invId) }
                        }
                        .buttonStyle(.bordered)
                        .disabled(loading)
                    }
                    if let red = inv.orders?.compactMap(\.redemption).first {
                        if let code = red.code {
                            Text("Code: \(code)").font(.subheadline.monospaced().weight(.semibold))
                            Button("Copy gift card code") {
                                ZigsHaptics.success()
                                copyText(code)
                                copiedNote = "Gift card code copied"
                            }
                            .buttonStyle(.borderedProminent)
                        }
                        if let pin = red.pin { Text("PIN: \(pin)").font(.caption.monospaced()) }
                        if let link = red.link { Text("Link: \(link)").font(.caption) }
                        if let info = red.instructions {
                            Text(info).font(.caption).foregroundStyle(Color.inkMuted)
                        }
                    }
                    if let copiedNote {
                        Text(copiedNote).font(.caption).foregroundStyle(Color.signal)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }

            if !products.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    SectionLabel(text: "Available brands (\(country))")
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 8)], spacing: 8) {
                        ForEach(products) { item in
                            Button(item.name) {
                                ZigsHaptics.tick()
                                selected = item
                                selectedPackageId = item.packages.first?.id
                                invoice = nil
                            }
                            .buttonStyle(.bordered)
                            .tint(selected?.id == item.id ? Color.signal : Color.inkMuted)
                        }
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(SatinSurface())
            }
        }
        .task(id: country) { await loadCatalog() }
    }

    private func loadCatalog() async {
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
            configured = (decoded.configured ?? (status != 503))
            if (200..<300).contains(status) {
                products = decoded.products ?? []
            } else {
                products = []
                error = decoded.error ?? "Gift card catalog unavailable."
            }
        } catch {
            self.error = "Unable to reach the gift card service."
        }
    }

    private func createInvoice(for product: GiftCardProductItem) async {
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
            if (200..<300).contains(status), let inv = decoded.invoice {
                invoice = inv
            } else {
                error = decoded.error ?? "Could not create gift card invoice."
            }
        } catch {
            self.error = "Unable to create gift card invoice."
        }
    }

    private func refreshInvoice(id: String) async {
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
            if (200..<300).contains(status), let inv = decoded.invoice {
                invoice = inv
            } else {
                error = decoded.error ?? "Could not check delivery status."
            }
        } catch {
            self.error = "Unable to check gift card delivery status."
        }
    }
}
