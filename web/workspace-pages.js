// Deliberately synthetic. This catalogue has no wallet, account or service credentials.
const page = (id, label, icon, description, action, fields, columns, rows) =>
  ({ id, label, icon, description, action, fields, columns, rows });
export const workspaceGroups = [
  ["Wallet", [
    page("overview", "Overview", "home", "Your private treasury, at a glance."),
    page("send", "Send", "send", "Choose an asset, review your recipients, and request approval."),
    page("swap", "Swap", "swap", "Review a route between ZEC and SOL before preparing a swap."),
    page("recipients", "Recipients", "addressBook", "Saved destinations, with a change history for every recipient.", "Add recipient", ["Label", "Asset|ZEC|SOL", "Destination"], ["Recipient", "Asset", "Destination", "Status"], [
      ["Design studio", "ZEC", "Example shielded destination 01", "Verified"], ["Infrastructure", "SOL", "Example shielded destination 02", "Verified"], ["Research partner", "ZEC", "Example shielded destination 03", "Needs review"]]),
    page("approvals", "Approvals", "approvals", "Check the destination and amount before recording your decision.", null, [], ["Payment", "Amount", "Approvals", "Status"], [
      ["November design retainer", "4.20 ZEC", "1 of 2", "Needs review"], ["Infrastructure renewal", "2.50 SOL", "1 of 2", "Needs review"], ["Research grant", "1.25 ZEC", "2 of 2", "Approved"]]),
    page("manual-batch", "Manual batch", "batch", "Build a payment list and review every destination together."),
    page("requests", "Requests", "receive", "Keep incoming payment requests and their settlement records together.", "Create request", ["Reference", "Amount", "Asset|ZEC|SOL", "Description"], ["Request", "Amount", "Due", "Status"], [
      ["REQ-104 · Research milestone", "3.50 ZEC", "Nov 28", "Open"], ["REQ-103 · Infrastructure credit", "1.25 SOL", "Nov 25", "Open"], ["REQ-102 · Design deposit", "2.00 ZEC", "Nov 19", "Settled"]]),
    page("activity", "Activity", "activity", "A complete record of payments, approvals, and wallet changes.", null, [], ["Activity", "Amount", "Date", "Status"], [
      ["Design studio · Payment", "−2.00 ZEC", "Nov 22, 10:42", "Completed"], ["Treasury funding", "+12.00 SOL", "Nov 21, 16:18", "Completed"], ["Research milestone · Received", "+3.50 ZEC", "Nov 21, 09:30", "Completed"], ["Payroll · Approval requested", "8,450.00 USDC", "Nov 20, 14:05", "Needs review"], ["Reserve transfer", "−5.00 SOL", "Nov 19, 11:26", "Completed"]]),
    page("messages", "Messages", "chat", "Discuss payments with your team, beside the decisions they need."),
    page("security", "Security", "security", "Review signing devices, approval rules, and recent access."),
    page("recovery", "Recovery", "restore", "Keep a recovery plan that your team can follow."),
    page("settings", "Settings", "settings", "Preferences for this example workspace."),
  ], "wallet"],
  ["Enterprise operations", [
    page("business", "Operations overview", "wallet", "Treasury, people, and payment operations, secured together."),
    page("team", "Team", "devices", "Assign wallet duties without changing who can sign a payment.", "Invite member", ["Member label", "Role|Preparer|Approver|Bookkeeper|Admin", "Wallet|Operations|Reserve|Payroll"], ["Member", "Role", "Wallet access", "Status"], [
      ["Finance lead", "Admin", "All wallets", "Active"], ["Operations lead", "Preparer", "Operations, Payroll", "Active"], ["Review desk", "Approver", "Operations, Reserve", "Active"], ["Accounting desk", "Bookkeeper", "All wallets", "Active"], ["New teammate", "Preparer", "Operations", "Invited"]]),
    page("treasury", "Treasury", "wallet", "Monitor balances, approval rules, and allocations across wallets.", "Add wallet", ["Wallet name", "Purpose", "Approval rule|2 of 3|3 of 5"], ["Wallet", "Allocation", "Approval rule", "Status"], [
      ["Operations", "$24,800.00", "2 of 3", "Active"], ["Reserve", "$62,500.00", "3 of 5", "Active"], ["Payroll", "$12,700.00", "2 of 3", "Active"]]),
    page("business-recipients", "Recipients", "addressBook", "Maintain a shared directory with reviewed destination changes.", "Propose recipient", ["Company label", "Asset|ZEC|SOL", "Destination", "Purpose"], ["Recipient", "Purpose", "Changed", "Status"], [
      ["Design studio", "Monthly retainer", "Nov 12", "Verified"], ["Infrastructure provider", "Hosting", "Nov 14", "Verified"], ["Research collective", "Grants", "Nov 22", "Needs review"]]),
    page("payouts", "Payouts", "send", "Prepare a payout run, reconcile exceptions, and review its approval trail.", "New payout run", ["Run name", "Source wallet|Operations|Reserve", "Asset|ZEC|SOL", "Recipients", "Total amount"], ["Run", "Recipients", "Total", "Status"], [
      ["November contractors", "6 recipients", "18.75 ZEC", "Needs review"], ["Infrastructure · Week 47", "3 recipients", "12.50 SOL", "Draft"], ["October contractors", "6 recipients", "17.20 ZEC", "Completed"]]),
    page("payroll", "Payroll", "approvals", "Review compensation privately and prepare the next pay run.", "Prepare pay run", ["Pay period", "Pay date", "Source wallet|Payroll|Operations", "Total amount"], ["Pay period", "Recipients", "Total", "Status"], [
      ["November 2026", "8 recipients", "8,450.00 USDC", "Draft"], ["October 2026", "8 recipients", "8,450.00 USDC", "Completed"], ["September 2026", "7 recipients", "7,900.00 USDC", "Completed"]]),
    page("expenses", "Expenses", "receive", "Review receipts, assign a category, and track reimbursement.", "Submit expense", ["Expense title", "Amount", "Currency|USD|EUR", "Category|Software|Travel|Equipment", "Receipt reference"], ["Expense", "Category", "Amount", "Status"], [
      ["Research software", "Software", "$149.00", "Needs review"], ["Team travel", "Travel", "€420.00", "Approved"], ["Security keys", "Equipment", "$180.00", "Reimbursed"], ["Design tooling", "Software", "$89.00", "Reimbursed"]]),
    page("accounting", "Accounting", "activity", "Reconcile wallet movements and export the records you select.", null, [], ["Reference", "Category", "Amount", "Status"], [
      ["TX-0142 · Design studio", "Professional services", "$840.00", "Reconciled"], ["TX-0141 · Infrastructure", "Hosting", "$250.00", "Needs review"], ["TX-0140 · Treasury funding", "Internal transfer", "$1,200.00", "Reconciled"], ["TX-0139 · Security keys", "Equipment", "$180.00", "Reconciled"]]),
    page("support", "Support", "chat", "Track your support requests and choose the context you share.", "New request", ["Subject", "Topic|Wallet access|Payments|Billing", "Description"], ["Request", "Topic", "Updated", "Status"], [
      ["SUP-024 · Export date range", "Accounting", "Today", "Open"], ["SUP-023 · Add a signing device", "Wallet access", "Yesterday", "Resolved"], ["SUP-022 · Invoice reference", "Billing", "Nov 18", "Resolved"]]),
  ], "business"],
  ["Enterprise", [
    page("enterprise", "Enterprise overview", "wallet", "Banking, card issuing, and treasury operations in one workspace."),
    page("virtual-accounts", "Virtual accounts", "wallet", "Organize USD and EUR collection accounts and incoming transfers.", "Request account", ["Account label", "Currency|USD|EUR", "Purpose"], ["Account", "Currency", "Received", "Status"], [
      ["USD collections · Example 1024", "USD", "$18,420.00", "Active"], ["EUR collections · Example 2048", "EUR", "€9,600.00", "Active"], ["Partner collections", "USD", "$0.00", "In review"]]),
    page("bank-payouts", "Bank payouts", "send", "Prepare bank transfers and review beneficiary checks before approval.", "Prepare bank payout", ["Beneficiary label", "Currency|USD|EUR", "Amount", "Payment reference"], ["Beneficiary", "Reference", "Amount", "Status"], [
      ["Studio partner", "November services", "$2,400.00", "Needs review"], ["Equipment supplier", "INV-2048", "€1,180.00", "Processing"], ["Research partner", "Milestone 02", "$3,000.00", "Completed"]]),
    page("company-cards", "Company cards", "cards", "Issue virtual and physical cards, control spending, and review every transaction.", "Create card", ["Card label", "Cardholder label", "Monthly limit", "Category|Software|Travel|General"], ["Card", "Cardholder", "Monthly limit", "Status"], [
      ["Software · Example 4242", "Operations lead", "$2,000.00", "Active"], ["Travel · Example 8080", "Finance lead", "$5,000.00", "Active"], ["Reserve · Example 6060", "Finance lead", "$1,000.00", "Frozen"]]),
    page("payee-portal", "Payee portal", "addressBook", "Track invitations, payout preferences, and payee onboarding.", "Invite payee", ["Payee label", "Payout method|Private ZEC|Private SOL|Bank transfer", "Reference"], ["Payee", "Payout method", "Last payout", "Status"], [
      ["Design studio", "Private ZEC", "Nov 22", "Ready"], ["Infrastructure provider", "Private SOL", "Nov 20", "Ready"], ["Research partner", "Bank transfer", "—", "Invited"]]),
    page("api-and-webhooks", "API and webhooks", "sliders", "Manage event subscriptions and inspect delivery attempts.", "Add webhook", ["Endpoint URL", "Events|payment.updated|approval.required|payout.completed", "Description"], ["Endpoint", "Events", "Last delivery", "Status"], [
      ["https://payments.example.com/events", "payment.updated", "Today, 10:42 · HTTP 200", "Active"], ["https://ops.example.com/approvals", "approval.required", "Today, 09:15 · HTTP 200", "Active"], ["https://reports.example.com/events", "payout.completed", "Yesterday · HTTP 503", "Needs review"]]),
    page("dedicated-support", "Dedicated support", "chat", "Coordinate service reviews, escalations, and shared action items.", "Request a review", ["Subject", "Priority|Normal|High", "Preferred date", "Agenda"], ["Conversation", "Owner", "Next update", "Status"], [
      ["Quarterly treasury review", "Account team", "Nov 26", "Scheduled"], ["Payout operations checklist", "Solutions team", "Nov 24", "Open"], ["Security architecture review", "Security team", "Nov 19", "Resolved"]]),
  ], "enterprise"],
];
export const workspacePages = workspaceGroups.flatMap(([, pages]) => pages);
