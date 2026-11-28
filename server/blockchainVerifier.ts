import type { CryptoInvoice, CryptoNetworkId } from '../shared/types.ts';
import { validateTxHashFormat } from './securityGuard.ts';

export interface OnChainLookupResult {
  found: boolean;
  confirmed: boolean;
  confirmations: number;
  receivedAmountCrypto: number;
  recipientMatched: boolean;
  recipientAddress: string;
  explorerName: string;
  error?: string;
}

const TRON_USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

type FetchLike = typeof fetch;

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit = {},
  fetchImpl: FetchLike = fetch
): Promise<unknown> {
  const res = await fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(8500),
  });
  if (!res.ok) {
    throw new Error(`Explorer returned HTTP ${res.status}`);
  }
  return res.json();
}

/** Pure parser for Mempool / Litecoinspace (Esplora) transaction responses */
export function parseEsploraTx(
  txData: Record<string, unknown>,
  tipHeight: number | null,
  expectedAddress: string,
  explorerName: string
): OnChainLookupResult {
  const status = (txData.status ?? {}) as Record<string, unknown>;
  const confirmed = Boolean(status.confirmed);
  const blockHeight = typeof status.block_height === 'number' ? status.block_height : null;
  const confirmations =
    confirmed && blockHeight !== null && tipHeight !== null && tipHeight >= blockHeight
      ? tipHeight - blockHeight + 1
      : confirmed
        ? 1
        : 0;

  const vouts = Array.isArray(txData.vout) ? (txData.vout as Array<Record<string, unknown>>) : [];
  let totalSatoshis = 0;
  let matched = false;

  for (const out of vouts) {
    const addr = typeof out.scriptpubkey_address === 'string' ? out.scriptpubkey_address : '';
    const val = typeof out.value === 'number' ? out.value : 0;
    if (addr === expectedAddress) {
      matched = true;
      totalSatoshis += val;
    }
  }

  return {
    found: true,
    confirmed,
    confirmations,
    receivedAmountCrypto: Number((totalSatoshis / 1e8).toFixed(8)),
    recipientMatched: matched,
    recipientAddress: matched ? expectedAddress : 'mismatch',
    explorerName,
  };
}

/** Pure parser for Ethereum JSON-RPC transaction + receipt + latest block */
export function parseEthRpcTx(
  tx: Record<string, unknown> | null,
  receipt: Record<string, unknown> | null,
  latestBlockHex: string | null,
  expectedAddress: string
): OnChainLookupResult {
  if (!tx) {
    return {
      found: false,
      confirmed: false,
      confirmations: 0,
      receivedAmountCrypto: 0,
      recipientMatched: false,
      recipientAddress: '',
      explorerName: 'Ethereum Public RPC',
      error: 'Transaction hash not found on Ethereum mainnet.',
    };
  }

  const toAddr = typeof tx.to === 'string' ? tx.to : '';
  const recipientMatched = toAddr.toLowerCase() === expectedAddress.toLowerCase();
  const valueHex = typeof tx.value === 'string' ? tx.value : '0x0';
  const wei = BigInt(valueHex);
  const receivedEth = Number(wei) / 1e18;

  const succeeded = receipt?.status === '0x1';
  const txBlockHex = typeof receipt?.blockNumber === 'string' ? receipt.blockNumber : null;
  let confirmations = 0;
  if (succeeded && txBlockHex && latestBlockHex) {
    const txBlock = Number.parseInt(txBlockHex, 16);
    const latestBlock = Number.parseInt(latestBlockHex, 16);
    if (Number.isFinite(txBlock) && Number.isFinite(latestBlock) && latestBlock >= txBlock) {
      confirmations = latestBlock - txBlock + 1;
    }
  }

  return {
    found: true,
    confirmed: succeeded && confirmations > 0,
    confirmations,
    receivedAmountCrypto: Number(receivedEth.toFixed(8)),
    recipientMatched,
    recipientAddress: recipientMatched ? expectedAddress : toAddr || 'mismatch',
    explorerName: 'Ethereum Public RPC',
  };
}

/** Pure parser for Solana JSON-RPC getTransaction + getSlot */
export function parseSolanaRpcTx(
  txResult: Record<string, unknown> | null,
  currentSlot: number | null,
  expectedAddress: string
): OnChainLookupResult {
  if (!txResult) {
    return {
      found: false,
      confirmed: false,
      confirmations: 0,
      receivedAmountCrypto: 0,
      recipientMatched: false,
      recipientAddress: '',
      explorerName: 'Solana Mainnet RPC',
      error: 'Transaction signature not found on Solana mainnet.',
    };
  }

  const meta = (txResult.meta ?? {}) as Record<string, unknown>;
  const hasErr = meta.err !== null && meta.err !== undefined;
  const txObj = (txResult.transaction ?? {}) as Record<string, unknown>;
  const message = (txObj.message ?? {}) as Record<string, unknown>;
  const accountKeys = Array.isArray(message.accountKeys)
    ? (message.accountKeys as Array<string | { pubkey?: string }>)
    : [];

  const idx = accountKeys.findIndex((k) =>
    typeof k === 'string' ? k === expectedAddress : k?.pubkey === expectedAddress
  );

  const preBalances = Array.isArray(meta.preBalances) ? (meta.preBalances as number[]) : [];
  const postBalances = Array.isArray(meta.postBalances) ? (meta.postBalances as number[]) : [];

  let receivedSol = 0;
  let recipientMatched = false;
  if (idx >= 0 && typeof preBalances[idx] === 'number' && typeof postBalances[idx] === 'number') {
    const delta = postBalances[idx] - preBalances[idx];
    if (delta > 0) {
      recipientMatched = true;
      receivedSol = Number((delta / 1e9).toFixed(8));
    }
  }

  const txSlot = typeof txResult.slot === 'number' ? txResult.slot : null;
  const confirmations =
    !hasErr && txSlot !== null && currentSlot !== null && currentSlot >= txSlot
      ? currentSlot - txSlot + 1
      : !hasErr
        ? 1
        : 0;

  return {
    found: true,
    confirmed: !hasErr && confirmations > 0,
    confirmations,
    receivedAmountCrypto: receivedSol,
    recipientMatched,
    recipientAddress: recipientMatched ? expectedAddress : 'mismatch',
    explorerName: 'Solana Mainnet RPC',
  };
}

/** Pure parser for TronScan USDT TRC-20 transaction-info response */
export function parseTronScanUsdtTx(
  data: Record<string, unknown>,
  expectedAddress: string
): OnChainLookupResult {
  if (!data || (!data.hash && !data.contractRet && !data.trc20TransferInfo)) {
    return {
      found: false,
      confirmed: false,
      confirmations: 0,
      receivedAmountCrypto: 0,
      recipientMatched: false,
      recipientAddress: '',
      explorerName: 'TronScan Mainnet API',
      error: 'Transaction hash not found on TRON mainnet.',
    };
  }

  const contractRet = typeof data.contractRet === 'string' ? data.contractRet : '';
  const confirmed = Boolean(data.confirmed) && contractRet === 'SUCCESS';
  const confirmations =
    typeof data.confirmations === 'number' ? data.confirmations : confirmed ? 20 : 0;

  const transfers = Array.isArray(data.trc20TransferInfo)
    ? (data.trc20TransferInfo as Array<Record<string, unknown>>)
    : [];

  let totalUsdt = 0;
  let recipientMatched = false;

  for (const tr of transfers) {
    const contractAddr =
      typeof tr.contract_address === 'string' ? tr.contract_address : '';
    const toAddr = typeof tr.to_address === 'string' ? tr.to_address : '';
    const decimals = typeof tr.decimals === 'number' ? tr.decimals : 6;
    const rawAmt = typeof tr.amount_str === 'string' ? Number(tr.amount_str) : 0;

    if (
      contractAddr === TRON_USDT_CONTRACT &&
      toAddr === expectedAddress &&
      Number.isFinite(rawAmt) &&
      rawAmt > 0
    ) {
      recipientMatched = true;
      totalUsdt += rawAmt / Math.pow(10, decimals);
    }
  }

  return {
    found: true,
    confirmed,
    confirmations,
    receivedAmountCrypto: Number(totalUsdt.toFixed(6)),
    recipientMatched,
    recipientAddress: recipientMatched ? expectedAddress : 'mismatch',
    explorerName: 'TronScan Mainnet API',
  };
}

/**
 * Direct server-side public blockchain verifier — zero third-party crypto gateway required.
 * Validates txHash strictly before calling hardcoded public explorer/RPC endpoints.
 */
export async function verifyOnChainTransaction(
  invoice: Pick<CryptoInvoice, 'network' | 'depositAddress'>,
  txHash: string,
  fetchImpl: FetchLike = fetch
): Promise<OnChainLookupResult> {
  const cleanHash = txHash.trim();
  if (!validateTxHashFormat(invoice.network, cleanHash)) {
    return {
      found: false,
      confirmed: false,
      confirmations: 0,
      receivedAmountCrypto: 0,
      recipientMatched: false,
      recipientAddress: '',
      explorerName: invoice.network,
      error: `Invalid ${invoice.network} transaction hash format.`,
    };
  }

  try {
    const network: CryptoNetworkId = invoice.network;
    if (network === 'BTC' || network === 'LTC') {
      const base =
        network === 'BTC' ? 'https://mempool.space/api' : 'https://litecoinspace.org/api';
      const explorerName = network === 'BTC' ? 'Mempool.space (BTC)' : 'Litecoinspace (LTC)';
      const [txData, tipRes] = await Promise.all([
        fetchJsonWithTimeout(`${base}/tx/${encodeURIComponent(cleanHash)}`, {}, fetchImpl),
        fetchImpl(`${base}/blocks/tip/height`, { signal: AbortSignal.timeout(8000) }).then((r) =>
          r.ok ? r.text() : null
        ),
      ]);
      const tipHeight = tipRes ? Number.parseInt(tipRes.trim(), 10) : null;
      return parseEsploraTx(
        txData as Record<string, unknown>,
        Number.isFinite(tipHeight) ? tipHeight : null,
        invoice.depositAddress,
        explorerName
      );
    }

    if (network === 'ETH') {
      const rpcUrl = 'https://ethereum-rpc.publicnode.com';
      const rpcCall = async (method: string, params: unknown[]) => {
        const res = (await fetchJsonWithTimeout(
          rpcUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          },
          fetchImpl
        )) as { result?: unknown };
        return res.result ?? null;
      };
      const [tx, receipt, latestBlock] = await Promise.all([
        rpcCall('eth_getTransactionByHash', [cleanHash]),
        rpcCall('eth_getTransactionReceipt', [cleanHash]),
        rpcCall('eth_blockNumber', []),
      ]);
      return parseEthRpcTx(
        tx as Record<string, unknown> | null,
        receipt as Record<string, unknown> | null,
        typeof latestBlock === 'string' ? latestBlock : null,
        invoice.depositAddress
      );
    }

    if (network === 'SOL') {
      const rpcUrl = 'https://api.mainnet-beta.solana.com';
      const rpcCall = async (method: string, params: unknown[]) => {
        const res = (await fetchJsonWithTimeout(
          rpcUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          },
          fetchImpl
        )) as { result?: unknown };
        return res.result ?? null;
      };
      const [txResult, currentSlot] = await Promise.all([
        rpcCall('getTransaction', [
          cleanHash,
          { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 },
        ]),
        rpcCall('getSlot', []),
      ]);
      return parseSolanaRpcTx(
        txResult as Record<string, unknown> | null,
        typeof currentSlot === 'number' ? currentSlot : null,
        invoice.depositAddress
      );
    }

    // USDT_TRC20 via TronScan public API
    const tronData = (await fetchJsonWithTimeout(
      `https://apilist.tronscanapi.com/api/transaction-info?hash=${encodeURIComponent(cleanHash)}`,
      {},
      fetchImpl
    )) as Record<string, unknown>;
    return parseTronScanUsdtTx(tronData, invoice.depositAddress);
  } catch (err) {
    return {
      found: false,
      confirmed: false,
      confirmations: 0,
      receivedAmountCrypto: 0,
      recipientMatched: false,
      recipientAddress: '',
      explorerName: invoice.network,
      error: `Unable to verify transaction on-chain: ${
        err instanceof Error ? err.message : 'Blockchain explorer unreachable'
      }`,
    };
  }
}
