# AI Token Operator

Node + NestJS backend with a Next.js + Tailwind dashboard. The backend collects Solana token metrics every 30s, asks Claude for an action, executes it, and logs everything. The UI shows the live feed.

## Quickstart

Node 18+ required (for native `fetch`, `FormData`, and `Blob`).

```bash
npm install
npm run dev:backend
npm run dev:web
```

- Backend: http://localhost:3001
- Web UI: http://localhost:3000

## Backend env (`apps/backend/.env`)

```bash
SOLANA_RPC_URL=
PUMP_PORTAL_API_KEY=
TOKEN_MINT=
TOKEN_PROGRAM_ID=TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb
TOKEN_NAME=
TOKEN_TICKER=
TOKEN_NARRATIVE=
DEV_WALLET=
WALLET_PRIVATE_KEY=
CLAUDE_API_KEY=
CLAUDE_MODEL=claude-3-5-sonnet-20240620

# optional
PUMP_PORTAL_WS_URL=
PUMP_IPFS_URL=https://pump.fun/api/ipfs
PUMP_TRADE_URL=https://pumpportal.fun/api/trade-local
BINANCE_API_URL=https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT
DEFAULT_TOKEN_IMAGE_PATH=
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
MIN_DISTRIBUTION_SOL=0.3
MIN_BUY_SOL=0.1
BUY_FEE_BUFFER_SOL=0.002
MIN_BURN_TOKENS=1000000
MIN_CREATE_SOL=0.1
DRY_RUN=true
SNAPSHOT_INTERVAL_MS=15000
DECISION_INTERVAL_MS=120000
CLAIM_FEES_INTERVAL_MS=15000
CLAIM_PRIORITY_FEE=0.000001
PRICE_HISTORY_LIMIT=120
PORT=3001
LOG_SNAPSHOT_JSON=true
LOG_TRADE_MESSAGES=true
LOG_DECISION_JSON=true
LOG_EXECUTOR_PAYLOAD=true
MOCK_WALLET_BALANCES=false
MOCK_SOL_MAX=3
MOCK_TOKEN_MAX=10000000
MIN_HOLDER_TOKENS=1000000
DISTRIBUTION_FEE_BUFFER_SOL=0.01
MAX_TRANSFERS_PER_TX=8
EXCLUDED_HOLDER_ADDRESSES=
```

## Web env (`apps/web/.env.local`)

```bash
NEXT_PUBLIC_API_BASE=http://localhost:3001
NEXT_PUBLIC_TELEGRAM_CHANNEL_URL=
```

## Available actions (LLM JSON)

- `buy`: buy a token via PumpPortal (locked to `TOKEN_MINT`; params: `amountSol` or `amountToken`, `denominatedInSol`, `slippage`, `priorityFee`, `pool`)
- `sell`: sell a token via PumpPortal (locked to `TOKEN_MINT`; params: `amountToken`, `sellAll`, `denominatedInSol`, `slippage`, `priorityFee`, `pool`)
- `create`: create a token on pump.fun (params: `name`, `symbol`, `description`, `amount` or `devBuySol`; image taken from `DEFAULT_TOKEN_IMAGE_PATH`)
- `message`: log a community message to the UI (params: `text` or `message`)
- `burn`: burn token balance (params: `mint`, `amountToken`, `percent`, `minPercent`, `maxPercent`)
- `distribute`: distribute SOL to holders proportionally (params: `amountSol`; optional overrides: `feeBufferSol`, `maxTransfersPerTx`, `excludeAddresses`; `MIN_HOLDER_TOKENS` is fixed via env)

Set `DRY_RUN=false` to enable real transactions.
