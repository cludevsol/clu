import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { HolderInfo, MarketSnapshot, TradeEvent, WalletState } from "@aicrypto/shared";
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey
} from "@solana/web3.js";
import { appConfig } from "../config";
import { PumpPortalService } from "./pump-portal.service";
import { PriceService } from "./price.service";
import { promises as fs } from "fs";
import path from "path";

const TOKEN_PROGRAM_ID = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);
const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
);

@Injectable()
export class MarketService implements OnModuleInit {
  private readonly logger = new Logger(MarketService.name);
  private readonly connection: Connection;
  private readonly dataDir = path.join(process.cwd(), "data");
  private readonly stateFile = path.join(this.dataDir, "market-state.json");
  private latestSnapshot: MarketSnapshot;
  private priceHistory: Array<{ ts: number; priceSol?: number; priceUsd?: number }> = [];
  private lastTradesCache: TradeEvent[] = [];

  constructor(
    private readonly pumpPortalService: PumpPortalService,
    private readonly priceService: PriceService
  ) {
    const rpcUrl = appConfig.rpcUrl || "https://api.mainnet-beta.solana.com";
    this.connection = new Connection(rpcUrl, "confirmed");
    this.latestSnapshot = {
      timestamp: new Date().toISOString(),
      tokenMint: appConfig.tokenMint,
      priceHistory: [],
      lastTrades: [],
      topHolders: [],
      devWallet: { solBalance: 0, tokenBalance: 0 },
      errors: []
    };
  }

  async onModuleInit() {
    await this.loadState();
  }

  getLatestSnapshot(): MarketSnapshot {
    return this.latestSnapshot;
  }

  async collectSnapshot(): Promise<MarketSnapshot> {
    const errors: string[] = [];
    const startedAt = Date.now();
    const portalTrades = this.pumpPortalService.getLastTrades();
    const lastTrades = portalTrades.length > 0 ? portalTrades : this.lastTradesCache;
    if (portalTrades.length > 0) {
      this.lastTradesCache = portalTrades;
    }
    const priceSol = this.pumpPortalService.getLatestPriceSol();
    const solUsd = await this.priceService.getSolUsdPrice();
    const priceUsd =
      typeof priceSol === "number" && typeof solUsd === "number"
        ? priceSol * solUsd
        : undefined;

    if (!appConfig.tokenMint) {
      errors.push("TOKEN_MINT is not set");
    }

    const [holderStats, devWallet] = await Promise.all([
      this.getHolderStats(appConfig.tokenMint).catch((err) => {
        errors.push(`holder stats error: ${String(err?.message ?? err)}`);
        return { holdersCount: undefined, topHolders: [] as HolderInfo[] };
      }),
      this.getDevWalletState().catch((err) => {
        errors.push(`wallet error: ${String(err?.message ?? err)}`);
        return { solBalance: 0, tokenBalance: 0 } as WalletState;
      })
    ]);

    if (priceSol || priceUsd) {
      this.priceHistory.push({ ts: Date.now(), priceSol, priceUsd });
      if (this.priceHistory.length > appConfig.priceHistoryLimit) {
        this.priceHistory = this.priceHistory.slice(-appConfig.priceHistoryLimit);
      }
    }

    const snapshot: MarketSnapshot = {
      timestamp: new Date().toISOString(),
      tokenMint: appConfig.tokenMint,
      priceSol,
      priceUsd,
      priceHistory: [...this.priceHistory],
      lastTrades,
      holdersCount: holderStats.holdersCount,
      topHolders: holderStats.topHolders,
      devWallet,
      errors
    };

    this.latestSnapshot = snapshot;
    void this.persistState(snapshot);

    const durationMs = Date.now() - startedAt;
    this.logger.log(
      `snapshot collected in ${durationMs}ms | trades=${snapshot.lastTrades.length} holders=${snapshot.holdersCount ?? 0} priceSol=${snapshot.priceSol ?? "n/a"}`
    );
    if (snapshot.errors.length) {
      this.logger.warn(`snapshot errors: ${snapshot.errors.join(" | ")}`);
    }
    if (appConfig.logSnapshotJson) {
      this.logger.debug(`snapshot JSON: ${JSON.stringify(snapshot)}`);
    }

    return snapshot;
  }

  private async getDevWalletState(): Promise<WalletState> {
    if (appConfig.mockWalletBalances) {
      const solMax = Number.isFinite(appConfig.mockSolMax)
        ? Math.max(0, appConfig.mockSolMax)
        : 0;
      const tokenMax = Number.isFinite(appConfig.mockTokenMax)
        ? Math.max(0, appConfig.mockTokenMax)
        : 0;
      const solBalance = this.randomFloat(0, solMax);
      const tokenBalance = this.randomFloat(0, tokenMax);
      this.logger.log(
        `mock wallet balances: sol=${solBalance.toFixed(4)} token=${tokenBalance.toFixed(2)}`
      );
      return { solBalance, tokenBalance };
    }

    if (!appConfig.devWallet || !appConfig.tokenMint) {
      return { solBalance: 0, tokenBalance: 0 };
    }

    const owner = new PublicKey(appConfig.devWallet);
    const mint = new PublicKey(appConfig.tokenMint);
    const [solBalanceLamports, tokenAccounts] = await Promise.all([
      this.connection.getBalance(owner),
      this.connection.getParsedTokenAccountsByOwner(owner, { mint })
    ]);

    const tokenBalance = tokenAccounts.value.reduce((sum, account) => {
      const amount =
        account.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0;
      return sum + Number(amount);
    }, 0);

    return {
      solBalance: solBalanceLamports / LAMPORTS_PER_SOL,
      tokenBalance
    };
  }

  private randomFloat(min: number, max: number) {
    if (max <= min) {
      return min;
    }
    return min + Math.random() * (max - min);
  }

  private async getHolderStats(mintAddress: string) {
    if (!mintAddress) {
      return { holdersCount: undefined, topHolders: [] as HolderInfo[] };
    }

    const mint = new PublicKey(mintAddress);
    const tokenProgram = await this.resolveTokenProgramId(mint);
    const supply = await this.connection.getTokenSupply(mint);
    const decimals = supply.value.decimals ?? 0;

    const accounts = await this.connection.getProgramAccounts(tokenProgram, {
      filters: [{ memcmp: { offset: 0, bytes: mint.toBase58() } }],
      dataSlice: { offset: 0, length: 72 }
    });

    const holders = accounts
      .map((account) => {
        const data = account.account.data;
        if (data.length < 72) {
          return null;
        }
        const ownerBytes = data.subarray(32, 64);
        const amountRaw = data.readBigUInt64LE(64);
        const amount = Number(amountRaw);
        return {
          owner: new PublicKey(ownerBytes).toBase58(),
          amount,
          uiAmount: amount / Math.pow(10, decimals)
        };
      })
      .filter((entry): entry is { owner: string; amount: number; uiAmount: number } =>
        entry !== null
      )
      .filter((entry) => entry.amount > 0);

    const sorted = holders.sort((a, b) => b.amount - a.amount).slice(0, 50);

    const topHolders: HolderInfo[] = sorted.map((entry) => ({
      owner: entry.owner,
      amount: entry.amount.toString(),
      uiAmount: entry.uiAmount
    }));

    return {
      holdersCount: holders.length,
      topHolders
    };
  }

  private async resolveTokenProgramId(mintKey: PublicKey) {
    const accountInfo = await this.connection.getAccountInfo(mintKey);
    if (!accountInfo?.owner) {
      throw new Error("mint account not found");
    }
    if (accountInfo.owner.equals(TOKEN_2022_PROGRAM_ID)) {
      return TOKEN_2022_PROGRAM_ID;
    }
    if (accountInfo.owner.equals(TOKEN_PROGRAM_ID)) {
      return TOKEN_PROGRAM_ID;
    }
    this.logger.warn(
      `unknown mint owner ${accountInfo.owner.toBase58()}, defaulting to Token-2022`
    );
    return TOKEN_2022_PROGRAM_ID;
  }

  private async ensureDir() {
    await fs.mkdir(this.dataDir, { recursive: true });
  }

  private async loadState() {
    try {
      const data = await fs.readFile(this.stateFile, "utf8");
      const parsed = JSON.parse(data) as {
        priceHistory?: Array<{ ts: number; priceSol?: number; priceUsd?: number }>;
        lastTrades?: TradeEvent[];
        latestSnapshot?: MarketSnapshot;
      };
      if (Array.isArray(parsed.priceHistory)) {
        this.priceHistory = parsed.priceHistory;
      }
      if (Array.isArray(parsed.lastTrades)) {
        this.lastTradesCache = parsed.lastTrades;
      }
      if (parsed.latestSnapshot && parsed.latestSnapshot.tokenMint === appConfig.tokenMint) {
        this.latestSnapshot = parsed.latestSnapshot;
      }
      this.logger.log(
        `market state loaded: priceHistory=${this.priceHistory.length} lastTrades=${this.lastTradesCache.length}`
      );
    } catch (err) {
      this.logger.warn(`market state load skipped: ${String(err?.message ?? err)}`);
    }
  }

  private async persistState(snapshot: MarketSnapshot) {
    try {
      await this.ensureDir();
      const state = {
        priceHistory: this.priceHistory,
        lastTrades: this.lastTradesCache,
        latestSnapshot: snapshot
      };
      await fs.writeFile(this.stateFile, JSON.stringify(state), "utf8");
    } catch (err) {
      this.logger.warn(`market state save failed: ${String(err?.message ?? err)}`);
    }
  }
}
