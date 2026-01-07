import { Injectable, Logger } from "@nestjs/common";
import { appConfig } from "../config";

@Injectable()
export class PriceService {
  private readonly logger = new Logger(PriceService.name);
  private lastPrice: number | undefined;
  private lastFetchedAt = 0;

  async getSolUsdPrice(): Promise<number | undefined> {
    const now = Date.now();
    if (this.lastPrice && now - this.lastFetchedAt < 15000) {
      return this.lastPrice;
    }

    try {
      const response = await fetch(appConfig.binanceApiUrl, {
        method: "GET"
      });
      if (!response.ok) {
        throw new Error(`binance status ${response.status}`);
      }
      const data = (await response.json()) as { price?: string };
      const price = data?.price ? Number(data.price) : NaN;
      if (!Number.isFinite(price)) {
        throw new Error("invalid price");
      }
      this.lastPrice = price;
      this.lastFetchedAt = now;
      this.logger.log(`sol/usd price ${price}`);
      return price;
    } catch (err) {
      this.logger.warn(`binance price error: ${String(err)}`);
      return this.lastPrice;
    }
  }
}
