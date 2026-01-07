import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import WebSocket from "ws";
import { appConfig } from "../config";
import { TradeEvent } from "@aicrypto/shared";

@Injectable()
export class PumpPortalService implements OnModuleInit {
  private readonly logger = new Logger(PumpPortalService.name);
  private ws: WebSocket | null = null;
  private lastTrades: TradeEvent[] = [];
  private latestPriceSol: number | undefined;

  onModuleInit() {
    if (!appConfig.pumpPortalWsUrl || !appConfig.tokenMint) {
      this.logger.warn("pumpportal disabled: missing ws url or token mint");
      return;
    }
    this.connect();
  }

  getLastTrades(): TradeEvent[] {
    return [...this.lastTrades];
  }

  getLatestPriceSol(): number | undefined {
    return this.latestPriceSol;
  }

  private connect() {
    this.ws = new WebSocket(appConfig.pumpPortalWsUrl);

    this.ws.on("open", () => {
      const payload = {
        method: "subscribeTokenTrade",
        keys: [appConfig.tokenMint]
      };
      this.ws?.send(JSON.stringify(payload));
      this.logger.log("pumpportal ws connected");
    });

    this.ws.on("message", (data) => {
      try {
        const parsed = JSON.parse(data.toString());
        this.handleTradeMessage(parsed);
      } catch (err) {
        this.logger.warn(`pumpportal parse error: ${String(err)}`);
      }
    });

    this.ws.on("close", () => {
      this.logger.warn("pumpportal ws closed, reconnecting...");
      setTimeout(() => this.connect(), 3000);
    });

    this.ws.on("error", (err) => {
      this.logger.warn(`pumpportal ws error: ${String(err)}`);
    });
  }

  private handleTradeMessage(message: Record<string, unknown>) {
    const priceSol = this.derivePriceSol(message);
    const side =
      typeof message.txType === "string"
        ? message.txType
        : typeof message.side === "string"
          ? message.side
          : undefined;
    const tokenAmount = this.toNumber(message.tokenAmount ?? message.amount);
    const solAmount = this.toNumber(message.solAmount);
    const trade: TradeEvent = {
      raw: message,
      priceSol: priceSol ?? undefined,
      signature: typeof message.signature === "string" ? message.signature : undefined,
      side,
      ts: typeof message.timestamp === "number" ? message.timestamp : Date.now(),
      tokenAmount,
      solAmount,
      pool: typeof message.pool === "string" ? message.pool : undefined,
      marketCapSol: this.toNumber(message.marketCapSol),
      tokensInPool: this.toNumber(message.tokensInPool),
      solInPool: this.toNumber(message.solInPool),
      trader:
        typeof message.traderPublicKey === "string"
          ? message.traderPublicKey
          : undefined
    };

    if (typeof priceSol === "number") {
      this.latestPriceSol = priceSol;
    }

    this.lastTrades.unshift(trade);
    if (this.lastTrades.length > 30) {
      this.lastTrades = this.lastTrades.slice(0, 30);
    }

    if (appConfig.logTradeMessages) {
      const signature = trade.signature ? trade.signature.slice(0, 12) : "n/a";
      this.logger.log(
        `trade ${trade.side ?? "n/a"} priceSol=${trade.priceSol ?? "n/a"} ` +
          `sol=${trade.solAmount ?? "n/a"} tokens=${trade.tokenAmount ?? "n/a"} ` +
          `pool=${trade.pool ?? "n/a"} sig=${signature}`
      );
    }
  }

  private derivePriceSol(message: Record<string, unknown>) {
    const price = message.price;
    if (typeof price === "number") {
      return price;
    }

    const solAmount = this.toNumber(message.solAmount);
    const tokenAmount = this.toNumber(message.tokenAmount ?? message.amount);

    if (typeof solAmount === "number" && typeof tokenAmount === "number") {
      if (tokenAmount === 0) {
        return undefined;
      }
      return solAmount / tokenAmount;
    }

    return undefined;
  }

  private toNumber(value: unknown) {
    const num = Number(value);
    return Number.isFinite(num) ? num : undefined;
  }
}
