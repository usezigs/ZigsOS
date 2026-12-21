import SwiftUI

/// What a message row shows besides its text.
struct BubbleInfo {
    let name: String
    let mine: Bool
    let trust: Chat.Trust
}

private let trustLabels: [Chat.Trust: String] = [
    .no: "Not verified", .changed: "Key changed. Not verified.",
    .unknown: "Unknown sender. Not verified.",
]

struct Bubble: View {
    let m: ChatMessage
    let info: BubbleInfo

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if info.mine { Spacer(minLength: 36) }
            if !info.mine {
                Avatar(text: initials(info.name), mine: false, size: 30)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: info.name).font(.nativeCaption.weight(.semibold))
                    .fixedSize(horizontal: false, vertical: true)
                Text(when(m.at)).font(.nativeCaption).foregroundStyle(Color.mist)
                if info.trust == .yes {
                    Text("Device signature matches · Identity unverified")
                        .font(.nativeCaption).foregroundStyle(Color.good)
                }
                if let label = trustLabels[info.trust] { Badge(text: label, kind: .bad) }
                Text(verbatim: m.text).font(.nativeSubheadline).textSelection(.enabled)
            }
            .padding(.horizontal, 12).padding(.vertical, 9)
            .background(
                info.mine ? Color.zigsMint.opacity(0.16) : Color.primary.opacity(0.06),
                in: RoundedRectangle(cornerRadius: 16, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(info.mine ? Color.zigsMint.opacity(0.35) : Color.line, lineWidth: 1)
            )
            if !info.mine { Spacer(minLength: 36) }
        }
    }
}

/// A payment event of the wallet thread. A tap opens the payment.
private struct EventRow: View {
    let sid: String
    let text: String
    let at: Int
    let unread: Int

    var body: some View {
        NavigationLink { SessionView(sid: sid) } label: {
            HStack(spacing: 8) {
                Image(systemName: "arrow.up.right").font(.nativeCaption).foregroundStyle(Color.mist)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: text).font(.nativeSubheadline).foregroundStyle(Color.primary)
                        .multilineTextAlignment(.leading)
                    Text(when(at)).font(.nativeCaption).foregroundStyle(Color.mist)
                }
                Spacer()
                if unread > 0 { Badge(text: "\(unread) new", kind: .info) }
            }
            .padding(10)
            .background(Color.white.opacity(0.04), in: RoundedRectangle(cornerRadius: 10))
        }
    }
}

/// The log follows new messages while the reader is at the end.
/// Only the log redraws when messages change: the composer is a sibling with its
/// own state, so a draft and the keyboard stay.
struct MessageLog: View {
    var empty = "No messages yet."
    let items: [LogItem]
    let info: (ChatMessage) -> BubbleInfo
    @State private var windowStart: Int?
    @State private var firstVisible: String?
    @State private var following = true

    var body: some View {
        let start = min(windowStart ?? max(0, items.count - 100), max(0, items.count - 1))
        ScrollViewReader { proxy in
            VStack(alignment: .leading, spacing: 8) {
                if let latest = items.last {
                    Text("Showing \(start + 1)–\(items.count) of \(items.count) loaded")
                        .font(.nativeCaption).foregroundStyle(Color.mist)
                    if start > 0 {
                        Button("Show earlier messages") { windowStart = max(0, start - 100) }
                    }
                    if !following {
                        Button("Jump to latest") { proxy.scrollTo(latest.id, anchor: .bottom) }
                    }
                } else {
                    Text(empty).font(.nativeSubheadline).foregroundStyle(Color.mist)
                }
                if !items.isEmpty {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 14) {
                            ForEach(items.dropFirst(start)) { item in row(item) }
                            Color.clear.frame(height: 1)
                                .onAppear { following = true }
                                .onDisappear {
                                    following = false
                                    if windowStart == nil { windowStart = start }
                                }
                        }
                        .scrollTargetLayout()
                    }
                    .frame(maxHeight: 380)
                    .defaultScrollAnchor(.bottom)
                    .scrollPosition(id: $firstVisible, anchor: .top)
                    .scrollDismissesKeyboard(.interactively)
                    .onChange(of: items.last?.id) { _, id in
                        if following, let id { proxy.scrollTo(id, anchor: .bottom) }
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .modifier(InsetSurface())
        .accessibilityLabel("Messages")
    }

    @ViewBuilder private func row(_ item: LogItem) -> some View {
        switch item {
        case .message(let m): Bubble(m: m, info: info(m))
        case .event(_, let at, let sid, let text, let unread):
            EventRow(sid: sid, text: text, at: at, unread: unread)
        }
    }
}

/// The box to write a message. The text field is never disabled, so a refresh of the page cannot
/// close the keyboard. A reason why sending is off disables the button only.
struct Composer: View {
    @Environment(GroupModel.self) private var model
    let placeholder: String
    let why: String?
    var seats: [Int] = []
    let send: @MainActor (String, Int?) async throws -> Void
    @State private var text = ""
    @State private var seat: Int?
    @State private var sending = false

    private var chosen: Int? { seat.flatMap { seats.contains($0) ? $0 : nil } ?? seats.first }

    var body: some View {
        let checked = Chat.checkText(text)
        VStack(alignment: .leading, spacing: 8) {
            if let why { Text(why).font(.nativeCaption).foregroundStyle(Color.mist) }
            if seats.count > 1 {
                Picker("Send as", selection: Binding(get: { chosen ?? 0 }, set: { seat = $0 })) {
                    ForEach(seats, id: \.self) { Text("Seat \($0)").tag($0) }
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField(placeholder, text: $text, axis: .vertical)
                    .lineLimit(1...5)
                    .textFieldStyle(.plain)
                    .onSubmit(submit)
                    .padding(10)
                    .modifier(InsetSurface())
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.line))
                Button("Send", systemImage: "arrow.up", action: submit)
                    .labelStyle(.iconOnly)
                    .primaryButton()
                    .disabled(why != nil || sending || !isSendable(checked))
            }
            if case .failure(let e) = checked, !text.trimmingCharacters(in: .whitespaces).isEmpty {
                Text(e.message).font(.nativeCaption).foregroundStyle(Color.bad)
            }
        }
    }

    private func isSendable(_ r: Result<String, ZigsError>) -> Bool {
        if case .success = r { return true }
        return false
    }

    private func submit() {
        guard why == nil, !sending, case .success(let body) = Chat.checkText(text) else { return }
        ZigsHaptics.tick()
        let draft = text, who = chosen
        sending = true
        Task {
            do {
                try await send(body, who)
                if text == draft { text = "" }
            } catch {
                model.banner = error.localizedDescription
            }
            sending = false
        }
    }
}

/// Reports the thread that a screen shows, so its new messages count as read.
private struct Viewing: ViewModifier {
    @Environment(GroupModel.self) private var model
    let ns: String
    let thread: String

    func body(content: Content) -> some View {
        content
            .onAppear { model.viewThread(ns, thread, on: true) }
            .onDisappear { model.viewThread(ns, thread, on: false) }
    }
}

extension View {
    func viewing(_ ns: String, _ thread: String) -> some View {
        modifier(Viewing(ns: ns, thread: thread))
    }
}

// MARK: Wallet room

private let roomFine = "Signers, and anyone else who has the invite link, can read these messages. "
    + "The server stores encrypted copies and can see timing, message sizes and connecting IP addresses."

/// A thread of the open wallet. The log shows once the room has loaded.
struct WalletThread: View {
    @Environment(GroupModel.self) private var model
    let thread: String
    let empty: String

    var body: some View {
        if let gid = model.gid {
            if model.roomLoaded {
                MessageLog(empty: empty, items: model.walletLog(thread)) { m in
                    BubbleInfo(name: model.senderName(m.seat),
                               mine: model.localSeats.contains(m.seat), trust: model.roomTrust(m))
                }
            }
            if thread != "wallet" {
                Text("Anyone with the wallet invite can read this discussion. "
                    + "Messages here stay separate from the payment memo sent to the recipient.")
                    .font(.nativeCaption)
            }
            Composer(placeholder: "Message to this wallet", why: model.roomWhy,
                     seats: model.sendSeats) { text, seat in
                try await model.sendRoomMessage(text, thread: thread, seat: seat ?? 0)
            }
            .viewing(gid, thread)
        }
    }
}

/// The wallet thread, as a tab of the wallet and on the setup page.
struct MessagesTab: View {
    @Environment(GroupModel.self) private var model

    var body: some View {
        let changed = model.changedSigners
        Card {
            Text("Messages").font(.nativeHeadline)
            if !changed.isEmpty {
                let seats = changed.map { "seat \($0)" }.joined(separator: ", ")
                Text("Signing key changed: \(seats). Their messages are not verified.")
                    .font(.nativeSubheadline).foregroundStyle(Color.bad)
            }
            WalletThread(thread: "wallet", empty: roomFine)
            Text(roomFine).font(.nativeCaption).foregroundStyle(Color.mist)
        }
    }
}

/// The thread of one payment, under the payment's steps.
struct Discussion: View {
    let sid: String

    var body: some View {
        Card {
            Text("Discussion").font(.nativeHeadline)
            WalletThread(thread: "pay:" + sid, empty: "No messages about this payment yet.")
        }
    }
}

// MARK: Direct chats

private struct ChatRow: View {
    @Environment(GroupModel.self) private var model
    let cid: String

    var body: some View {
        let name = model.contactName(cid), n = model.unread(cid)
        HStack(spacing: 12) {
            Avatar(text: initials(model.contactId(cid) == nil ? "" : name), size: 40)
            VStack(alignment: .leading, spacing: 3) {
                Text(name).font(.nativeHeadline).foregroundStyle(Color.primary)
                Text("Direct chat · group server").font(.nativeCaption).foregroundStyle(Color.mist)
            }
            Spacer()
            if n > 0 { Badge(text: "\(n) new", kind: .info) }
            Image(systemName: "chevron.right").font(.nativeCaption).foregroundStyle(Color.mist)
        }
        .padding(14)
        .contentShape(Rectangle())
    }
}

/// The chats on the home screen, with the button for a new one.
struct ChatsCard: View {
    @Environment(GroupModel.self) private var model
    let newChat: () -> Void

    var body: some View {
        let list = model.chat.book.list
        let ids = list.keys.sorted { (list[$0]?.at ?? 0, $0) < (list[$1]?.at ?? 0, $1) }
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Chats").font(.nativeHeadline)
                Spacer()
                Button("New chat", action: newChat).font(.nativeSubheadline)
            }
            .padding(14)
            if ids.isEmpty {
                InstrumentEmptyState(symbol: "bubble.left.and.bubble.right", title: "Start a private conversation",
                    detail: "Create a contact link and share it with one person who uses Zigs.").padding(16)
            }
            ForEach(ids, id: \.self) { cid in
                Divider().overlay(Color.line)
                NavigationLink(value: Chat.route(cid)) { ChatRow(cid: cid) }
            }
        }
        .modifier(SatinSurface())
    }
}

private struct ChatNamePreview: View {
    let name: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(name.isEmpty ? "Your contact sees a default label" : "Your contact sees in Zigs")
            if !name.isEmpty { Text(verbatim: String(name.prefix(40))).fontWeight(.medium) }
            if name.count > 40 { Text("The full name is shared. Zigs displays the first 40 characters.") }
            Text("This nickname is shared. It does not verify your identity.")
                .foregroundStyle(Color.mist)
        }
        .font(.nativeCaption)
    }
}

/// A contact link waits here until the person taps "Join chat".
struct JoinChatCard: View {
    @Environment(GroupModel.self) private var model
    let cid: String
    @State private var joining = false

    var body: some View {
        @Bindable var model = model
        Card(highlight: true) {
            Text("Join a chat").font(.title3.weight(.semibold))
            Text("Someone sent you a contact link. A chat holds two people. "
                 + "Your contact sees the name below.")
                .font(.nativeSubheadline).foregroundStyle(Color.mist)
            TextField("Any nickname · shown to your contact", text: $model.name)
                .textFieldStyle(.roundedBorder)
                .disabled(joining)
            ChatNamePreview(name: model.name)
            HStack {
                Button("Cancel") { model.declineChat(cid) }.buttonStyle(InstrumentButtonStyle())
                    .controlSize(.large).disabled(joining)
                Button(joining ? "Joining the chat…" : "Join chat", action: join)
                    .primaryButton().disabled(joining)
            }
        }
    }

    private func join() {
        joining = true
        Task {
            do { try await model.joinChat(cid) } catch { model.banner = error.localizedDescription }
            joining = false
        }
    }
}

struct NewChatSheet: View {
    @Environment(GroupModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var working = false

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            Form {
                Section("Your name") {
                    TextField("Any nickname · shown to your contact", text: $model.name)
                        .disabled(working)
                    ChatNamePreview(name: model.name)
                }
                Section {
                    Text("You get a contact link. Send it to one person. Then the two of you "
                         + "can write to each other.")
                        .font(.nativeFootnote).foregroundStyle(Color.mist)
                }
            }
            .instrumentScreen().nativeSheetSizing()
            .navigationTitle("New chat")
            .interactiveDismissDisabled(working)
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(working)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(working ? "Creating…" : "Create", action: create).disabled(working)
                }
            }
        }
    }

    private func create() {
        guard !working else { return }
        working = true
        Task {
            do {
                _ = try await model.createChat()
                dismiss()
            } catch {
                model.banner = error.localizedDescription
            }
            working = false
        }
    }
}

private let chatFine = "Your contact, and anyone else who has the contact link, can read these "
    + "messages. Keep the link private. The server stores encrypted copies. It sees when you "
    + "write, and that your two devices use this chat."

struct InvitationLinkReview: View {
    let link: String

    var body: some View {
        DisclosureGroup("Inspect full invitation link") {
            Text(verbatim: link)
                .font(.nativeCaption.monospaced())
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
                .privacySensitive()
        }
    }
}

/// The contact link, until the contact has joined.
private struct ChatInviteCard: View {
    @Environment(GroupModel.self) private var model
    let cid: String
    @State private var showQR = false

    var body: some View {
        let link = model.chatLink(cid)
        Card(highlight: true) {
            Text("Invite your contact").font(.title3.weight(.semibold))
            Text("Send this link to one person through a private channel. Until they open it, "
                 + "anyone who has the link can join the chat.")
                .font(.nativeSubheadline).foregroundStyle(Color.mist)
            InvitationLinkReview(link: link)
            HStack {
                ShareLink(item: model.chatInvite(link)) {
                    Label("Share", systemImage: "square.and.arrow.up")
                }.primaryButton()
                CopyButton(text: link, label: "Copy link").buttonStyle(InstrumentButtonStyle())
                    .controlSize(.large)
            }
            DisclosureGroup("Show QR code", isExpanded: $showQR) {
                Text("Waiting for a contact. Anyone who scans this code can join and read the chat.")
                    .font(.nativeCaption)
                QRCode(text: link, purpose: "Chat invitation QR code. You can also copy the link.").frame(maxWidth: 240).frame(maxWidth: .infinity)
            }
            .font(.nativeSubheadline)
        }
    }
}

struct ChatScreen: View {
    @Environment(GroupModel.self) private var model
    let cid: String
    @State private var leaving = false
    @State private var showingDetails = false
    @Environment(\.nativeHome) private var home

    var body: some View {
        if model.chat.book.list[cid] == nil {
            ContentUnavailableView {
                Label("Chat unavailable", systemImage: "bubble.left")
            } description: {
                Text("This device no longer has access to this conversation or its history.")
            } actions: {
                Button("Back to chats") { model.path = [] }
            }
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if model.chat.members[cid] != nil && model.contactId(cid) == nil {
                        ChatInviteCard(cid: cid)
                    }
                    Button("Contact and privacy") { showingDetails = true }
                    conversation
                    Button("Leave chat", role: .destructive) { leaving = true }
                        .font(.nativeSubheadline)
                }
                .padding(16)
            }
            .instrumentScreen()
            .safeAreaInset(edge: .top, spacing: 0) {
                if model.gid != nil {
                    NativeWalletHeader(name: model.state.name, network: model.state.net.label,
                        rule: "\(model.state.t) of \(model.state.n) approvals",
                        seed: model.addressHidden ? nil : model.state.wallet?.str("address"), home: home)
                }
            }
            .navigationTitle(model.contactName(cid))
            .inlineTitle()
            .sheet(isPresented: $showingDetails) { contactDetails }
            .confirmationDialog("Leave this chat?", isPresented: $leaving,
                                titleVisibility: .visible) {
                Button("Leave chat", role: .destructive) { leave() }
            } message: {
                Text(leaveText)
            }
            .viewing(cid, "dm")
            .modifier(Banners())
        }
    }

    private var leaveText: String {
        "This \(deviceName) will lose access to the chat and its history. "
            + "Encrypted messages stay on the relay. Leaving does not remove your contact’s access."
            + (model.contactId(cid) == nil ? "" : " You cannot join this chat again.")
    }

    private var contactDetails: some View {
        NavigationStack {
            Form {
                Section("Contact nickname") {
                    Text(verbatim: model.contactName(cid)).textSelection(.enabled)
                    if let member = model.contactId(cid),
                       let key = model.chat.chatPins.all[cid + ":" + member] {
                        Text("Invitation claimed · Saved device signing key")
                        Text(verbatim: key).font(.nativeCaption.monospaced()).textSelection(.enabled)
                        if model.chat.members[cid]?[member]?.signPk != key {
                            Text("The current key is missing or changed.").foregroundStyle(Color.bad)
                        }
                        Text("Compare this key through a trusted channel. A match identifies a key, "
                            + "not the person behind a nickname.")
                    } else {
                        Text("No contact signing key saved yet.")
                    }
                }
                Section("Who can read this chat") { Text(chatFine) }
            }
            .navigationTitle("Contact and privacy")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { showingDetails = false }
                }
            }
        }
        .nativeSheetSizing()
    }

    private var conversation: some View {
        let msgs = model.chat.messages[cid]
        let crowded = model.chat.crowded.contains(cid)
        let warning = crowded ? Chat.crowded
            : Chat.chatWarning(model.chat.chatPins.all, cid, model.chat.members[cid], msgs ?? [])
        return Card {
            Text("Messages").font(.nativeHeadline)
            if let warning { Text(warning).font(.nativeSubheadline).foregroundStyle(Color.bad) }
            if crowded, let last = msgs?.last {
                Text("Last message available here · \(when(last.at))").font(.nativeCaption)
            }
            MessageLog(empty: crowded ? "No history available on this device."
                       : msgs == nil ? "Loading messages…" : "No messages yet.",
                       items: (msgs ?? []).map(LogItem.message)) { m in
                let mine = m.from == model.chat.book.list[cid]?.member
                let name = mine ? "You" : m.from == model.contactId(cid) ? model.contactName(cid)
                    : "Unknown sender"
                return BubbleInfo(name: name, mine: mine, trust: model.dmTrust(m, in: cid))
            }
            Composer(placeholder: "Message to your contact",
                     why: crowded ? Chat.crowded : nil) { text, _ in
                try await model.sendDm(text, in: cid)
            }
            Text(chatFine).font(.nativeCaption).foregroundStyle(Color.mist)
        }
    }

    private func leave() {
        do { try model.leaveChat(cid) } catch { model.banner = error.localizedDescription }
    }
}
