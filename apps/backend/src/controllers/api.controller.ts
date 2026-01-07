import { Controller, Get, Query } from "@nestjs/common";
import { LogsService } from "../services/logs.service";
import { MarketService } from "../services/market.service";

@Controller("/api")
export class ApiController {
  constructor(
    private readonly logsService: LogsService,
    private readonly marketService: MarketService
  ) {}

  @Get("/health")
  health() {
    return { ok: true };
  }

  @Get("/snapshot")
  snapshot() {
    return this.marketService.getLatestSnapshot();
  }

  @Get("/logs")
  async logs(@Query("limit") limit?: string) {
    const parsed = Number(limit ?? "100");
    const safeLimit = Number.isFinite(parsed) ? Math.min(parsed, 500) : 100;
    return this.logsService.list(safeLimit);
  }
}
