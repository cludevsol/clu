"use client";

import { useEffect, useMemo, useState } from "react";
import type { ActionLogEntry, MarketSnapshot } from "@aicrypto/shared";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE?.replace(/\/$/, "") ??
  "http://localhost:3001";
const TELEGRAM_CHANNEL_URL =
  "https://t.me/clu_lounge";
const TWITTER_URL ="https://x.com/i/communities/2009022625477951830"
const SOLANA_TX_BASE = "https://solscan.io/tx/";
const PUMP_COIN_BASE = "https://pump.fun/coin/";

const refreshMs = 5000;

async function fetchJson<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(`${API_BASE}${path}`, { cache: "no-store" });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function formatNumber(value?: number, digits = 4) {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return "--";
  }
  return value.toLocaleString(undefined, {
    maximumFractionDigits: digits
  });
}

function formatAddress(address?: string) {
  if (!address) {
    return "--";
  }
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function statusTone(status: string) {
  if (status === "ready") {
    return "border-emerald-300/60 bg-emerald-100/70 text-emerald-800";
  }
  if (status === "sync") {
    return "border-amber-300/70 bg-amber-100/70 text-amber-900";
  }
  return "border-slate-300/60 bg-slate-100/70 text-slate-700";
}

function actionTone(action?: string) {
  switch (action) {
    case "buy":
      return "border-emerald-300/60 bg-emerald-100/70 text-emerald-800";
    case "sell":
      return "border-rose-300/70 bg-rose-100/70 text-rose-800";
    case "burn":
      return "border-orange-300/60 bg-orange-100/70 text-orange-800";
    case "create":
      return "border-sky-300/70 bg-sky-100/70 text-sky-800";
    case "distribute":
      return "border-teal-300/60 bg-teal-100/70 text-teal-800";
    case "jackpot":
      return "border-amber-300/70 bg-amber-100/70 text-amber-800";
    case "message":
      return "border-stone-300/70 bg-stone-100/70 text-stone-700";
    default:
      return "border-stone-300/70 bg-stone-100/70 text-stone-700";
  }
}

function formatTime(timestamp?: string) {
  if (!timestamp) {
    return "--";
  }
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) {
    return "--";
  }
  return parsed.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function Sparkline({ points }: { points: Array<{ price?: number }> }) {
  const values = points
    .map((p) => p.price)
    .filter((p): p is number => typeof p === "number");
  if (values.length < 2) {
    return (
      <div className="rounded-2xl border border-dashed border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4 text-sm text-[color:var(--muted)]">
        No history yet.
      </div>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const coords = values.map((v, i) => {
    const x = (i / (values.length - 1)) * 100;
    const y = 40 - ((v - min) / range) * 36;
    return `${x},${y}`;
  });

  return (
    <svg viewBox="0 0 100 40" className="h-14 w-full">
      <defs>
        <linearGradient id="spark" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.9" />
          <stop offset="100%" stopColor="var(--accent-strong)" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      <polyline
        fill="none"
        stroke="url(#spark)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(" ")}
      />
      <circle
        cx={coords[coords.length - 1].split(",")[0]}
        cy={coords[coords.length - 1].split(",")[1]}
        r="2.6"
        fill="var(--accent-strong)"
      />
    </svg>
  );
}

export default function Dashboard() {
  const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(null);
  const [logs, setLogs] = useState<ActionLogEntry[]>([]);
  const [status, setStatus] = useState("idle");

  useEffect(() => {
    let isMounted = true;

    const load = async () => {
      setStatus("sync");
      const [snap, logData] = await Promise.all([
        fetchJson<MarketSnapshot>("/api/snapshot"),
        fetchJson<ActionLogEntry[]>("/api/logs?limit=60")
      ]);
      if (!isMounted) {
        return;
      }
      if (snap) {
        setSnapshot(snap);
      }
      if (Array.isArray(logData)) {
        setLogs(logData);
      } else if (logData) {
        setLogs([]);
      }
      setStatus("ready");
    };

    load();
    const interval = window.setInterval(load, refreshMs);
    return () => {
      isMounted = false;
      window.clearInterval(interval);
    };
  }, []);

  const lastLog = logs[0];
  const lastDecision = lastLog?.decision;
  const lastExecution = lastLog?.execution;
  const lastDetails = lastExecution?.details as Record<string, unknown> | undefined;
  const lastSignatureList = Array.isArray(lastDetails?.signatures)
    ? lastDetails?.signatures.filter(
        (sig): sig is string => typeof sig === "string"
      )
    : [];
  const priceHistory = useMemo(() => {
    return (
      snapshot?.priceHistory.map((entry) => ({ price: entry.priceUsd })) ?? []
    );
  }, [snapshot]);

  const statusLabel =
    status === "ready" ? "Live" : status === "sync" ? "Syncing" : "Idle";

  return (
    <main className="relative mx-auto flex min-h-screen max-w-6xl flex-col gap-8 px-4 py-10 sm:px-6 sm:py-12">
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.24em] text-[color:var(--muted)]">
              AI Token Operator
            </p>
            <h1 className="text-3xl font-semibold text-[color:var(--text)] sm:text-5xl">
              Live Operations Console
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <a
              className="rounded-full border border-[color:var(--border)] bg-[color:var(--surface)] px-4 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--text)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--accent-strong)]"
              href={TWITTER_URL}
              target="_blank"
              rel="noreferrer"
            >
              Twitter
            </a>
            <a
              className="rounded-full border border-[color:var(--border)] bg-[color:var(--surface)] px-4 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--text)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--accent-strong)]"
              href={TELEGRAM_CHANNEL_URL}
              target="_blank"
              rel="noreferrer"
            >
              TG Channel
            </a>
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm ${statusTone(
                status
              )}`}
            >
              <span className="h-2 w-2 rounded-full bg-current" />
              {statusLabel}
            </div>
          </div>
        </div>
        <p className="max-w-2xl text-sm text-[color:var(--muted)]">
          Streaming metrics, wallet status, and agent decisions. Auto-refreshes every {" "}
          {refreshMs / 1000}s.
        </p>
      </header>

      <section className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="flex flex-col gap-6">
          <div className="rounded-[32px] border border-[color:var(--border)] bg-[color:var(--surface)] p-6 shadow-[var(--shadow)] backdrop-blur">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
                  Market snapshot
                </p>
                <h2 className="text-2xl font-semibold text-[color:var(--text)]">
                  Token metrics
                </h2>
              </div>
              <div className="rounded-full border border-[color:var(--border)] bg-[color:var(--bg-soft)] px-3 py-1 text-xs text-[color:var(--muted)]">
                {formatAddress(snapshot?.tokenMint)}
              </div>
            </div>

            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4">
                <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
                  Price (USD)
                </p>
                <p className="mt-2 text-2xl font-semibold text-[color:var(--text)]">
                  ${formatNumber(snapshot?.priceUsd, 6)}
                </p>
                <p className="text-xs text-[color:var(--muted)]">
                  {formatNumber(snapshot?.priceSol, 6)} SOL
                </p>
              </div>
              <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4">
                <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
                  Holders
                </p>
                <p className="mt-2 text-2xl font-semibold text-[color:var(--text)]">
                  {snapshot?.holdersCount ?? "--"}
                </p>
                <p className="text-xs text-[color:var(--muted)]">Top 50 tracked</p>
              </div>
              <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4">
                <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
                  Dev wallet
                </p>
                <p className="mt-2 text-xl font-semibold text-[color:var(--text)]">
                  {formatNumber(snapshot?.devWallet.solBalance, 4)} SOL
                </p>
                <p className="text-xs text-[color:var(--muted)]">
                  {formatNumber(snapshot?.devWallet.tokenBalance, 2)} tokens
                </p>
              </div>
              <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4">
                <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
                  Last decision
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <span
                    className={`rounded-full border px-3 py-1 text-xs uppercase tracking-[0.18em] ${actionTone(
                      lastDecision?.action
                    )}`}
                  >
                    {lastDecision?.action ?? "--"}
                  </span>
                  <span className="text-xs text-[color:var(--muted)]">
                    {lastLog ? formatTime(lastLog.timestamp) : "--"}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-6 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
              <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
                    Price history
                  </p>
                  <span className="text-xs text-[color:var(--muted)]">
                    {snapshot?.priceHistory.length ?? 0} points
                  </span>
                </div>
                <div className="mt-3">
                  <Sparkline points={priceHistory} />
                </div>
              </div>
              <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4">
                <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
                  Latest execution
                </p>
                <p className="mt-3 text-sm text-[color:var(--text)]">
                  Status: {lastExecution?.status ?? "--"}
                </p>
                <p className="text-xs text-[color:var(--muted)]">
                  {lastSignatureList.length > 1
                    ? `Signatures ${lastSignatureList.length}`
                    : lastExecution?.signature
                      ? `Signature ${lastExecution.signature.slice(0, 16)}...`
                      : "No execution yet"}
                </p>
                {lastDecision?.message && (
                  <p className="mt-3 rounded-xl border border-[color:var(--border)] bg-white/70 p-3 text-xs text-[color:var(--text)]">
                    {lastDecision.message}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-[32px] border border-[color:var(--border)] bg-[color:var(--surface)] p-6 shadow-[var(--shadow-soft)] backdrop-blur">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
                  Distribution view
                </p>
                <h2 className="text-2xl font-semibold text-[color:var(--text)]">
                  Top holders
                </h2>
              </div>
              <span className="text-xs text-[color:var(--muted)]">Top 10</span>
            </div>
            <div className="mt-4 space-y-3">
              {(snapshot?.topHolders ?? []).slice(0, 10).map((holder, index) => (
                <div
                  key={`${holder.owner}-${index}`}
                  className="grid grid-cols-[36px_1fr_auto] items-center gap-3 rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-soft)] px-3 py-2 text-xs"
                >
                  <span className="text-[color:var(--muted)]">#{index + 1}</span>
                  <span className="font-mono text-[color:var(--text)]">
                    {formatAddress(holder.owner)}
                  </span>
                  <span className="text-[color:var(--text)]">
                    {formatNumber(holder.uiAmount, 2)}
                  </span>
                </div>
              ))}
              {(snapshot?.topHolders ?? []).length === 0 && (
                <div className="rounded-2xl border border-dashed border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4 text-sm text-[color:var(--muted)]">
                  No holder data yet.
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-6">
          <div className="rounded-[32px] border border-[color:var(--border)] bg-[color:var(--surface)] p-6 shadow-[var(--shadow-soft)] backdrop-blur">
            <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
              Latest trades
            </p>
            <div className="mt-4 space-y-3">
              {(snapshot?.lastTrades ?? []).slice(0, 6).map((trade, index) => (
                <div
                  key={trade.signature ?? index}
                  className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-soft)] p-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[color:var(--text)]">
                      {trade.signature?.slice(0, 10) ?? "trade"}
                    </span>
                    <span className={`rounded-full border px-2 py-0.5 ${actionTone(trade.side)}`}>
                      {trade.side ?? "--"}
                    </span>
                  </div>
                  <div className="mt-1 text-[color:var(--muted)]">
                    {formatNumber(trade.solAmount, 3)} SOL
                  </div>
                </div>
              ))}
              {(snapshot?.lastTrades ?? []).length === 0 && (
                <div className="rounded-2xl border border-dashed border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4 text-sm text-[color:var(--muted)]">
                  No trade data yet.
                </div>
              )}
            </div>
          </div>

        </div>
      </section>

      <section className="rounded-[32px] border border-[color:var(--border)] bg-[color:var(--surface)] p-6 shadow-[var(--shadow-soft)] backdrop-blur">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-[color:var(--muted)]">
              Action log
            </p>
            <h2 className="text-2xl font-semibold text-[color:var(--text)]">
              Decision history
            </h2>
          </div>
          <span className="text-xs text-[color:var(--muted)]">
            {logs.length} entries
          </span>
        </div>

        <div className="mt-5 hidden border-y border-[color:var(--border)] py-3 text-xs uppercase tracking-[0.2em] text-[color:var(--muted)] lg:grid lg:grid-cols-[90px_120px_120px_1.4fr_1.4fr_0.6fr]">
          <span>Time</span>
          <span>Action</span>
          <span>Status</span>
          <span>Reason</span>
          <span>Message</span>
          <span>Link</span>
        </div>

        <div className="mt-4 grid gap-3">
          {logs.map((entry) => {
            const mint = entry.execution?.details?.mint;
            const details = entry.execution?.details as Record<string, unknown> | undefined;
            const signatureList = Array.isArray(details?.signatures)
              ? details?.signatures.filter(
                  (sig): sig is string => typeof sig === "string"
                )
              : [];
            const fallbackSignature = entry.execution?.signature;
            const txSignatures =
              signatureList.length > 0
                ? signatureList
                : fallbackSignature
                  ? [fallbackSignature]
                  : [];
            const maxTxLinks = 3;
            const txLinks = txSignatures.slice(0, maxTxLinks);
            const extraTxCount = Math.max(0, txSignatures.length - txLinks.length);
            const links: Array<{ label: string; href: string }> = [];

            if (entry.decision.action === "create" && typeof mint === "string") {
              links.push({ label: "Coin", href: `${PUMP_COIN_BASE}${mint}` });
            }

            if (txLinks.length > 0) {
              txLinks.forEach((sig, index) => {
                links.push({
                  label: txLinks.length > 1 ? `TX ${index + 1}` : "TX",
                  href: `${SOLANA_TX_BASE}${sig}`
                });
              });
            } else if (
              entry.decision.action === "message" &&
              TELEGRAM_CHANNEL_URL
            ) {
              links.push({ label: "Channel", href: TELEGRAM_CHANNEL_URL });
            }

            return (
              <div
                key={entry.id}
                className="grid gap-2 rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg-soft)] p-4 text-sm lg:grid-cols-[90px_120px_120px_1.4fr_1.4fr_0.6fr]"
              >
                <div className="text-xs text-[color:var(--muted)]">
                  {formatTime(entry.timestamp)}
                </div>
                <div>
                  <span
                    className={`inline-flex rounded-full border px-3 py-1 text-xs uppercase tracking-[0.18em] ${actionTone(
                      entry.decision.action
                    )}`}
                  >
                    {entry.decision.action}
                  </span>
                </div>
                <div className="text-xs text-[color:var(--muted)]">
                  {entry.execution?.status ?? "--"}
                </div>
                <div className="text-sm text-[color:var(--text)]">
                  {entry.decision.reason}
                </div>
                <div className="text-sm text-[color:var(--muted)]">
                  {entry.decision.message ?? "--"}
                </div>
                <div className="text-xs">
                  {links.length > 0 ? (
                    <div className="flex flex-col gap-1">
                      {links.map((link) => (
                        <a
                          key={link.href}
                          className="font-medium text-[color:var(--accent-strong)] underline decoration-transparent underline-offset-4 transition hover:text-[color:var(--accent)] hover:decoration-[color:var(--accent)]"
                          href={link.href}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {link.label}
                        </a>
                      ))}
                      {extraTxCount > 0 && (
                        <span className="text-[color:var(--muted)]">
                          +{extraTxCount} more
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-[color:var(--muted)]">--</span>
                  )}
                </div>
              </div>
            );
          })}
          {logs.length === 0 && (
            <div className="rounded-2xl border border-dashed border-[color:var(--border)] bg-[color:var(--bg-soft)] p-6 text-sm text-[color:var(--muted)]">
              Waiting for the first decision...
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
