// Shared by the plain and private workers. A new or ambiguous RPC error stays pending
// until the wallet can interpret it. AlreadyProcessed does not describe an outcome.
const TRANSACTION_ERRORS = new Set([
  "AccountBorrowOutstanding", "AccountInUse", "AccountLoadedTwice", "AccountNotFound",
  "AddressLookupTableNotFound", "BlockhashNotFound", "CallChainTooDeep",
  "ClusterMaintenance", "InsufficientFundsForFee", "InvalidAccountForFee", "InvalidAccountIndex",
  "InvalidAddressLookupTableData", "InvalidAddressLookupTableIndex",
  "InvalidAddressLookupTableOwner",
  "InvalidLoadedAccountsDataSizeLimit", "InvalidProgramForExecution", "InvalidRentPayingAccount",
  "InvalidWritableAccount", "MaxLoadedAccountsDataSizeExceeded", "MissingSignatureForFee",
  "ProgramAccountNotFound", "ResanitizationNeeded", "SanitizeFailure", "SignatureFailure",
  "TooManyAccountLocks", "UnbalancedTransaction", "UnsupportedVersion",
  "WouldExceedAccountDataBlockLimit",
  "WouldExceedAccountDataTotalLimit", "WouldExceedMaxAccountCostLimit",
  "WouldExceedMaxBlockCostLimit",
  "WouldExceedMaxVoteCostLimit",
]);
const INSTRUCTION_ERRORS = new Set([
  "AccountAlreadyInitialized", "AccountBorrowFailed", "AccountBorrowOutstanding",
  "AccountDataSizeChanged",
  "AccountDataTooSmall", "AccountNotExecutable", "AccountNotRentExempt", "ArithmeticOverflow",
  "BorshIoError",
  "BuiltinProgramsMustConsumeComputeUnits", "CallDepth", "ComputationalBudgetExceeded",
  "DuplicateAccountIndex",
  "DuplicateAccountOutOfSync", "ExecutableAccountNotRentExempt", "ExecutableDataModified",
  "ExecutableLamportChange",
  "ExecutableModified", "ExternalAccountDataModified", "ExternalAccountLamportSpend",
  "GenericError", "IllegalOwner",
  "Immutable", "IncorrectAuthority", "IncorrectProgramId", "InsufficientFunds",
  "InvalidAccountData",
  "InvalidAccountOwner", "InvalidArgument", "InvalidError", "InvalidInstructionData",
  "InvalidRealloc", "InvalidSeeds",
  "MaxAccountsDataAllocationsExceeded", "MaxAccountsExceeded", "MaxInstructionTraceLengthExceeded",
  "MaxSeedLengthExceeded",
  "MissingAccount", "MissingRequiredSignature", "ModifiedProgramId", "NotEnoughAccountKeys",
  "PrivilegeEscalation",
  "ProgramEnvironmentSetupFailure", "ProgramFailedToCompile", "ProgramFailedToComplete",
  "ReadonlyDataModified",
  "ReadonlyLamportChange", "ReentrancyNotAllowed", "RentEpochModified",
  "UnbalancedInstruction", "UninitializedAccount",
  "UnsupportedProgramId", "UnsupportedSysvar",
]);
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const uint = (value, max) =>
  (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max)
  || (typeof value === "bigint" && value >= 0n && value <= BigInt(max));
const oneKey = (value, key) =>
  isRecord(value) && Object.keys(value).length === 1 && Object.hasOwn(value, key);

function validInstructionError(value) {
  if (!Array.isArray(value) || value.length !== 2 || !uint(value[0], 255)) return false;
  const detail = value[1];
  if (typeof detail === "string") return INSTRUCTION_ERRORS.has(detail);
  return oneKey(detail, "Custom") && uint(detail.Custom, 0xffff_ffff);
}

function validTransactionError(error) {
  if (typeof error === "string") return TRANSACTION_ERRORS.has(error);
  if (oneKey(error, "DuplicateInstruction")) return uint(error.DuplicateInstruction, 255);
  for (const kind of ["InsufficientFundsForRent", "ProgramExecutionTemporarilyRestricted"]) {
    if (!oneKey(error, kind)) continue;
    const detail = error[kind];
    return oneKey(detail, "account_index") && uint(detail.account_index, 255);
  }
  return oneKey(error, "InstructionError") && validInstructionError(error.InstructionError);
}

const MAX_SLOT = 0xffff_ffff_ffff_ffffn;
const CONFIRMED_LEVELS = new Set(["confirmed", "finalized"]);

function slotText(value) {
  // The plain reader also accepts exact decimal strings that cannot fit in a JS number.
  if (typeof value === "string" && /^(0|[1-9][0-9]{0,19})$/.test(value)) value = BigInt(value);
  return uint(value, MAX_SLOT) ? String(value) : "";
}

/** Classify one RPC observation. Both none and pending are nonterminal. */
export function readSignatureStatus(seen) {
  if (seen === null) return { status: "none", slot: "" };
  if (!isRecord(seen)) return { status: "pending", slot: "" };

  const slot = slotText(seen.slot);
  const level = seen.confirmationStatus;
  const pending = { status: "pending", slot };
  if (!slot || !CONFIRMED_LEVELS.has(level) || !Object.hasOwn(seen, "err")) {
    return pending;
  }
  if (seen.err === null) return { status: level, slot };
  if (validTransactionError(seen.err)) return { status: "failed", slot };
  return pending;
}
