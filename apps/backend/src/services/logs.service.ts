import { Injectable } from "@nestjs/common";
import { ActionLogEntry } from "@aicrypto/shared";
import { promises as fs } from "fs";
import path from "path";

@Injectable()
export class LogsService {
  private readonly dataDir = path.join(process.cwd(), "data");
  private readonly logFile = path.join(this.dataDir, "action-logs.jsonl");

  private async ensureDir() {
    await fs.mkdir(this.dataDir, { recursive: true });
  }

  async append(entry: ActionLogEntry) {
    await this.ensureDir();
    await fs.appendFile(this.logFile, JSON.stringify(entry) + "\n", "utf8");
  }

  async list(limit = 100): Promise<ActionLogEntry[]> {
    try {
      const data = await fs.readFile(this.logFile, "utf8");
      const lines = data.split("\n").filter(Boolean);
      const slice = lines.slice(-limit);
      const entries = slice
        .map((line) => {
          try {
            return JSON.parse(line) as ActionLogEntry;
          } catch {
            return null;
          }
        })
        .filter((entry): entry is ActionLogEntry => entry !== null)
        .reverse();

      return entries.map((entry) => {
        const { snapshot: _snapshot, ...rest } = entry;
        return rest;
      });
    } catch {
      return [];
    }
  }
}
