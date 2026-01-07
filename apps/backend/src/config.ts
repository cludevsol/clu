import "dotenv/config";
import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

const pumpPortalApiKey = process.env.PUMP_PORTAL_API_KEY ?? "";

export const appConfig = {
  rpcUrl: process.env.SOLANA_RPC_URL ?? "",
  pumpPortalApiKey,
  pumpPortalWsUrl:
    process.env.PUMP_PORTAL_WS_URL ??
    (pumpPortalApiKey
      ? `wss://pumpportal.fun/api/data?api-key=${pumpPortalApiKey}`
      : ""),
  tokenMint: process.env.TOKEN_MINT ?? "",
  tokenProgramId:
    process.env.TOKEN_PROGRAM_ID ??
    "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  tokenName: process.env.TOKEN_NAME ?? "",
  tokenTicker: process.env.TOKEN_TICKER ?? "",
  tokenNarrative: process.env.TOKEN_NARRATIVE ?? "",
  devWallet: process.env.DEV_WALLET ?? "",
  walletPrivateKey: process.env.WALLET_PRIVATE_KEY ?? "",
  claudeApiKey: process.env.CLAUDE_API_KEY ?? "",
  claudeModel: process.env.CLAUDE_MODEL ?? "claude-3-5-sonnet-20240620",
  pumpIpfsUrl: process.env.PUMP_IPFS_URL ?? "https://pump.fun/api/ipfs",
  pumpTradeUrl:
    process.env.PUMP_TRADE_URL ?? "https://pumpportal.fun/api/trade-local",
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
  telegramChatId: process.env.TELEGRAM_CHAT_ID ?? "",
  minDistributionSol: Number(process.env.MIN_DISTRIBUTION_SOL ?? "0.3"),
  minDistributionPercent: Number(process.env.MIN_DISTRIBUTION_PCT ?? "0.01"),
  maxDistributionPercent: Number(process.env.MAX_DISTRIBUTION_PCT ?? "0.2"),
  minBuySol: Number(process.env.MIN_BUY_SOL ?? "0.1"),
  minBuyPercent: Number(process.env.MIN_BUY_PCT ?? "0.05"),
  maxBuyPercent: Number(process.env.MAX_BUY_PCT ?? "0.5"),
  buyFeeBufferSol: Number(process.env.BUY_FEE_BUFFER_SOL ?? "0.002"),
  minBurnPercent: Number(process.env.MIN_BURN_PCT ?? "0.01"),
  maxBurnPercent: Number(process.env.MAX_BURN_PCT ?? "0.05"),
  minBurnTokens: Number(process.env.MIN_BURN_TOKENS ?? "1000000"),
  minCreateSol: Number(process.env.MIN_CREATE_SOL ?? "0.1"),
  randomActionEvery: Number(process.env.RANDOM_ACTION_EVERY ?? "5"),
  maxSlippagePct: Number(process.env.MAX_SLIPPAGE_PCT ?? "15"),
  minJackpotSol: Number(process.env.MIN_JACKPOT_SOL ?? "0.5"),
  jackpotReserveSol: Number(process.env.JACKPOT_RESERVE_SOL ?? "0.005"),
  claimPriorityFee: Number(process.env.CLAIM_PRIORITY_FEE ?? "0.000001"),
  binanceApiUrl:
    process.env.BINANCE_API_URL ??
    "https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT",
  defaultTokenImagePath: process.env.DEFAULT_TOKEN_IMAGE_PATH ?? "",
  dryRun: (process.env.DRY_RUN ?? "true") !== "false",
  snapshotIntervalMs: Number(process.env.SNAPSHOT_INTERVAL_MS ?? "15000"),
  decisionIntervalMs: Number(process.env.DECISION_INTERVAL_MS ?? "120000"),
  claimFeesIntervalMs: Number(process.env.CLAIM_FEES_INTERVAL_MS ?? "15000"),
  priceHistoryLimit: Number(process.env.PRICE_HISTORY_LIMIT ?? "120"),
  logSnapshotJson: (process.env.LOG_SNAPSHOT_JSON ?? "true") === "true",
  logTradeMessages: (process.env.LOG_TRADE_MESSAGES ?? "true") === "true",
  logDecisionJson: (process.env.LOG_DECISION_JSON ?? "true") === "true",
  logExecutorPayload: (process.env.LOG_EXECUTOR_PAYLOAD ?? "true") === "true",
  mockWalletBalances: (process.env.MOCK_WALLET_BALANCES ?? "false") === "true",
  mockSolMax: Number(process.env.MOCK_SOL_MAX ?? "3"),
  mockTokenMax: Number(process.env.MOCK_TOKEN_MAX ?? "10000000"),
  minHolderTokens: Number(process.env.MIN_HOLDER_TOKENS ?? "1000000"),
  distributionFeeBufferSol: Number(
    process.env.DISTRIBUTION_FEE_BUFFER_SOL ?? "0.01"
  ),
  maxTransfersPerTx: Number(process.env.MAX_TRANSFERS_PER_TX ?? "8"),
  excludedHolderAddresses: (process.env.EXCLUDED_HOLDER_ADDRESSES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
};
