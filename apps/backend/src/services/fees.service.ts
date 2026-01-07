import { Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { Connection, Keypair, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { appConfig } from "../config";

@Injectable()
export class FeesService {
  private readonly logger = new Logger(FeesService.name);
  private running = false;
  private readonly connection: Connection;

  constructor() {
    const rpcUrl = appConfig.rpcUrl || "https://api.mainnet-beta.solana.com";
    this.connection = new Connection(rpcUrl, "confirmed");
  }

  @Interval(appConfig.claimFeesIntervalMs)
  async handleClaimFees() {
    if (this.running) {
      return;
    }
    const signer = this.getSigner();
    if (!signer) {
      this.logger.warn("claim fees skipped: WALLET_PRIVATE_KEY missing");
      return;
    }

    this.running = true;
    try {
      const response = await fetch(appConfig.pumpTradeUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          publicKey: signer.publicKey.toBase58(),
          action: "collectCreatorFee",
          priorityFee: appConfig.claimPriorityFee
        })
      });

      if (!response.ok) {
        this.logger.warn(`claim fees status ${response.status}`);
        return;
      }

      const tx = await this.parseTransactionResponse(response);
      if (!tx) {
        this.logger.warn("claim fees: response missing transaction");
        return;
      }

      tx.sign([signer]);
      const signature = await this.connection.sendTransaction(tx);
      this.logger.log(`claim fees tx ${signature}`);
    } catch (err) {
      this.logger.warn(`claim fees error: ${String(err)}`);
    } finally {
      this.running = false;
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

  private async parseTransactionResponse(response: Response) {
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const data = (await response.json()) as {
        transaction?: string;
        tx?: string;
      };
      const encoded = data.transaction ?? data.tx;
      if (!encoded) {
        return null;
      }
      const buffer = Buffer.from(encoded, "base64");
      return VersionedTransaction.deserialize(new Uint8Array(buffer));
    }

    const data = await response.arrayBuffer();
    return VersionedTransaction.deserialize(new Uint8Array(data));
  }
}
