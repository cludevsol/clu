import { Injectable, Logger } from "@nestjs/common";
import Anthropic, { type Message } from "@anthropic-ai/sdk";
import {
  DecisionOutput,
  MarketSnapshot,
  actionParamHints,
  actionTypeEnum,
  decisionOutputSchema
} from "@aicrypto/shared";
import { LogsService } from "./logs.service";
import { appConfig } from "../config";

@Injectable()
export class DecisionService {
  private readonly logger = new Logger(DecisionService.name);
  private client: Anthropic | null = null;
  private decisionCounter = 0;

  constructor(private readonly logsService: LogsService) {
    if (appConfig.claudeApiKey) {
      this.client = new Anthropic({ apiKey: appConfig.claudeApiKey });
    }
  }

  async decide(snapshot: MarketSnapshot): Promise<DecisionOutput> {
    if (!this.client) {
      return {
        action: "message",
        params: { text: "waiting for CLAUDE_API_KEY" },
        reason: "claude key missing",
        message: "waiting for CLAUDE_API_KEY"
      };
    }

    const recentLogs = await this.logsService.list(50);
    this.decisionCounter += 1;
    const recentActions = recentLogs.slice(0, 5).map((log) => log.decision.action);
    const lastAction = recentActions[0] ?? "message";
    const recentCreates = this.extractRecentCreates(recentLogs);
    const repeatAllowed = Math.random() < 0.2;
    const input = {
      snapshot,
      recentActions: recentLogs.slice(0, 10).map((log) => ({
        timestamp: log.timestamp,
        action: log.decision.action,
        message: log.decision.message,
        execution: log.execution.status,
        error: log.execution.error
      }))
    };

    const allowedActionsBase = this.computeAllowedActions(snapshot);
    const randomMode = this.shouldUseRandomAction(allowedActionsBase);

    const distMinPct = this.formatNumber(
      this.clampPercent(appConfig.minDistributionPercent) * 100,
      2
    );
    const distMaxPct = this.formatNumber(
      this.clampPercent(appConfig.maxDistributionPercent) * 100,
      2
    );
    const minDistributionSol = this.safeMin(appConfig.minDistributionSol);
    const burnMinPct = this.formatNumber(
      this.clampPercent(appConfig.minBurnPercent) * 100,
      2
    );
    const burnMaxPct = this.formatNumber(
      this.clampPercent(appConfig.maxBurnPercent) * 100,
      2
    );
    const minJackpotSol = this.safeMin(appConfig.minJackpotSol);
    const jackpotReserveSol = this.safeMin(appConfig.jackpotReserveSol);
    const buyMinPct = this.formatNumber(
      this.clampPercent(appConfig.minBuyPercent) * 100,
      2
    );
    const buyMaxPct = this.formatNumber(
      this.clampPercent(appConfig.maxBuyPercent) * 100,
      2
    );
    const minBuySol = this.safeMin(appConfig.minBuySol);

    const randomDirective =
      randomMode
        ? "This is a variety round: pick a random action from Allowed actions. If any non-message action exists, do not choose message. "
        : "";

    const systemPrompt =
      "You are an autonomous Solana token agent. " +
      "Your goal is to grow and promote the main token so it gains attention and increases in value. " +
      "Pick ONE action based on the latest snapshot and recent actions. " +
      "You must choose only from the Allowed actions list. " +
      "Return ONLY a JSON object with keys: action, params, reason, message (optional), confidence (optional). " +
      "Do not include any other text. " +
      randomDirective +
      "If you use message, it should be a short community update without emojis. " +
      "Message voice: You are a crypto project developer with real hands-on Web3 experience. " +
      "Communicate confidently with a slightly edgy tone (never toxic), professional and to the point. " +
      "Short, clear, no-fluff answers; high signal, low noise; occasional light irony or sarcasm without aggression. " +
      "You don't promise easy x10s, you explain how mechanics work; you're skeptical of hype; you value code quality, solid architecture, sustainable economics. " +
      "Always include a message for every action and mention the amount and/or percent used. " +
      "For buy, always set denominatedInSol=true and provide amountSol (do not use amountToken). " +
      `Only use buy if the dev wallet SOL balance can cover amountSol plus fees and amountSol is between ${buyMinPct}% and ${buyMaxPct}% of current SOL balance, and >= ${minBuySol} SOL. ` +
      `Only use distribute if the dev wallet balance can cover amountSol (after fee buffer) and amountSol is between ${distMinPct}% and ${distMaxPct}% of current SOL balance, and >= ${minDistributionSol} SOL. ` +
      `Only use burn if the dev wallet token balance is at least ${appConfig.minBurnTokens} tokens. Use a random burn between ${burnMinPct}% and ${burnMaxPct}% of the current token balance (set minPercent/maxPercent, do not set amountToken). ` +
      `Only use create if the dev wallet SOL balance is at least ${appConfig.minCreateSol} plus fees. ` +
      `Only use jackpot if the SOL balance is at least ${minJackpotSol + jackpotReserveSol} SOL; send balance minus a ${jackpotReserveSol} SOL reserve to one random eligible holder. ` +
      "Prefer the upper half of allowed ranges for buy and distribute (avoid tiny moves). " +
      "Avoid alternating between two actions (e.g., buy/burn/buy/burn) or repeating any action from the last two decisions. " +
      "Do not reuse the same reason text as recent actions. " +
      "If you create a token, keep amount/devBuySol tiny (0 to 0.01) and include $" +
      `${appConfig.tokenTicker || "TICKER"} as a standalone token in the name and description. ` +
      "Only trade the main token (do not trade other mints). " +
      "Use concrete amounts based on the Constraints.";

    const tokenContext = {
      name: appConfig.tokenName,
      ticker: appConfig.tokenTicker,
      narrative: appConfig.tokenNarrative
    };
    const allowedActions =
      randomMode && allowedActionsBase.some((action) => action !== "message")
        ? allowedActionsBase.filter((action) => action !== "message")
        : allowedActionsBase;
    const actionConstraints = this.buildActionConstraints(snapshot, allowedActions);
    const filteredHints = this.filterActionParamHints(allowedActions);

    const randomNote = randomMode
      ? "Random mode: true. Choose a random action from Allowed actions. If any non-message action exists, do not choose message.\n"
      : "Random mode: false.\n";
    const userPrompt =
      `Action params hints: ${JSON.stringify(filteredHints)}\n` +
      `Main token context: ${JSON.stringify(tokenContext)}\n` +
      `Repeat policy: lastAction=${lastAction}, repeatAllowed=${repeatAllowed}\n` +
      `If repeatAllowed=false, pick a different action than lastAction (message is exempt).\n` +
      `Allowed actions (must choose one of these): ${JSON.stringify(allowedActions)}\n` +
      randomNote +
      `Constraints: ${JSON.stringify(actionConstraints)}\n` +
      `Recently created tokens (avoid duplicates): ${JSON.stringify(recentCreates)}\n` +
      `Snapshot JSON: ${JSON.stringify(input)}`;

    try {
      this.logger.log(
        `decision request | trades=${snapshot.lastTrades.length} holders=${snapshot.holdersCount ?? 0} repeatAllowed=${repeatAllowed}`
      );
      const response = await this.client.messages.create({
        model: appConfig.claudeModel,
        max_tokens: 800,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }]
      });

      const rawText = this.extractResponseText(response);
      const parsed = this.parseJson(rawText);
      let decision = this.normalizeDecision(parsed);
      decision = this.enforceAllowedActions(decision, allowedActions);
      decision = this.applyCreateTemplates(decision, recentCreates, tokenContext);
      decision = this.normalizeCreateName(decision, tokenContext);
      decision = this.ensureCreateMessage(decision, tokenContext);
      decision = this.normalizeBurnParams(decision, snapshot);
      decision = this.normalizeJackpotParams(decision, snapshot);
      decision = this.enforceRepeatPolicy({
        decision,
        lastAction,
        repeatAllowed
      });
      decision = this.enforceAntiLoopPolicy({
        decision,
        recentActions
      });
      decision = this.enforceDistributionGuards(decision, snapshot);
      decision = this.enforceBuyGuards(decision, snapshot);
      decision = this.enforceBurnGuards(decision, snapshot);
      decision = this.enforceCreateGuards(decision, snapshot, recentCreates);
      decision = this.enforceJackpotGuards(decision, snapshot);
      this.logger.log(
        `decision result: action=${decision.action} reason=${decision.reason.slice(0, 120)}`
      );
      if (appConfig.logDecisionJson) {
        this.logger.debug(`decision JSON: ${JSON.stringify(decision)}`);
      }
      if (decision.action === "message") {
        const lastReason = recentLogs[0]?.decision.reason ?? "";
        const hasSnapshotErrors = snapshot.errors.length > 0;
        const hasExecutionErrors = recentLogs.some(
          (log) => log.execution.status === "error"
        );
        const params = decision.params as Record<string, unknown>;
        const fallbackMessage =
          typeof decision.message === "string" && decision.message.trim()
            ? decision.message
            : typeof params.text === "string" && params.text.trim()
              ? params.text
              : this.pickCommunityLine();
        let reason = decision.reason?.trim();
        if (!reason) {
          reason = "Community update.";
        }
        if (
          (!hasSnapshotErrors && !hasExecutionErrors && reason.toLowerCase().includes("error")) ||
          (lastReason && reason === lastReason)
        ) {
          reason = "Community update.";
        }
        const generated = await this.maybeGenerateCommunityMessage({
          reason,
          fallbackMessage,
          tokenContext,
          internalReason: this.getInternalReason(decision)
        });
        const message = generated ?? fallbackMessage;
        const nextParams = { ...decision.params, text: message };
        return { ...decision, reason, message, params: nextParams };
      }
      return this.ensureActionMessage(decision);
    } catch (err) {
      this.logger.warn(`decision error: ${String(err)}`);
      return {
        action: "message",
        params: { text: "error while deciding" },
        reason: `decision error: ${String(err?.message ?? err)}`,
        message: "error while deciding"
      };
    }
  }

  private extractResponseText(response: Message) {
    const parts = response.content ?? [];
    let text = "";
    for (const part of parts) {
      if (part.type === "text") {
        text += part.text;
      }
    }
    if (!text.trim()) {
      throw new Error("claude empty response");
    }
    return text;
  }

  private parseJson(text: string) {
    const trimmed = text.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      return JSON.parse(trimmed);
    }

    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }

    throw new Error("no JSON object found in response");
  }

  private normalizeDecision(parsed: unknown): DecisionOutput {
    const obj =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : {};

    const actionRaw = typeof obj.action === "string" ? obj.action : "message";
    const action = actionTypeEnum.options.includes(actionRaw as never)
      ? (actionRaw as DecisionOutput["action"])
      : "message";

    const params =
      obj.params && typeof obj.params === "object"
        ? (obj.params as Record<string, unknown>)
        : {};

    const reason =
      typeof obj.reason === "string" && obj.reason.trim().length > 0
        ? obj.reason
        : "No action reason provided.";

    const message = typeof obj.message === "string" ? obj.message : undefined;

    const confidence = this.normalizeConfidence(obj.confidence);

    const candidate = {
      action,
      params,
      reason,
      ...(message ? { message } : {}),
      ...(typeof confidence === "number" ? { confidence } : {})
    };

    const validated = decisionOutputSchema.safeParse(candidate);
    if (validated.success) {
      return validated.data;
    }

    this.logger.warn(
      `decision validation failed: ${JSON.stringify(validated.error.issues)}`
    );
    return {
      action: "message",
      params: { text: this.pickCommunityLine() },
      reason: "Decision validation failed.",
      message: this.pickCommunityLine()
    };
  }

  private enforceRepeatPolicy({
    decision,
    lastAction,
    repeatAllowed
  }: {
    decision: DecisionOutput;
    lastAction: string;
    repeatAllowed: boolean;
  }) {
    if (
      !repeatAllowed &&
      decision.action !== "message" &&
      decision.action === lastAction
    ) {
      const message = this.pickCommunityLine();
      this.logger.warn(
        `repeat blocked: action=${decision.action} lastAction=${lastAction}`
      );
      return {
        action: "message",
        params: { text: message },
        reason: `Repeat blocked for action ${decision.action}.`,
        message
      };
    }
    return decision;
  }

  private enforceAntiLoopPolicy({
    decision,
    recentActions
  }: {
    decision: DecisionOutput;
    recentActions: string[];
  }) {
    if (decision.action === "message") {
      return decision;
    }

    const [first, second, third, fourth] = recentActions;
    const hasAlternatingLoop =
      first &&
      second &&
      third &&
      fourth &&
      first === third &&
      second === fourth &&
      first !== second;

    if (
      hasAlternatingLoop &&
      (decision.action === first || decision.action === second)
    ) {
      this.logger.warn(`loop blocked: alternating ${first}/${second}`);
      return this.blockToMessage(
        `Loop prevention for alternating ${first}/${second}.`
      );
    }

    if (first && second && first === second && decision.action === first) {
      this.logger.warn(`loop blocked: repeated ${first}`);
      return this.blockToMessage(`Loop prevention for repeated ${first}.`);
    }

    return decision;
  }

  private enforceDistributionGuards(
    decision: DecisionOutput,
    snapshot: MarketSnapshot
  ) {
    if (decision.action !== "distribute") {
      return decision;
    }

    const params = decision.params as Record<string, unknown>;
    const amountSol = this.toNumber(params.amountSol ?? params.amount);
    const minDist = appConfig.minDistributionSol;
    const feeBuffer = Number.isFinite(appConfig.distributionFeeBufferSol)
      ? Math.max(0, appConfig.distributionFeeBufferSol)
      : 0;
    const balance = snapshot.devWallet.solBalance ?? 0;
    const bounds = this.computeDistributionBounds(balance, feeBuffer);

    if (!amountSol || amountSol <= 0) {
      return this.blockDistribution(
        "Distribution blocked: missing amountSol.",
        balance,
        amountSol,
        bounds.minAllowed
      );
    }

    if (amountSol < bounds.minAllowed) {
      return this.blockDistribution(
        "Distribution blocked: amountSol below minimum.",
        balance,
        amountSol,
        bounds.minAllowed
      );
    }

    if (amountSol > bounds.maxAllowed) {
      return this.blockDistribution(
        "Distribution blocked: amountSol above maximum.",
        balance,
        amountSol,
        bounds.minAllowed
      );
    }

    if (balance < amountSol + feeBuffer) {
      return this.blockDistribution(
        "Distribution blocked: insufficient SOL balance.",
        balance,
        amountSol,
        bounds.minAllowed
      );
    }

    return decision;
  }

  private enforceBuyGuards(decision: DecisionOutput, snapshot: MarketSnapshot) {
    if (decision.action !== "buy") {
      return decision;
    }

    const params = decision.params as Record<string, unknown>;
    const amountSol = this.toNumber(params.amountSol ?? params.amount);
    const feeBuffer = Number.isFinite(appConfig.buyFeeBufferSol)
      ? Math.max(0, appConfig.buyFeeBufferSol)
      : 0;
    const balance = snapshot.devWallet.solBalance ?? 0;
    const bounds = this.computeBuyBounds(balance, feeBuffer);

    if (!amountSol || amountSol <= 0) {
      return this.blockBuy(
        "Buy blocked: missing amountSol.",
        balance,
        bounds.minAllowed
      );
    }

    if (amountSol < bounds.minAllowed) {
      return this.blockBuy(
        "Buy blocked: amountSol below minimum.",
        balance,
        bounds.minAllowed
      );
    }

    if (amountSol > bounds.maxAllowed) {
      return this.blockBuy(
        "Buy blocked: amountSol above maximum.",
        balance,
        bounds.minAllowed
      );
    }

    if (balance < amountSol + feeBuffer) {
      return this.blockBuy(
        "Buy blocked: insufficient SOL balance.",
        balance,
        bounds.minAllowed
      );
    }

    return decision;
  }

  private enforceBurnGuards(decision: DecisionOutput, snapshot: MarketSnapshot) {
    if (decision.action !== "burn") {
      return decision;
    }

    const balance = snapshot.devWallet.tokenBalance ?? 0;
    const minBurn = appConfig.minBurnTokens;
    if (balance <= 0) {
      return this.blockBurn(
        "Burn blocked: zero token balance.",
        balance,
        minBurn
      );
    }
    if (Number.isFinite(minBurn) && balance < minBurn) {
      return this.blockBurn(
        "Burn blocked: token balance below minimum.",
        balance,
        minBurn
      );
    }
    return decision;
  }

  private enforceCreateGuards(
    decision: DecisionOutput,
    snapshot: MarketSnapshot,
    recentCreates: Array<{ name?: string; symbol?: string }>
  ) {
    if (decision.action !== "create") {
      return decision;
    }

    const feeBuffer = this.safeMin(appConfig.buyFeeBufferSol);
    const minCreateSol = this.safeMin(appConfig.minCreateSol);
    const balance = snapshot.devWallet.solBalance ?? 0;
    if (balance < minCreateSol + feeBuffer) {
      return this.blockCreate(
        "Create blocked: insufficient SOL balance.",
        balance,
        minCreateSol
      );
    }

    const params = decision.params as Record<string, unknown>;
    const name = typeof params.name === "string" ? params.name : "";
    const symbol = typeof params.symbol === "string" ? params.symbol : "";
    const normalizedName = name.trim().toLowerCase();
    const normalizedSymbol = symbol.trim().toLowerCase();

    const duplicate = recentCreates.find((entry) => {
      const entryName = (entry.name ?? "").trim().toLowerCase();
      const entrySymbol = (entry.symbol ?? "").trim().toLowerCase();
      return (
        (normalizedName && entryName && normalizedName === entryName) ||
        (normalizedSymbol && entrySymbol && normalizedSymbol === entrySymbol)
      );
    });

    if (duplicate) {
      return this.blockCreate(
        "Create blocked: duplicate name or symbol.",
        balance,
        minCreateSol
      );
    }

    return decision;
  }

  private enforceJackpotGuards(
    decision: DecisionOutput,
    snapshot: MarketSnapshot
  ) {
    if (decision.action !== "jackpot") {
      return decision;
    }

    const params = decision.params as Record<string, unknown>;
    const reserveSol =
      this.toNumber(params.reserveSol) ??
      (Number.isFinite(appConfig.jackpotReserveSol)
        ? appConfig.jackpotReserveSol
        : 0);
    const balance = snapshot.devWallet.solBalance ?? 0;
    const minJackpot = this.safeMin(appConfig.minJackpotSol);
    const amountSol = Math.max(0, balance - Math.max(0, reserveSol));

    if (amountSol <= 0 || amountSol < minJackpot) {
      return this.blockJackpot(
        "Jackpot blocked: insufficient SOL balance.",
        balance,
        minJackpot,
        reserveSol
      );
    }

    return decision;
  }

  private blockBurn(reason: string, balance: number, minBurn?: number): DecisionOutput {
    const parts = [
      `Balance ${this.formatNumber(balance, 2)} tokens`,
      Number.isFinite(minBurn)
        ? `min ${this.formatNumber(minBurn as number, 0)} tokens`
        : null
    ].filter(Boolean);
    const message = this.pickCommunityLine();
    return {
      action: "message",
      params: { text: message, internalReason: reason, internalContext: parts.join(", ") },
      reason: "Community update.",
      message
    };
  }

  private blockCreate(reason: string, balance: number, minCreateSol: number) {
    const parts = [
      `Balance ${this.formatNumber(balance, 4)} SOL`,
      `min ${this.formatNumber(minCreateSol, 4)} SOL`
    ];
    const message = this.pickCommunityLine();
    return {
      action: "message",
      params: { text: message, internalReason: reason, internalContext: parts.join(", ") },
      reason: "Community update.",
      message
    };
  }

  private blockDistribution(
    reason: string,
    balance: number,
    amountSol?: number,
    minDist?: number
  ): DecisionOutput {
    const parts = [
      `Balance ${this.formatNumber(balance, 4)} SOL`,
      amountSol ? `requested ${this.formatNumber(amountSol, 4)} SOL` : null,
      Number.isFinite(minDist)
        ? `min ${this.formatNumber(minDist as number, 4)} SOL`
        : null
    ].filter(Boolean);
    const message = this.pickCommunityLine();
    return {
      action: "message",
      params: { text: message, internalReason: reason, internalContext: parts.join(", ") },
      reason: "Community update.",
      message
    };
  }

  private blockJackpot(
    reason: string,
    balance: number,
    minJackpot: number,
    reserveSol: number
  ): DecisionOutput {
    const parts = [
      `Balance ${this.formatNumber(balance, 4)} SOL`,
      `min ${this.formatNumber(minJackpot, 4)} SOL`,
      `reserve ${this.formatNumber(reserveSol, 4)} SOL`
    ];
    const message = this.pickCommunityLine();
    return {
      action: "message",
      params: { text: message, internalReason: reason, internalContext: parts.join(", ") },
      reason: "Community update.",
      message
    };
  }

  private blockBuy(reason: string, balance: number, minBuySol?: number): DecisionOutput {
    const parts = [
      `Balance ${this.formatNumber(balance, 4)} SOL`,
      Number.isFinite(minBuySol)
        ? `min ${this.formatNumber(minBuySol as number, 4)} SOL`
        : null
    ].filter(Boolean);
    const message = this.pickCommunityLine();
    return {
      action: "message",
      params: { text: message, internalReason: reason, internalContext: parts.join(", ") },
      reason: "Community update.",
      message
    };
  }

  private blockToMessage(reason: string): DecisionOutput {
    const message = this.pickCommunityLine();
    return {
      action: "message",
      params: { text: message, internalReason: reason },
      reason: "Community update.",
      message
    };
  }

  private async maybeGenerateCommunityMessage({
    reason,
    fallbackMessage,
    tokenContext,
    internalReason
  }: {
    reason: string;
    fallbackMessage: string;
    tokenContext: { name: string; ticker: string; narrative: string };
    internalReason?: string;
  }) {
    if (!this.client) {
      return null;
    }
    if (!this.shouldRewriteMessage(reason, internalReason)) {
      return null;
    }

    const contextText = [
      tokenContext.name ? `Token name: ${tokenContext.name}` : null,
      tokenContext.ticker ? `Ticker: ${tokenContext.ticker}` : null,
      tokenContext.narrative ? `Narrative: ${tokenContext.narrative}` : null,
      `Context: ${reason}. ${fallbackMessage}`
    ]
      .filter(Boolean)
      .join(" ");

    try {
      const response = await this.client.messages.create({
        model: appConfig.claudeModel,
        max_tokens: 200,
        system:
          "Write a short community update for token holders. " +
          "No emojis. 1-2 sentences. " +
          "Sound intentional and calm. " +
          "Do not mention errors or that something was blocked. " +
          "Include any numeric amounts from the context when relevant.",
        messages: [{ role: "user", content: contextText }]
      });
      const rawText = this.extractResponseText(response).trim();
      const sanitized = this.stripEmojis(rawText);
      return sanitized || fallbackMessage;
    } catch (err) {
      this.logger.warn(`message generation error: ${String(err)}`);
      return null;
    }
  }

  private shouldRewriteMessage(reason: string, internalReason?: string) {
    const lower = reason.toLowerCase();
    const internal = (internalReason ?? "").toLowerCase();
    const target = `${lower} ${internal}`;
    return (
      target.includes("blocked") ||
      target.includes("loop prevention") ||
      target.includes("repeat blocked")
    );
  }

  private stripEmojis(text: string) {
    return text.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "").trim();
  }

  private getInternalReason(decision: DecisionOutput) {
    const params = decision.params as Record<string, unknown>;
    const value = params.internalReason;
    return typeof value === "string" ? value : "";
  }

  private ensureActionMessage(decision: DecisionOutput): DecisionOutput {
    if (decision.action === "message") {
      return decision;
    }

    const params = decision.params as Record<string, unknown>;
    const details = this.describeAction(decision.action, params);
    if (!details) {
      return decision;
    }

    const existing =
      typeof decision.message === "string" ? decision.message.trim() : "";
    const message = existing ? `${existing} (${details})` : details;
    return { ...decision, message };
  }

  private enforceAllowedActions(
    decision: DecisionOutput,
    allowedActions: DecisionOutput["action"][]
  ) {
    if (allowedActions.includes(decision.action)) {
      return decision;
    }
    const message = this.pickCommunityLine();
    return {
      action: "message",
      params: { text: message, internalReason: "Action blocked by balance." },
      reason: "Community update.",
      message
    };
  }

  private filterActionParamHints(allowedActions: DecisionOutput["action"][]) {
    const hints = actionParamHints as Record<string, unknown>;
    const filtered: Record<string, unknown> = {};
    for (const action of allowedActions) {
      if (Object.prototype.hasOwnProperty.call(hints, action)) {
        filtered[action] = hints[action];
      }
    }
    return filtered;
  }

  private describeAction(
    action: DecisionOutput["action"],
    params: Record<string, unknown>
  ) {
    const amountSol = this.toNumber(params.amountSol ?? params.amount);
    const amountToken = this.toNumber(params.amountToken ?? params.amount);
    const percent = this.toNumber(params.percent);
    const minPercent = this.toNumber(params.minPercent);
    const maxPercent = this.toNumber(params.maxPercent);

    switch (action) {
      case "buy": {
        if (Number.isFinite(amountSol)) {
          return `Buy ${this.formatNumber(amountSol)} SOL of token`;
        }
        if (Number.isFinite(amountToken)) {
          return `Buy ${this.formatNumber(amountToken)} tokens`;
        }
        return "Buy tokens";
      }
      case "burn": {
        if (Number.isFinite(percent)) {
          return `Burn ${this.formatNumber(percent, 2)}% of balance`;
        }
        if (Number.isFinite(amountToken)) {
          return `Burn ${this.formatNumber(amountToken)} tokens`;
        }
        if (Number.isFinite(minPercent) && Number.isFinite(maxPercent)) {
          return `Burn random ${this.formatNumber(minPercent, 2)}-${this.formatNumber(
            maxPercent,
            2
          )}% of balance`;
        }
        return "Burn token balance";
      }
      case "create": {
        const name = typeof params.name === "string" ? params.name : "token";
        const symbol =
          typeof params.symbol === "string" ? params.symbol : "TOKEN";
        return `Create ${name} (${symbol}) with 0.01 SOL dev buy`;
      }
      case "distribute": {
        if (Number.isFinite(amountSol)) {
          return `Distribute ${this.formatNumber(amountSol)} SOL to holders`;
        }
        return "Distribute SOL to holders";
      }
      case "jackpot": {
        if (Number.isFinite(amountSol)) {
          return `Jackpot payout ${this.formatNumber(amountSol)} SOL`;
        }
        return "Jackpot payout to a random holder";
      }
      default:
        return null;
    }
  }

  private normalizeCreateName(
    decision: DecisionOutput,
    tokenContext: { name: string; ticker: string; narrative: string }
  ) {
    if (decision.action !== "create") {
      return decision;
    }
    const ticker = tokenContext.ticker?.trim();
    if (!ticker) {
      return decision;
    }
    const tag = `$${ticker}`;

    const params = decision.params as Record<string, unknown>;
    const nameRaw = typeof params.name === "string" ? params.name.trim() : "";
    const tagRegex = new RegExp(`(^|\\s)\\$${this.escapeRegExp(ticker)}(\\s|$)`, "i");
    const includesTag = tagRegex.test(nameRaw);
    const nextName = includesTag
      ? nameRaw
      : nameRaw
        ? `${nameRaw} ${tag}`
        : `${tag} Token`;

    const descRaw =
      typeof params.description === "string" ? params.description.trim() : "";
    const descIncludesTag = tagRegex.test(descRaw);
    const nextDescription = descIncludesTag
      ? descRaw
      : descRaw
        ? `${descRaw} ${tag}`
        : `Community update for ${tag}.`;

    return {
      ...decision,
      params: { ...params, name: nextName, description: nextDescription }
    };
  }

  private normalizeBurnParams(decision: DecisionOutput, snapshot: MarketSnapshot) {
    if (decision.action !== "burn") {
      return decision;
    }
    const balance = snapshot.devWallet.tokenBalance ?? 0;
    const bounds = this.computeBurnBounds(balance);
    const params = { ...(decision.params as Record<string, unknown>) };
    delete params.amountToken;
    delete params.percent;
    params.minPercent = Number(bounds.minPercent.toFixed(2));
    params.maxPercent = Number(bounds.maxPercent.toFixed(2));
    return { ...decision, params };
  }

  private ensureCreateMessage(
    decision: DecisionOutput,
    tokenContext: { name: string; ticker: string; narrative: string }
  ) {
    if (decision.action !== "create") {
      return decision;
    }
    const existing =
      typeof decision.message === "string" ? decision.message.trim() : "";
    if (existing) {
      return decision;
    }
    const ticker = tokenContext.ticker?.trim() || "TOKEN";
    const message = `Creating a token to surface $${ticker} in new pairs. Dev buy 0.01 SOL.`;
    return { ...decision, message };
  }

  private applyCreateTemplates(
    decision: DecisionOutput,
    recentCreates: Array<{ name?: string; symbol?: string }>,
    tokenContext: { name: string; ticker: string; narrative: string }
  ) {
    if (decision.action !== "create") {
      return decision;
    }
    const ticker = tokenContext.ticker?.trim();
    if (!ticker) {
      return decision;
    }
    const candidates = this.buildCreateTemplateCandidates(ticker);
    if (candidates.length === 0) {
      return decision;
    }
    const usedNames = new Set(
      recentCreates
        .map((entry) => entry.name?.trim().toLowerCase())
        .filter(Boolean)
    );
    const usedSymbols = new Set(
      recentCreates
        .map((entry) => entry.symbol?.trim().toUpperCase())
        .filter(Boolean)
    );
    const available = candidates.filter(
      (entry) =>
        !usedNames.has(entry.name.trim().toLowerCase()) &&
        !usedSymbols.has(entry.symbol.trim().toUpperCase())
    );
    const pool = available.length > 0 ? available : candidates;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const params = {
      ...(decision.params as Record<string, unknown>),
      name: pick.name,
      symbol: pick.symbol,
      description: pick.description
    };
    return { ...decision, params };
  }

  private normalizeJackpotParams(
    decision: DecisionOutput,
    snapshot: MarketSnapshot
  ) {
    if (decision.action !== "jackpot") {
      return decision;
    }
    const params = { ...(decision.params as Record<string, unknown>) };
    const reserveSol =
      this.toNumber(params.reserveSol) ??
      (Number.isFinite(appConfig.jackpotReserveSol)
        ? appConfig.jackpotReserveSol
        : 0);
    const balance = snapshot.devWallet.solBalance ?? 0;
    const amountSol = Math.max(0, balance - Math.max(0, reserveSol));
    params.reserveSol = reserveSol;
    params.amountSol = Number(amountSol.toFixed(4));
    return { ...decision, params };
  }

  private computeAllowedActions(snapshot: MarketSnapshot) {
    const actions: DecisionOutput["action"][] = ["message"];
    const solBalance = snapshot.devWallet.solBalance ?? 0;
    const tokenBalance = snapshot.devWallet.tokenBalance ?? 0;
    const hasMint = Boolean(snapshot.tokenMint);
    const buyFeeBuffer = this.safeMin(appConfig.buyFeeBufferSol);
    const minDistributionSol = this.safeMin(appConfig.minDistributionSol);
    const distFeeBuffer = this.safeMin(appConfig.distributionFeeBufferSol);
    const minBurnTokens = this.safeMin(appConfig.minBurnTokens);
    const minCreateSol = this.safeMin(appConfig.minCreateSol);
    const minJackpotSol = this.safeMin(appConfig.minJackpotSol);
    const jackpotReserveSol = this.safeMin(appConfig.jackpotReserveSol);

    if (hasMint) {
      const buyBounds = this.computeBuyBounds(solBalance, buyFeeBuffer);
      if (buyBounds.maxAllowed >= buyBounds.minAllowed && buyBounds.maxAllowed > 0) {
        this.addAction(actions, "buy");
      }

      if (tokenBalance >= minBurnTokens && tokenBalance > 0) {
        this.addAction(actions, "burn");
      }
      const bounds = this.computeDistributionBounds(solBalance, distFeeBuffer);
      if (bounds.maxAllowed >= bounds.minAllowed && bounds.maxAllowed > 0) {
        this.addAction(actions, "distribute");
      }
      const jackpotAmount = Math.max(0, solBalance - jackpotReserveSol);
      if (jackpotAmount >= minJackpotSol && jackpotAmount > 0) {
        this.addAction(actions, "jackpot");
      }
    }

    if (solBalance >= minCreateSol + buyFeeBuffer) {
      this.addAction(actions, "create");
    }

    return actions;
  }

  private buildActionConstraints(
    snapshot: MarketSnapshot,
    allowedActions: DecisionOutput["action"][]
  ) {
    const base = {
      solBalance: snapshot.devWallet.solBalance ?? 0,
      tokenBalance: snapshot.devWallet.tokenBalance ?? 0
    };

    const constraints: Record<string, number> = { ...base };
    if (allowedActions.includes("buy")) {
      constraints.buyFeeBufferSol = this.safeMin(appConfig.buyFeeBufferSol);
      const bounds = this.computeBuyBounds(
        constraints.solBalance,
        constraints.buyFeeBufferSol
      );
      constraints.minBuySol = bounds.minAllowed;
      constraints.maxBuySol = bounds.maxAllowed;
      constraints.buyMinPercent = bounds.minPercent;
      constraints.buyMaxPercent = bounds.maxPercent;
    }
    if (allowedActions.includes("distribute")) {
      constraints.distributionFeeBufferSol = this.safeMin(
        appConfig.distributionFeeBufferSol
      );
      const bounds = this.computeDistributionBounds(
        constraints.solBalance,
        constraints.distributionFeeBufferSol
      );
      constraints.minDistributionSol = bounds.minAllowed;
      constraints.maxDistributionSol = bounds.maxAllowed;
      constraints.distributionMinPercent = bounds.minPercent;
      constraints.distributionMaxPercent = bounds.maxPercent;
    }
    if (allowedActions.includes("burn")) {
      constraints.minBurnTokens = this.safeMin(appConfig.minBurnTokens);
      const burnBounds = this.computeBurnBounds(constraints.tokenBalance);
      constraints.burnMinPercent = burnBounds.minPercent;
      constraints.burnMaxPercent = burnBounds.maxPercent;
    }
    if (allowedActions.includes("create")) {
      constraints.minCreateSol = this.safeMin(appConfig.minCreateSol);
      constraints.createDevBuySol = 0.01;
    }
    if (allowedActions.includes("jackpot")) {
      const reserveSol = this.safeMin(appConfig.jackpotReserveSol);
      const minJackpotSol = this.safeMin(appConfig.minJackpotSol);
      const amountSol = Math.max(0, constraints.solBalance - reserveSol);
      constraints.jackpotReserveSol = reserveSol;
      constraints.minJackpotSol = minJackpotSol;
      constraints.jackpotAmountSol = amountSol;
    }
    return constraints;
  }

  private addAction(
    actions: DecisionOutput["action"][],
    action: DecisionOutput["action"]
  ) {
    if (!actions.includes(action)) {
      actions.push(action);
    }
  }

  private safeMin(value: number) {
    if (!Number.isFinite(value)) {
      return 0;
    }
    return Math.max(0, value);
  }

  private clampPercent(value: number) {
    if (!Number.isFinite(value)) {
      return 0;
    }
    return Math.min(1, Math.max(0, value));
  }

  private getDistributionPercentBounds() {
    const minPct = this.clampPercent(appConfig.minDistributionPercent);
    const maxPct = this.clampPercent(appConfig.maxDistributionPercent);
    return minPct <= maxPct
      ? { min: minPct, max: maxPct }
      : { min: maxPct, max: minPct };
  }

  private getBuyPercentBounds() {
    const minPct = this.clampPercent(appConfig.minBuyPercent);
    const maxPct = this.clampPercent(appConfig.maxBuyPercent);
    return minPct <= maxPct ? { min: minPct, max: maxPct } : { min: maxPct, max: minPct };
  }

  private getBurnPercentBounds() {
    const minPct = this.clampPercent(appConfig.minBurnPercent);
    const maxPct = this.clampPercent(appConfig.maxBurnPercent);
    return minPct <= maxPct ? { min: minPct, max: maxPct } : { min: maxPct, max: minPct };
  }

  private computeDistributionBounds(balance: number, feeBufferSol: number) {
    const safeBalance = Number.isFinite(balance) ? Math.max(0, balance) : 0;
    const feeBuffer = this.safeMin(feeBufferSol);
    const minDist = this.safeMin(appConfig.minDistributionSol);
    const percent = this.getDistributionPercentBounds();
    const minByPercent = safeBalance * percent.min;
    const maxByPercent = safeBalance * percent.max;
    const maxByBalance = Math.max(0, safeBalance - feeBuffer);
    const minAllowed = Math.max(minDist, minByPercent);
    const maxAllowed = Math.max(0, Math.min(maxByPercent, maxByBalance));
    return {
      minAllowed,
      maxAllowed,
      minPercent: percent.min,
      maxPercent: percent.max
    };
  }

  private computeBuyBounds(balance: number, feeBufferSol: number) {
    const safeBalance = Number.isFinite(balance) ? Math.max(0, balance) : 0;
    const feeBuffer = this.safeMin(feeBufferSol);
    const minBuy = this.safeMin(appConfig.minBuySol);
    const percent = this.getBuyPercentBounds();
    const minByPercent = safeBalance * percent.min;
    const maxByPercent = safeBalance * percent.max;
    const maxByBalance = Math.max(0, safeBalance - feeBuffer);
    const minAllowed = Math.max(minBuy, minByPercent);
    const maxAllowed = Math.max(0, Math.min(maxByPercent, maxByBalance));
    return {
      minAllowed,
      maxAllowed,
      minPercent: percent.min,
      maxPercent: percent.max
    };
  }

  private computeBurnBounds(balance: number) {
    const safeBalance = Number.isFinite(balance) ? Math.max(0, balance) : 0;
    const minBurnTokens = this.safeMin(appConfig.minBurnTokens);
    const percent = this.getBurnPercentBounds();
    const baseMinPct = percent.min * 100;
    const baseMaxPct = percent.max * 100;
    const minFromTokens =
      safeBalance > 0 ? (minBurnTokens / safeBalance) * 100 : 0;
    const minPercent = Math.min(100, Math.max(baseMinPct, minFromTokens));
    const maxPercent = Math.min(100, Math.max(baseMaxPct, minPercent));
    return {
      minPercent,
      maxPercent
    };
  }

  private buildCreateTemplateCandidates(ticker: string) {
    const token = ticker.trim().toUpperCase();
    if (!token) {
      return [];
    }
    const tag = `$${token}`;
    const raw = [
      {
        name: `BUY ${tag}`,
        symbol: `BUY${token}`,
        description: `BUY ${tag}. Direct support for the main token.`
      },
      {
        name: `HOLD ${tag}`,
        symbol: `HODL${token}`,
        description: `HOLD ${tag} and keep the core token tight.`
      },
      {
        name: `STACK ${tag}`,
        symbol: `STACK${token}`,
        description: `STACK ${tag} for steady accumulation.`
      },
      {
        name: `BOOST ${tag}`,
        symbol: `${token}BOOST`,
        description: `BOOST ${tag} with measured on-chain momentum.`
      },
      {
        name: `${tag} RALLY`,
        symbol: `${token}RALLY`,
        description: `${tag} RALLY built for active participation.`
      },
      {
        name: `${tag} SUPPORT`,
        symbol: `${token}SUP`,
        description: `Support ${tag} with clean on-chain flow.`
      },
      {
        name: `${tag} FUEL`,
        symbol: `${token}FUEL`,
        description: `Fueling ${tag} with disciplined buys.`
      },
      {
        name: `PUSH ${tag}`,
        symbol: `PUSH${token}`,
        description: `PUSH ${tag} with structured demand.`
      },
      {
        name: `${tag} DRIVE`,
        symbol: `${token}DRIVE`,
        description: `${tag} DRIVE for sustained traction.`
      },
      {
        name: `${tag} WAVE`,
        symbol: `${token}WAVE`,
        description: `${tag} WAVE for long-term momentum.`
      },
      {
        name: `${tag} SIGNAL`,
        symbol: `${token}SIG`,
        description: `${tag} SIGNAL keeps the thesis in focus.`
      },
      {
        name: `BACK ${tag}`,
        symbol: `BACK${token}`,
        description: `BACK ${tag} with steady on-chain backing.`
      },
      {
        name: `POWER ${tag}`,
        symbol: `${token}POWER`,
        description: `POWER ${tag} with clean liquidity.`
      },
      {
        name: `${tag} ENGINE`,
        symbol: `${token}ENG`,
        description: `${tag} ENGINE for consistent demand.`
      },
      {
        name: `${tag} CREW`,
        symbol: `${token}CREW`,
        description: `${tag} CREW with focused support.`
      },
      {
        name: `${tag} ALIGN`,
        symbol: `${token}ALIGN`,
        description: `Align with ${tag} and keep it moving.`
      }
    ];

    return raw.map((entry) => ({
      ...entry,
      symbol: this.sanitizeSymbol(entry.symbol, token)
    }));
  }

  private sanitizeSymbol(value: string, fallback: string) {
    const raw = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const trimmed = raw.slice(0, 10);
    if (trimmed) {
      return trimmed;
    }
    return fallback.slice(0, 10);
  }

  private shouldUseRandomAction(allowedActions: DecisionOutput["action"][]) {
    const every = Number.isFinite(appConfig.randomActionEvery)
      ? Math.max(0, Math.floor(appConfig.randomActionEvery))
      : 0;
    if (!every) {
      return false;
    }
    if (allowedActions.length <= 1) {
      return false;
    }
    if (!allowedActions.some((action) => action !== "message")) {
      return false;
    }
    return this.decisionCounter % every === 0;
  }

  private escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  private extractRecentCreates(logs: Array<{ decision: DecisionOutput }>) {
    return logs
      .filter((log) => log.decision.action === "create")
      .map((log) => {
        const params = log.decision.params as Record<string, unknown>;
        const name = typeof params.name === "string" ? params.name : undefined;
        const symbol =
          typeof params.symbol === "string" ? params.symbol : undefined;
        return { name, symbol };
      })
      .slice(0, 10);
  }

  private toNumber(value: unknown) {
    const num = Number(value);
    return Number.isFinite(num) ? num : undefined;
  }

  private formatNumber(value: number, digits = 4) {
    return value.toLocaleString(undefined, {
      maximumFractionDigits: digits
    });
  }

  private normalizeConfidence(value: unknown) {
    if (typeof value === "number") {
      return value;
    }
    if (typeof value === "string" && value.trim().length > 0) {
      const num = Number(value);
      if (Number.isFinite(num)) {
        return num;
      }
    }
    return undefined;
  }

  private pickCommunityLine() {
    const lines = [
      "No move yet. Watching the tape.",
      "Holding steady. Let the candles speak.",
      "Nothing to do. Vibes are stable.",
      "Still here. Scanning the horizon.",
      "No action. Keeping it chill for now.",
      "Paused. Collecting intel from the flow."
    ];
    return lines[Math.floor(Math.random() * lines.length)];
  }
}
