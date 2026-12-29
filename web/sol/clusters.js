/** Per cluster: Helius host, genesis hash, approvals program, ProgramData and deploy slot. */
export const CLUSTERS = {
  devnet: {
    host: "devnet.helius-rpc.com",
    genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    program: "5PHZEHBMaYbFL9SFmMyP8kUayh3TFEyq2dvEYY3UGjkL",
    programData: "Hvx5yPwtdauXsvqt3tg2Fh3RJniFRiDg3KnspuqzL4M6",
    approvalsSlot: "520862900",
  },
  mainnet: {
    host: "mainnet.helius-rpc.com",
    genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
    program: "9mE7WUJHK6dQwzK6AP6wf1eyPmePULZrGeRbXqke2ukq",
    programData: "AdVK3obBMyZ4vKXXZHmeDxKj1aRCerSrRQfptrxx7iCp",
    approvalsSlot: "468153564",
  },
};
