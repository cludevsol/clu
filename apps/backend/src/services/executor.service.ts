import { Injectable, Logger } from "@nestjs/common";
import { DecisionOutput, ExecutionResult } from "@aicrypto/shared";
import { appConfig } from "../config";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction
} from "@solana/web3.js";
import bs58 from "bs58";
import { MarketService } from "./market.service";
import { promises as fs } from "fs";
import path from "path";
import {
  createBurnInstruction,
  getAssociatedTokenAddress
} from "@solana/spl-token";

const TOKEN_PROGRAM_ID = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);
const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
);
const TOKEN_ACCOUNT_SIZE = 165;

@Injectable()
export class ExecutorService {
  private readonly logger = new Logger(ExecutorService.name);
  private readonly connection: Connection;

  constructor(private readonly marketService: MarketService) {
    const rpcUrl = appConfig.rpcUrl || "https://api.mainnet-beta.solana.com";
    this.connection = new Connection(rpcUrl, "confirmed");
  }

  async execute(decision: DecisionOutput): Promise<ExecutionResult> {
    this.logger.log(`execute action=${decision.action}`);
    if (appConfig.dryRun && decision.action !== "message") {
      this.logger.warn("execution skipped: DRY_RUN=true");
      return { status: "skipped", details: { reason: "DRY_RUN" } };
    }

    switch (decision.action) {
      case "buy":
        return this.executeTrade(decision);
      case "create":
        return this.executeCreate(decision);
      case "burn":
        return this.executeBurn(decision);
      case "distribute":
        return this.executeDistribution(decision);
      case "jackpot":
        return this.executeJackpot(decision);
      case "message":
        return this.executeMessage(decision);
      default:
        return { status: "error", error: "unknown action" };
    }
  }

  private async executeTrade(decision: DecisionOutput): Promise<ExecutionResult> {
    const signer = this.getSigner();
    if (!signer) {
      return { status: "error", error: "missing WALLET_PRIVATE_KEY" };
    }
    if (decision.action !== "buy") {
      return { status: "error", error: "unsupported action" };
    }

    const params = decision.params as Record<string, unknown>;
    const requestedMint = typeof params.mint === "string" ? params.mint : "";
    const configuredMint = appConfig.tokenMint;
    const mint = configuredMint || requestedMint;
    if (!mint) {
      return { status: "error", error: "missing mint" };
    }
    if (configuredMint && requestedMint && requestedMint !== configuredMint) {
      this.logger.warn(
        `trade mint override: requested ${requestedMint} using ${configuredMint}`
      );
    }

    const amountSol = Number(params.amountSol ?? params.amount);
    const amount = Number.isFinite(amountSol) ? amountSol : undefined;
    if (!amount || amount <= 0) {
      return { status: "error", error: "invalid amount" };
    }

    if (decision.action === "buy") {
      const feeBuffer = Number.isFinite(appConfig.buyFeeBufferSol)
        ? Math.max(0, appConfig.buyFeeBufferSol)
        : 0;
      const latest = this.marketService.getLatestSnapshot();
      const balance = latest.devWallet.solBalance ?? 0;
      const bounds = this.computeBuyBounds(balance, feeBuffer);
      if (amount < bounds.minAllowed) {
        return { status: "error", error: "amountSol below minimum buy range" };
      }
      if (amount > bounds.maxAllowed) {
        return { status: "error", error: "amountSol above maximum buy range" };
      }
      if (amount + feeBuffer > balance) {
        return { status: "error", error: "insufficient SOL balance" };
      }
    }

    const pool = "auto";
    if (typeof params.pool === "string" && params.pool !== "auto") {
      this.logger.warn(`trade pool overridden to auto (requested ${params.pool})`);
    }

    const baseSlippage = Number(params.slippage ?? 10);
    const maxSlippage = Number.isFinite(appConfig.maxSlippagePct)
      ? Math.max(baseSlippage, appConfig.maxSlippagePct)
      : baseSlippage;
    const priorityFee = Number(params.priorityFee ?? 0.0005);

    const attempt = async (slippage: number) => {
      const payload = {
        publicKey: signer.publicKey.toBase58(),
        action: "buy",
        mint,
        denominatedInSol: "true",
        amount,
        slippage,
        priorityFee,
        pool
      };
      if (appConfig.logExecutorPayload) {
        this.logger.log(`trade payload: ${JSON.stringify(payload)}`);
      }

      try {
        const response = await fetch(appConfig.pumpTradeUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });

        if (!response.ok) {
          const body = await response.text().catch(() => "");
          this.logger.warn(
            `trade error: ${response.status} ${response.statusText} ${body}`
          );
          return {
            status: "error" as const,
            error: `trade-local status ${response.status} ${body}`.trim()
          };
        }

        const data = await response.arrayBuffer();
        const tx = VersionedTransaction.deserialize(new Uint8Array(data));
        tx.sign([signer]);
        const signature = await this.connection.sendTransaction(tx);
        this.logger.log(`trade success: ${signature}`);
        return { status: "success" as const, signature };
      } catch (err) {
        this.logger.warn(`trade error: ${String(err)}`);
        return {
          status: "error" as const,
          error: String(err?.message ?? err)
        };
      }
    };

    let result = await attempt(baseSlippage);
    if (
      result.status === "error" &&
      this.isSlippageError(result.error) &&
      baseSlippage < maxSlippage
    ) {
      const bumped = Math.min(
        maxSlippage,
        Math.max(baseSlippage + 2, baseSlippage * 2)
      );
      this.logger.warn(
        `trade retry: slippage ${baseSlippage} -> ${bumped}`
      );
      result = await attempt(bumped);
    }

    return result;
  }

  private isSlippageError(message?: string) {
    if (!message) {
      return false;
    }
    const lower = message.toLowerCase();
    return (
      lower.includes("exceededslippage") ||
      lower.includes("too much sol required") ||
      lower.includes("slippage")
    );
  }

  private async executeCreate(decision: DecisionOutput): Promise<ExecutionResult> {
    const signer = this.getSigner();
    if (!signer) {
      return { status: "error", error: "missing WALLET_PRIVATE_KEY" };
    }

    const params = decision.params as Record<string, unknown>;
    const name = String(params.name ?? "");
    const symbol = String(params.symbol ?? "");
    const description = String(params.description ?? "");

    if (!name || !symbol || !description) {
      return { status: "error", error: "missing metadata fields" };
    }

    const minCreateSol = appConfig.minCreateSol;
    const feeBuffer = Number.isFinite(appConfig.buyFeeBufferSol)
      ? Math.max(0, appConfig.buyFeeBufferSol)
      : 0;
    const latest = this.marketService.getLatestSnapshot();
    const balance = latest.devWallet.solBalance ?? 0;
    if (Number.isFinite(minCreateSol) && balance < minCreateSol + feeBuffer) {
      return { status: "error", error: "insufficient SOL for create" };
    }

    const devBuySol = 0.01;
    if (appConfig.logExecutorPayload) {
      this.logger.log(
        `create payload: name=${name} symbol=${symbol} devBuySol=${devBuySol}`
      );
    }

    const imageLoad = await this.loadImageBlob(params);
    if (!imageLoad.blob) {
      if (imageLoad.error) {
        this.logger.warn(`create image load failed: ${imageLoad.error}`);
      }
      return {
        status: "error",
        error: imageLoad.error ?? "missing image for create"
      };
    }
    if (appConfig.logExecutorPayload && imageLoad.source) {
      this.logger.log(`create image source: ${imageLoad.source}`);
    }

    const formData = new FormData();
    formData.append("file", imageLoad.blob, "token.png");
    formData.append("name", name);
    formData.append("symbol", symbol);
    formData.append("description", description);

    if (params.twitter) {
      formData.append("twitter", String(params.twitter));
    }
    if (params.telegram) {
      formData.append("telegram", String(params.telegram));
    }
    if (params.website) {
      formData.append("website", String(params.website));
    }
    formData.append("showName", "true");

    try {
      const metadataResponse = await fetch(appConfig.pumpIpfsUrl, {
        method: "POST",
        body: formData
      });

      if (!metadataResponse.ok) {
        const body = await metadataResponse.text().catch(() => "");
        this.logger.warn(
          `ipfs error: ${metadataResponse.status} ${metadataResponse.statusText} ${body}`
        );
        return {
          status: "error",
          error: `ipfs status ${metadataResponse.status}`
        };
      }

      const metadataResponseJSON = (await metadataResponse.json()) as {
        metadata?: { name: string; symbol: string };
        metadataUri?: string;
      };

      if (!metadataResponseJSON.metadataUri) {
        return { status: "error", error: "missing metadataUri" };
      }

      const mintKeypair = Keypair.generate();

      const tradePayload = {
        publicKey: signer.publicKey.toBase58(),
        action: "create",
        tokenMetadata: {
          name: metadataResponseJSON.metadata?.name ?? name,
          symbol: metadataResponseJSON.metadata?.symbol ?? symbol,
          uri: metadataResponseJSON.metadataUri
        },
        mint: mintKeypair.publicKey.toBase58(),
        denominatedInSol: "true",
        amount: devBuySol,
        slippage: Number(params.slippage ?? 10),
        priorityFee: Number(params.priorityFee ?? 0.0005),
        pool: "pump",
        isMayhemMode: "false"
      };

      if (appConfig.logExecutorPayload) {
        this.logger.log(`create trade payload: ${JSON.stringify(tradePayload)}`);
      }

      const response = await fetch(appConfig.pumpTradeUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tradePayload)
      });

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        this.logger.warn(
          `create trade error: ${response.status} ${response.statusText} ${body}`
        );
        return {
          status: "error",
          error: `create trade-local status ${response.status}`
        };
      }

      const data = await response.arrayBuffer();
      const tx = VersionedTransaction.deserialize(new Uint8Array(data));
      tx.sign([mintKeypair, signer]);
      const signature = await this.connection.sendTransaction(tx);
      this.logger.log(
        `create success: ${signature} mint=${mintKeypair.publicKey.toBase58()}`
      );
      return {
        status: "success",
        signature,
        details: { mint: mintKeypair.publicKey.toBase58() }
      };
    } catch (err) {
      this.logger.warn(`create error: ${String(err)}`);
      return { status: "error", error: String(err?.message ?? err) };
    }
  }

  private getSigner(): Keypair | null {
    if (!appConfig.walletPrivateKey) {
      return null;
    }
    try {
      return Keypair.fromSecretKey(bs58.decode(appConfig.walletPrivateKey));
    } catch {
      return null;
    }
  }

  private async executeBurn(decision: DecisionOutput): Promise<ExecutionResult> {
    const signer = this.getSigner();
    if (!signer) {
      return { status: "error", error: "missing WALLET_PRIVATE_KEY" };
    }

    const params = decision.params as Record<string, unknown>;
    const mint = (params.mint as string) || appConfig.tokenMint;
    if (!mint) {
      return { status: "error", error: "missing mint" };
    }

    const latest = this.marketService.getLatestSnapshot();
    const balance = latest.devWallet.tokenBalance || 0;
    if (balance <= 0) {
      return { status: "error", error: "no token balance to burn" };
    }
    if (
      Number.isFinite(appConfig.minBurnTokens) &&
      balance < appConfig.minBurnTokens
    ) {
      return { status: "error", error: "token balance below burn minimum" };
    }

    const explicitAmount = Number(params.amountToken);
    const percent = Number(params.percent);
    const minPercent = Number(params.minPercent ?? 1);
    const maxPercent = Number(params.maxPercent ?? 100);

    let amountUi = 0;
    if (Number.isFinite(explicitAmount) && explicitAmount > 0) {
      amountUi = explicitAmount;
    } else if (Number.isFinite(percent) && percent > 0) {
      amountUi = (balance * percent) / 100;
    } else {
      const safeMin = Math.max(0, Math.min(minPercent, maxPercent, 100));
      const safeMax = Math.max(safeMin, Math.min(maxPercent, 100));
      const min = Math.max(1, safeMin);
      const max = Math.max(min, safeMax);
      const pick = min + Math.random() * (max - min);
      amountUi = (balance * pick) / 100;
    }

    amountUi = Math.min(amountUi, balance);
    if (amountUi <= 0) {
      return { status: "error", error: "invalid burn amount" };
    }

    try {
      if (appConfig.logExecutorPayload) {
        this.logger.log(
          `burn request: mint=${mint} amount=${amountUi.toFixed(6)} balance=${balance}`
        );
      }
      const mintKey = new PublicKey(mint);
      const tokenProgramId = await this.resolveTokenProgramId(mintKey);
      const decimals = await this.getTokenDecimals(mint);
      const baseUnits = BigInt(Math.max(1, Math.round(amountUi * 10 ** decimals)));
      const ata = await getAssociatedTokenAddress(
        mintKey,
        signer.publicKey,
        false,
        tokenProgramId
      );
      const burnIx = createBurnInstruction(
        ata,
        mintKey,
        signer.publicKey,
        baseUnits,
        [],
        tokenProgramId
      );

      const { blockhash } = await this.connection.getLatestBlockhash();
      const message = new TransactionMessage({
        payerKey: signer.publicKey,
        recentBlockhash: blockhash,
        instructions: [burnIx]
      }).compileToV0Message();
      const tx = new VersionedTransaction(message);
      tx.sign([signer]);
      const signature = await this.connection.sendTransaction(tx);
      this.logger.log(
        `burn success: ${signature} amount=${amountUi.toFixed(6)}`
      );
      return { status: "success", signature };
    } catch (err) {
      this.logger.warn(`burn error: ${String(err)}`);
      return { status: "error", error: String(err?.message ?? err) };
    }
  }

  async notifyTelegram(text: string): Promise<ExecutionResult> {
    if (!text.trim()) {
      return { status: "error", error: "missing message text" };
    }

    if (!appConfig.telegramBotToken || !appConfig.telegramChatId) {
      this.logger.warn("telegram message skipped: missing bot token or chat id");
      return {
        status: "skipped",
        details: { reason: "telegram not configured" }
      };
    }

    try {
      const response = await fetch(
        `https://api.telegram.org/bot${appConfig.telegramBotToken}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: appConfig.telegramChatId,
            text,
            disable_web_page_preview: true
          })
        }
      );

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        this.logger.warn(
          `telegram send failed: ${response.status} ${response.statusText} ${body}`
        );
        return {
          status: "error",
          error: `telegram status ${response.status}`
        };
      }

      this.logger.log("telegram message sent");
      return { status: "success", details: { channel: "telegram" } };
    } catch (err) {
      this.logger.warn(`telegram send error: ${String(err)}`);
      return { status: "error", error: String(err?.message ?? err) };
    }
  }

  private async executeMessage(decision: DecisionOutput): Promise<ExecutionResult> {
    const text =
      decision.message ||
      (decision.params as Record<string, unknown>)?.text?.toString() ||
      "";
    return this.notifyTelegram(text);
  }

  private async executeDistribution(
    decision: DecisionOutput
  ): Promise<ExecutionResult> {
    const signer = this.getSigner();
    if (!signer) {
      return { status: "error", error: "missing WALLET_PRIVATE_KEY" };
    }

    const mint = appConfig.tokenMint;
    if (!mint) {
      return { status: "error", error: "missing TOKEN_MINT" };
    }

    const params = decision.params as Record<string, unknown>;
    const requestedSol = this.parseNumber(params.amountSol ?? params.amount);
    if (!requestedSol || requestedSol <= 0) {
      this.logger.warn("distribute error: invalid amountSol");
      return { status: "error", error: "invalid amountSol" };
    }

    if (appConfig.devWallet && appConfig.devWallet !== signer.publicKey.toBase58()) {
      this.logger.warn("DEV_WALLET does not match WALLET_PRIVATE_KEY");
    }

    try {
      const mintKey = new PublicKey(mint);
      const tokenProgramId = await this.resolveTokenProgramId(mintKey);
      const decimals = await this.getTokenDecimals(mint);
      const holders = await this.fetchTokenHolders(mintKey, tokenProgramId);

      const minHolderTokens = appConfig.minHolderTokens;
      const feeBufferSol = this.resolveNumberParam(
        params.feeBufferSol,
        appConfig.distributionFeeBufferSol
      );
      const maxTransfersPerTx = Math.max(
        1,
        Math.floor(
          this.resolveNumberParam(
            params.maxTransfersPerTx,
            appConfig.maxTransfersPerTx
          )
        )
      );

      const excluded = new Set([
        ...appConfig.excludedHolderAddresses,
        ...this.parseExcludeAddresses(params.excludeAddresses)
      ]);

      const devPublicKey = this.resolveDevPublicKey(signer.publicKey);
      const eligible = this.filterEligibleHolders(
        holders,
        devPublicKey,
        decimals,
        minHolderTokens,
        excluded
      );

      if (eligible.length === 0) {
        this.logger.warn(
          `distribute error: no eligible holders (holders=${holders.size} minHolderTokens=${minHolderTokens})`
        );
        return { status: "error", error: "no eligible holders" };
      }

      if (
        Number.isFinite(appConfig.minDistributionSol) &&
        requestedSol < appConfig.minDistributionSol
      ) {
        this.logger.warn(
          `distribute error: amountSol below minimum (${requestedSol} < ${appConfig.minDistributionSol})`
        );
        return { status: "error", error: "amountSol below minimum distribution" };
      }

      const balanceLamports = BigInt(
        await this.connection.getBalance(signer.publicKey)
      );
      const availableLamports = await this.getDistributableLamports(
        signer.publicKey,
        feeBufferSol
      );
      const requestedLamports = this.solToLamports(requestedSol);
      const minPercentLamports = this.percentLamports(
        balanceLamports,
        appConfig.minDistributionPercent
      );
      const maxPercentLamports = this.percentLamports(
        balanceLamports,
        appConfig.maxDistributionPercent
      );
      const minDistLamports = this.solToLamports(
        Number.isFinite(appConfig.minDistributionSol)
          ? Math.max(0, appConfig.minDistributionSol)
          : 0
      );
      const minAllowedLamports = this.maxLamports(
        minDistLamports,
        minPercentLamports
      );
      const maxAllowedLamports = this.minLamports(
        maxPercentLamports,
        availableLamports
      );

      if (maxAllowedLamports <= 0n || maxAllowedLamports < minAllowedLamports) {
        this.logger.warn("distribute error: no valid distribution window");
        return { status: "error", error: "no valid distribution window" };
      }

      if (requestedLamports < minAllowedLamports) {
        this.logger.warn(
          `distribute error: amountSol below minimum range (${requestedLamports.toString()} < ${minAllowedLamports.toString()})`
        );
        return {
          status: "error",
          error: "amountSol below minimum distribution range"
        };
      }

      if (requestedLamports > maxAllowedLamports) {
        this.logger.warn(
          `distribute error: amountSol above maximum range (${requestedLamports.toString()} > ${maxAllowedLamports.toString()})`
        );
        return {
          status: "error",
          error: "amountSol above maximum distribution range"
        };
      }
      if (availableLamports < requestedLamports) {
        this.logger.warn(
          `distribute error: insufficient SOL for distribution (requested=${requestedLamports.toString()} available=${availableLamports.toString()})`
        );
        return { status: "error", error: "insufficient SOL for distribution" };
      }

      if (requestedLamports <= 0n) {
        this.logger.warn("distribute error: insufficient SOL after fee buffer");
        return { status: "error", error: "insufficient SOL after fee buffer" };
      }

      const transfers = this.computeTransfers(eligible, requestedLamports);
      if (transfers.length === 0) {
        this.logger.warn("distribute error: no transfers to execute");
        return { status: "error", error: "no transfers to execute" };
      }

      if (appConfig.logExecutorPayload) {
        this.logger.log(
          `distribute request: holders=${eligible.length} transfers=${transfers.length} ` +
            `amountSol=${this.formatLamports(requestedLamports)}`
        );
      }

      const signatures = await this.sendTransfers(
        signer,
        transfers,
        maxTransfersPerTx
      );
      const signature = signatures[signatures.length - 1];

      return {
        status: "success",
        signature,
        details: {
          recipients: transfers.length,
          totalLamports: requestedLamports.toString(),
          signatures
        }
      };
    } catch (err) {
      this.logger.warn(`distribute error: ${String(err)}`);
      return { status: "error", error: String(err?.message ?? err) };
    }
  }

  private async executeJackpot(
    decision: DecisionOutput
  ): Promise<ExecutionResult> {
    const signer = this.getSigner();
    if (!signer) {
      return { status: "error", error: "missing WALLET_PRIVATE_KEY" };
    }

    const mint = appConfig.tokenMint;
    if (!mint) {
      return { status: "error", error: "missing TOKEN_MINT" };
    }

    const params = decision.params as Record<string, unknown>;
    const reserveSol = this.resolveNumberParam(
      params.reserveSol,
      appConfig.jackpotReserveSol
    );
    const minJackpotSol = Number.isFinite(appConfig.minJackpotSol)
      ? Math.max(0, appConfig.minJackpotSol)
      : 0;

    try {
      const mintKey = new PublicKey(mint);
      const tokenProgramId = await this.resolveTokenProgramId(mintKey);
      const decimals = await this.getTokenDecimals(mint);
      const holders = await this.fetchTokenHolders(mintKey, tokenProgramId);
      const excluded = new Set(appConfig.excludedHolderAddresses);
      const devPublicKey = this.resolveDevPublicKey(signer.publicKey);
      const eligible = this.filterEligibleHolders(
        holders,
        devPublicKey,
        decimals,
        appConfig.minHolderTokens,
        excluded
      );

      if (eligible.length === 0) {
        this.logger.warn("jackpot error: no eligible holders");
        return { status: "error", error: "no eligible holders" };
      }

      const balanceLamports = BigInt(
        await this.connection.getBalance(signer.publicKey)
      );
      const reserveLamports = this.solToLamports(Math.max(0, reserveSol));
      const availableLamports = balanceLamports - reserveLamports;
      const minLamports = this.solToLamports(minJackpotSol);

      if (availableLamports <= 0n || availableLamports < minLamports) {
        this.logger.warn("jackpot error: insufficient SOL balance");
        return { status: "error", error: "insufficient SOL for jackpot" };
      }

      if (availableLamports > BigInt(Number.MAX_SAFE_INTEGER)) {
        return { status: "error", error: "jackpot amount exceeds safe integer" };
      }

      const pick = eligible[Math.floor(Math.random() * eligible.length)];
      if (appConfig.logExecutorPayload) {
        this.logger.log(
          `jackpot request: holder=${pick.owner} amount=${this.formatLamports(
            availableLamports
          )}`
        );
      }

      const transaction = new Transaction();
      transaction.feePayer = signer.publicKey;
      transaction.add(
        SystemProgram.transfer({
          fromPubkey: signer.publicKey,
          toPubkey: new PublicKey(pick.owner),
          lamports: Number(availableLamports)
        })
      );

      const { blockhash, lastValidBlockHeight } =
        await this.connection.getLatestBlockhash("confirmed");
      transaction.recentBlockhash = blockhash;

      const signature = await this.connection.sendTransaction(transaction, [
        signer
      ]);
      await this.connection.confirmTransaction(
        { signature, blockhash, lastValidBlockHeight },
        "confirmed"
      );

      this.logger.log(
        `jackpot success: ${signature} amount=${this.formatLamports(
          availableLamports
        )}`
      );

      return {
        status: "success",
        signature,
        details: {
          recipient: pick.owner,
          amountLamports: availableLamports.toString(),
          reserveSol
        }
      };
    } catch (err) {
      this.logger.warn(`jackpot error: ${String(err)}`);
      return { status: "error", error: String(err?.message ?? err) };
    }
  }

  private parseNumber(value: unknown) {
    const num = Number(value);
    return Number.isFinite(num) ? num : undefined;
  }

  private resolveNumberParam(value: unknown, fallback: number) {
    const parsed = this.parseNumber(value);
    if (parsed === undefined) {
      return Number.isFinite(fallback) ? fallback : 0;
    }
    return parsed;
  }

  private parseExcludeAddresses(value: unknown) {
    if (typeof value !== "string") {
      return [];
    }
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  private resolveDevPublicKey(defaultKey: PublicKey) {
    if (!appConfig.devWallet) {
      return defaultKey;
    }
    try {
      return new PublicKey(appConfig.devWallet);
    } catch {
      this.logger.warn("DEV_WALLET is not a valid public key");
      return defaultKey;
    }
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

  private async fetchTokenHolders(
    mintKey: PublicKey,
    programId: PublicKey
  ) {
    const filters = [{ memcmp: { offset: 0, bytes: mintKey.toBase58() } }];
    if (programId.equals(TOKEN_PROGRAM_ID)) {
      filters.unshift({ dataSize: TOKEN_ACCOUNT_SIZE });
    }

    const accounts = await this.connection.getParsedProgramAccounts(programId, {
      filters
    });

    const holders = new Map<string, bigint>();
    for (const account of accounts) {
      const parsed = account.account.data?.parsed;
      const info = parsed?.info;
      if (!info) {
        continue;
      }
      const owner = info.owner;
      const amount = BigInt(info.tokenAmount?.amount || "0");
      if (!owner || amount <= 0n) {
        continue;
      }
      holders.set(owner, (holders.get(owner) || 0n) + amount);
    }
    return holders;
  }

  private filterEligibleHolders(
    holders: Map<string, bigint>,
    devPublicKey: PublicKey,
    decimals: number,
    minHolderTokens: number,
    excluded: Set<string>
  ) {
    const minTokens = Number.isFinite(minHolderTokens)
      ? Math.max(0, Math.floor(minHolderTokens))
      : 0;
    const minAmount = BigInt(minTokens) * 10n ** BigInt(decimals);

    const eligible: Array<{ owner: string; amount: bigint }> = [];
    for (const [owner, amount] of holders.entries()) {
      if (owner === devPublicKey.toBase58()) {
        continue;
      }
      if (excluded.has(owner)) {
        continue;
      }
      if (amount >= minAmount) {
        eligible.push({ owner, amount });
      }
    }
    return eligible;
  }

  private async getDistributableLamports(
    owner: PublicKey,
    feeBufferSol: number
  ) {
    const balance = BigInt(await this.connection.getBalance(owner));
    const bufferLamports = this.solToLamports(Math.max(0, feeBufferSol));
    const distributable = balance - bufferLamports;
    return distributable > 0n ? distributable : 0n;
  }

  private solToLamports(amountSol: number) {
    const lamports = Math.floor(amountSol * LAMPORTS_PER_SOL);
    return BigInt(Math.max(0, lamports));
  }

  private clampPercent(value: number) {
    if (!Number.isFinite(value)) {
      return 0;
    }
    return Math.min(1, Math.max(0, value));
  }

  private percentLamports(total: bigint, percent: number) {
    const clamped = this.clampPercent(percent);
    const basisPoints = BigInt(Math.round(clamped * 10000));
    return (total * basisPoints) / 10000n;
  }

  private minLamports(a: bigint, b: bigint) {
    return a < b ? a : b;
  }

  private maxLamports(a: bigint, b: bigint) {
    return a > b ? a : b;
  }

  private computeBuyBounds(balance: number, feeBufferSol: number) {
    const safeBalance = Number.isFinite(balance) ? Math.max(0, balance) : 0;
    const feeBuffer = Number.isFinite(feeBufferSol) ? Math.max(0, feeBufferSol) : 0;
    const minBuy = Number.isFinite(appConfig.minBuySol)
      ? Math.max(0, appConfig.minBuySol)
      : 0;
    const minPct = this.clampPercent(appConfig.minBuyPercent);
    const maxPct = this.clampPercent(appConfig.maxBuyPercent);
    const minPercent = Math.min(minPct, maxPct);
    const maxPercent = Math.max(minPct, maxPct);
    const minByPercent = safeBalance * minPercent;
    const maxByPercent = safeBalance * maxPercent;
    const maxByBalance = Math.max(0, safeBalance - feeBuffer);
    const minAllowed = Math.max(minBuy, minByPercent);
    const maxAllowed = Math.max(0, Math.min(maxByPercent, maxByBalance));
    return { minAllowed, maxAllowed };
  }

  private computeTransfers(
    eligible: Array<{ owner: string; amount: bigint }>,
    distributableLamports: bigint
  ) {
    const totalAmount = eligible.reduce((sum, holder) => sum + holder.amount, 0n);
    if (totalAmount === 0n) {
      return [];
    }

    const transfers: Array<{
      owner: string;
      lamports: bigint;
      tokenAmount: bigint;
    }> = [];
    let allocated = 0n;
    for (const holder of eligible) {
      const lamports = (distributableLamports * holder.amount) / totalAmount;
      if (lamports <= 0n) {
        continue;
      }
      transfers.push({
        owner: holder.owner,
        lamports,
        tokenAmount: holder.amount
      });
      allocated += lamports;
    }

    const remainder = distributableLamports - allocated;
    if (remainder > 0n && transfers.length > 0) {
      transfers[0].lamports += remainder;
    }

    return transfers;
  }

  private async sendTransfers(
    signer: Keypair,
    transfers: Array<{ owner: string; lamports: bigint }>,
    maxPerTx: number
  ) {
    const signatures: string[] = [];
    const maxChunk = Math.max(1, Math.floor(maxPerTx));
    const batches = this.buildTransferBatches(
      signer.publicKey,
      transfers,
      maxChunk
    );

    for (const chunk of batches) {
      const transaction = new Transaction();
      transaction.feePayer = signer.publicKey;

      for (const entry of chunk) {
        if (entry.lamports > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new Error("lamports value exceeds Number.MAX_SAFE_INTEGER");
        }
        transaction.add(
          SystemProgram.transfer({
            fromPubkey: signer.publicKey,
            toPubkey: new PublicKey(entry.owner),
            lamports: Number(entry.lamports)
          })
        );
      }

      const { blockhash, lastValidBlockHeight } =
        await this.connection.getLatestBlockhash("confirmed");
      transaction.recentBlockhash = blockhash;

      const signature = await this.connection.sendTransaction(transaction, [
        signer
      ]);
      await this.connection.confirmTransaction(
        { signature, blockhash, lastValidBlockHeight },
        "confirmed"
      );
      signatures.push(signature);
      this.logger.log(`distribution tx ${signature} count=${chunk.length}`);
    }

    return signatures;
  }

  private buildTransferBatches(
    feePayer: PublicKey,
    transfers: Array<{ owner: string; lamports: bigint }>,
    maxPerTx: number
  ) {
    const maxTransfers = Math.max(1, Math.floor(maxPerTx));
    const batches: Array<Array<{ owner: string; lamports: bigint }>> = [];
    let current: Array<{ owner: string; lamports: bigint }> = [];

    for (const entry of transfers) {
      const candidate = [...current, entry];
      if (candidate.length > maxTransfers) {
        if (current.length > 0) {
          batches.push(current);
        }
        current = [entry];
        continue;
      }

      const size = this.estimateTransferMessageSize(feePayer, candidate);
      if (size > this.maxMessageBytes()) {
        if (current.length > 0) {
          batches.push(current);
          current = [entry];
        } else {
          batches.push([entry]);
          current = [];
        }
        continue;
      }

      current = candidate;
    }

    if (current.length > 0) {
      batches.push(current);
    }

    return batches;
  }

  private estimateTransferMessageSize(
    feePayer: PublicKey,
    transfers: Array<{ owner: string; lamports: bigint }>
  ) {
    const transaction = new Transaction();
    transaction.feePayer = feePayer;
    transaction.recentBlockhash = this.dummyBlockhash();
    for (const entry of transfers) {
      if (entry.lamports > BigInt(Number.MAX_SAFE_INTEGER)) {
        return Number.MAX_SAFE_INTEGER;
      }
      transaction.add(
        SystemProgram.transfer({
          fromPubkey: feePayer,
          toPubkey: new PublicKey(entry.owner),
          lamports: Number(entry.lamports)
        })
      );
    }

    try {
      return transaction.serializeMessage().length;
    } catch (err) {
      this.logger.warn(`transfer batch size check failed: ${String(err)}`);
      return Number.MAX_SAFE_INTEGER;
    }
  }

  private maxMessageBytes() {
    const maxTxBytes = 1232;
    const signatureBytes = 64;
    const signatureCountBytes = 1;
    return maxTxBytes - signatureBytes - signatureCountBytes;
  }

  private dummyBlockhash() {
    return "11111111111111111111111111111111";
  }

  private formatLamports(lamports: bigint) {
    const decimals = 9n;
    const factor = 10n ** decimals;
    const whole = lamports / factor;
    const fraction = lamports % factor;
    if (fraction === 0n) {
      return whole.toString();
    }
    const fractionStr = fraction
      .toString()
      .padStart(Number(decimals), "0")
      .replace(/0+$/, "");
    return `${whole.toString()}.${fractionStr}`;
  }

  private async getTokenDecimals(mint: string): Promise<number> {
    const mintKey = new PublicKey(mint);
    const accountInfo = await this.connection.getParsedAccountInfo(mintKey);
    const parsed = accountInfo.value?.data as {
      parsed?: { info?: { decimals?: number } };
    };
    const decimals = parsed?.parsed?.info?.decimals;
    if (typeof decimals === "number") {
      return decimals;
    }
    const supply = await this.connection.getTokenSupply(mintKey);
    return supply.value.decimals ?? 0;
  }

  private async loadImageBlob(_params: Record<string, unknown>) {
    const imagePath = appConfig.defaultTokenImagePath;
    if (!imagePath) {
      return { blob: null, error: "missing DEFAULT_TOKEN_IMAGE_PATH" };
    }

    try {
      const resolved = path.resolve(imagePath);
      const buffer = await fs.readFile(resolved);
      return { blob: new Blob([buffer], { type: "image/png" }), source: resolved };
    } catch (err) {
      return {
        blob: null,
        error: `imagePath error: ${String(err?.message ?? err)}`,
        source: imagePath
      };
    }
  }
}
