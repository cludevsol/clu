import { z } from "zod";

export const actionTypeEnum = z.enum([
  "buy",
  "create",
  "burn",
  "message",
  "distribute",
  "jackpot"
]);

export type ActionType = z.infer<typeof actionTypeEnum>;

export const decisionOutputSchema = z.object({
  action: actionTypeEnum,
  params: z.record(z.any()),
  reason: z.string(),
  message: z.string().optional(),
  confidence: z.number().min(0).max(1).optional()
});

export type DecisionOutput = z.infer<typeof decisionOutputSchema>;

export type TradeEvent = {
  raw: Record<string, unknown>;
  priceSol?: number;
  signature?: string;
  side?: string;
  ts?: number;
  tokenAmount?: number;
  solAmount?: number;
  pool?: string;
  marketCapSol?: number;
  tokensInPool?: number;
  solInPool?: number;
  trader?: string;
};

export type HolderInfo = {
  owner: string;
  amount: string;
  uiAmount: number;
};

export type WalletState = {
  solBalance: number;
  tokenBalance: number;
};

export type MarketSnapshot = {
  timestamp: string;
  tokenMint: string;
  priceSol?: number;
  priceUsd?: number;
  priceHistory: Array<{ ts: number; priceSol?: number; priceUsd?: number }>;
  lastTrades: TradeEvent[];
  holdersCount?: number;
  topHolders: HolderInfo[];
  devWallet: WalletState;
  errors: string[];
};

export type ExecutionResult = {
  status: "skipped" | "success" | "error";
  signature?: string;
  error?: string;
  details?: Record<string, unknown>;
};

export type ActionLogEntry = {
  id: string;
  timestamp: string;
  snapshot?: MarketSnapshot;
  decision: DecisionOutput;
  execution: ExecutionResult;
};

export const decisionJsonSchema = {
  name: "decision_output",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["action", "params", "reason"],
    properties: {
      action: {
        type: "string",
        enum: ["buy", "create", "burn", "message", "distribute", "jackpot"]
      },
      params: {
        type: "object",
        additionalProperties: false,
        properties: {
          mint: { type: "string" },
          amountSol: { type: "number" },
          amountToken: { type: "number" },
          amount: { type: "number" },
          slippage: { type: "number" },
          priorityFee: { type: "number" },
          pool: { type: "string" },
          denominatedInSol: { type: ["boolean", "string"] },
          name: { type: "string" },
          symbol: { type: "string" },
          description: { type: "string" },
          twitter: { type: "string" },
          telegram: { type: "string" },
          website: { type: "string" },
          devBuySol: { type: "number" },
          text: { type: "string" },
          message: { type: "string" },
          channel: { type: "string" },
          percent: { type: "number" },
          minPercent: { type: "number" },
          maxPercent: { type: "number" },
          feeBufferSol: { type: "number" },
          maxTransfersPerTx: { type: "number" },
          excludeAddresses: { type: "string" },
          reserveSol: { type: "number" }
        }
      },
      reason: {
        type: "string"
      },
      message: {
        type: "string"
      },
      confidence: {
        type: "number",
        minimum: 0,
        maximum: 1
      }
    }
  }
} as const;

export const actionParamHints = {
  buy: {
    mint: "string (token mint address)",
    amountSol: "number (SOL to spend)",
    slippage: "number (percent)",
    priorityFee: "number (SOL)",
    pool: "string (pump, raydium, pump-amm, launchlab, raydium-cpmm, bonk, auto)"
  },
  create: {
    name: "string",
    symbol: "string",
    description: "string",
    twitter: "string (url)",
    telegram: "string (url)",
    website: "string (url)",
    amount: "number (SOL dev buy)",
    devBuySol: "number (SOL dev buy)"
  },
  burn: {
    mint: "string (token mint address)",
    minPercent: "number (min percent for random burn, optional)",
    maxPercent: "number (max percent for random burn, optional)"
  },
  message: {
    text: "string (community update)",
    channel: "string (ui)"
  },
  distribute: {
    amountSol: "number (total SOL to distribute)",
    feeBufferSol: "number (optional override, SOL reserved for fees)",
    maxTransfersPerTx: "number (optional override)",
    excludeAddresses: "string (optional comma-separated wallets to skip)"
  },
  jackpot: {
    reserveSol: "number (optional SOL to keep in wallet)"
  }
};
