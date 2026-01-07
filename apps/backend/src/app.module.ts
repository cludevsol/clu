import { Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { ApiController } from "./controllers/api.controller";
import { DecisionService } from "./services/decision.service";
import { ExecutorService } from "./services/executor.service";
import { FeesService } from "./services/fees.service";
import { LogsService } from "./services/logs.service";
import { MarketService } from "./services/market.service";
import { PriceService } from "./services/price.service";
import { PumpPortalService } from "./services/pump-portal.service";
import { SchedulerService } from "./services/scheduler.service";

@Module({
  imports: [ScheduleModule.forRoot()],
  controllers: [ApiController],
  providers: [
    LogsService,
    PumpPortalService,
    PriceService,
    MarketService,
    DecisionService,
    ExecutorService,
    FeesService,
    SchedulerService
  ]
})
export class AppModule {}
