import SwiftUI

/// Only form presentation and bindings; creation remains in CreateSheet's original handler.
struct NativeCreationStepContent: View {
    let step: Int
    let from: GroupState?
    @Binding var nickname: String
    @Binding var walletName: String
    @Binding var n: Int
    @Binding var t: Int

    private var stepLabel: String {
        switch step {
        case 0: "IDENTITY"
        case 1: "APPROVAL RULE"
        case 2: "NETWORK"
        default: "REVIEW & LAUNCH"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            NativeStepRail(step: step + 1, total: 4, label: stepLabel)
            stepCard
        }
    }

    @ViewBuilder
    private var stepCard: some View {
        switch step {
        case 0:
            Card {
                NativeLiveVaultPreview(
                    name: walletName.trimmingCharacters(in: .whitespaces).isEmpty
                        ? (from?.name ?? "My Private Vault")
                        : walletName,
                    summary: "\(t) of \(n) approvals · \(from?.net.label ?? ZcashNetwork.testnet.label)"
                )
                Text("Your name").font(.nativeHeadline)
                TextField("Nickname shown to your signers", text: $nickname)
                    .accessibilityLabel("Your nickname")
                Text(from == nil ? "Wallet name" : "New wallet name").font(.nativeHeadline)
                TextField(from?.name ?? "Team treasury", text: $walletName)
                    .accessibilityLabel("Wallet name")
                Text("Use a short name everyone recognizes. Each wallet has its own address, signers and rule.")
                    .font(.nativeFootnote).foregroundStyle(Color.mist)
            }
        case 1:
            Card {
                Stepper("Signers: \(n)", value: $n, in: 2...7).onChange(of: n) { if t > n { t = n } }
                    .frame(minHeight: 48)
                Stepper("Approvals needed: \(t)", value: $t, in: 2...n).frame(minHeight: 48)
                NativeRuleDiagram(required: t, total: n)
                Text(ruleText(t, n)).font(.nativeSubheadline).foregroundStyle(Color.mist)
                Text("For independent control, each signer uses a separate device. Changing the rule later requires a new wallet and an approved transfer.")
                    .font(.nativeFootnote).foregroundStyle(Color.mist)
            }
        case 2:
            Card {
                if let from {
                    Badge(text: from.net.label)
                    Text("The replacement stays on the old wallet's network. Funds cannot move between networks.")
                        .font(.nativeSubheadline).foregroundStyle(Color.mist)
                    if from.isMainnet {
                        Text(ZcashNetwork.nativeLater)
                            .font(.nativeSubheadline).foregroundStyle(Color.bad)
                    }
                } else {
                    Badge(text: ZcashNetwork.testnet.label)
                    Text("Free test coins, for trying Zigs. \(ZcashNetwork.nativeLater)")
                        .font(.nativeSubheadline).foregroundStyle(Color.mist)
                }
            }
        default:
            Card {
                Detail(label: "Wallet name") { Text(walletName.trimmingCharacters(in: .whitespaces).isEmpty ? (from?.name ?? "Treasury") : walletName) }
                Detail(label: "Shared control") { Text("Any \(t) of \(n) signers must approve") }
                Detail(label: "Network") { Text(from?.net.label ?? ZcashNetwork.testnet.label) }
                NativeRuleDiagram(required: t, total: n)
                Text(from == nil
                    ? "You take seat 1. Share the private invite, compare the full safety number together, and keep each device open while it creates its share and checks the address."
                    : "The new signers join using a private invite. The new wallet gets a new address. Moving the funds needs the old wallet's approval rule.")
                    .font(.nativeSubheadline).foregroundStyle(Color.mist)
                Text("Recovery files are optional to continue after formation. Save each needed seat's file and keep its passphrase separately; losing enough shares can make funds inaccessible.")
                    .font(.nativeFootnote).foregroundStyle(Color.mist)
            }
        }
    }
}

private struct NativeStepRail: View {
    let step: Int
    let total: Int
    let label: String
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("0\(step) / 0\(total) · \(label)")
                .font(.system(size: 11, weight: .medium, design: .monospaced))
                .tracking(1.4)
                .foregroundStyle(Color.zigsMint)
            HStack(spacing: 6) {
                ForEach(1...total, id: \.self) { index in
                    Capsule()
                        .fill(index <= step
                            ? AnyShapeStyle(LinearGradient(colors: [Color.zigsLavender, Color.zigsMint], startPoint: .leading, endPoint: .trailing))
                            : AnyShapeStyle(Color.line))
                        .frame(height: 4)
                }
            }
        }
    }
}

private struct NativeLiveVaultPreview: View {
    let name: String
    let summary: String
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("LIVE VAULT PREVIEW")
                .font(.system(size: 9, weight: .medium, design: .monospaced))
                .tracking(1.4)
                .foregroundStyle(Color.zigsMint)
            Text(name).font(.title3.weight(.semibold)).foregroundStyle(Color.white)
            Text(summary).font(.caption).foregroundStyle(Color.mist)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(
                colors: [Color.zigsLavender.opacity(0.14), Color.zigsMint.opacity(0.08), Color(red: 0.05, green: 0.05, blue: 0.08)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            ),
            in: RoundedRectangle(cornerRadius: 16, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(LinearGradient(colors: [Color.zigsLavender.opacity(0.4), Color.zigsMint.opacity(0.35)], startPoint: .leading, endPoint: .trailing), lineWidth: 1)
        )
    }
}
