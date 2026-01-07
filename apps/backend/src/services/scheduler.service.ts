import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { randomUUID } from "crypto";
import { DecisionService } from "./decision.service";
import { ExecutorService } from "./executor.service";
import { LogsService } from "./logs.service";
import { MarketService } from "./market.service";
import { appConfig } from "../config";
import type { DecisionOutput, ExecutionResult } from "@aicrypto/shared";

@Injectable()
export class SchedulerService implements OnModuleInit {
  private readonly logger = new Logger(SchedulerService.name);
  private snapshotRunning = false;
  private decisionRunning = false;

  constructor(
    private readonly marketService: MarketService,
    private readonly decisionService: DecisionService,
    private readonly executorService: ExecutorService,
    private readonly logsService: LogsService
  ) {}

  onModuleInit() {
    this.handleSnapshotInterval();
    this.handleDecisionInterval();
  }

  @Interval(appConfig.snapshotIntervalMs)
  async handleSnapshotInterval() {
    if (this.snapshotRunning) {
      return;
    }
    this.snapshotRunning = true;

    try {
      this.logger.log("snapshot cycle start");
      await this.marketService.collectSnapshot();
      this.logger.log("snapshot cycle done");
    } catch (err) {
      this.logger.warn(`snapshot cycle error: ${String(err)}`);
    } finally {
      this.snapshotRunning = false;
    }
  }

  @Interval(appConfig.decisionIntervalMs)
  async handleDecisionInterval() {
    if (this.decisionRunning) {
      return;
    }
    this.decisionRunning = true;

    try {
      this.logger.log("decision cycle start");
      let snapshot = this.marketService.getLatestSnapshot();
      if (!snapshot.tokenMint) {
        snapshot = await this.marketService.collectSnapshot();
      }
      const decision = await this.decisionService.decide(snapshot);
      const execution = await this.executorService.execute(decision);

      await this.logsService.append({
        id: randomUUID(),
        timestamp: new Date().toISOString(),
        decision,
        execution
      });
      if (decision.action !== "message" && decision.message) {
        const notify = await this.executorService.notifyTelegram(
          this.buildTelegramMessage(decision, execution)
        );
        if (notify.status === "error") {
          this.logger.warn(`telegram notify error: ${notify.error ?? "unknown"}`);
        }
      }
      if (execution.status === "error") {
        this.logger.warn(
          `execution error: action=${decision.action} error=${execution.error ?? "unknown"}`
        );
      }
      this.logger.log(
        `decision cycle done: action=${decision.action} status=${execution.status}`
      );
    } catch (err) {
      this.logger.warn(`decision cycle error: ${String(err)}`);
    } finally {
      this.decisionRunning = false;
    }
  }

  private buildTelegramMessage(
    decision: DecisionOutput,
    execution: ExecutionResult
  ) {
    const text = decision.message ?? "";
    if (!text.trim()) {
      return text;
    }

    const links: string[] = [];
    const details = execution.details as Record<string, unknown> | undefined;
    const signatureList = Array.isArray(details?.signatures)
      ? details?.signatures.filter((sig) => typeof sig === "string")
      : [];
    const mint = execution.details?.mint;
    if (decision.action === "create" && typeof mint === "string") {
      links.push(`Coin: https://pump.fun/coin/${mint}`);
    }
    if (signatureList.length > 0) {
      const maxLinks = 3;
      signatureList.slice(0, maxLinks).forEach((sig) => {
        links.push(`TX: https://solscan.io/tx/${sig}`);
      });
      if (signatureList.length > maxLinks) {
        links.push(`(+${signatureList.length - maxLinks} more)`);
      }
    } else if (execution.signature) {
      links.push(`TX: https://solscan.io/tx/${execution.signature}`);
    }

    if (links.length === 0) {
      return text;
    }

    return `${text}\n\n${links.join("\n")}`;
  }
}
