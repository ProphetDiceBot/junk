import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEsploraTx,
  parseEthRpcTx,
  parseSolanaRpcTx,
  parseTronScanUsdtTx,
} from './blockchainVerifier';

test('parseEsploraTx verifies BTC/LTC recipient output, satoshi conversion, and confirmations', () => {
  const result = parseEsploraTx(
    {
      status: { confirmed: true, block_height: 870100 },
      vout: [
        { scriptpubkey_address: 'bc1qother', value: 12000 },
        { scriptpubkey_address: 'bc1qmerchant', value: 540123 },
      ],
    },
    870104,
    'bc1qmerchant',
    'Mempool.space (BTC)'
  );
  assert.equal(result.found, true);
  assert.equal(result.confirmed, true);
  assert.equal(result.confirmations, 5);
  assert.equal(result.recipientMatched, true);
  assert.equal(result.receivedAmountCrypto, 0.00540123);

  const wrongAddr = parseEsploraTx(
    {
      status: { confirmed: true, block_height: 870100 },
      vout: [{ scriptpubkey_address: 'bc1qsomeoneelse', value: 540123 }],
    },
    870104,
    'bc1qmerchant',
    'Mempool.space (BTC)'
  );
  assert.equal(wrongAddr.recipientMatched, false);
  assert.equal(wrongAddr.receivedAmountCrypto, 0);
});

test('parseEthRpcTx verifies ETH wei conversion, status 0x1, and confirmations', () => {
  const ok = parseEthRpcTx(
    { to: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F', value: '0x16345785d8a0000' }, // 0.1 ETH
    { status: '0x1', blockNumber: '0x100' },
    '0x110',
    '0x71c7656ec7ab88b098defb751b7401b5f6d8976f'
  );
  assert.equal(ok.confirmed, true);
  assert.equal(ok.confirmations, 17);
  assert.equal(ok.recipientMatched, true);
  assert.equal(ok.receivedAmountCrypto, 0.1);

  const reverted = parseEthRpcTx(
    { to: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F', value: '0x16345785d8a0000' },
    { status: '0x0', blockNumber: '0x100' },
    '0x110',
    '0x71c7656ec7ab88b098defb751b7401b5f6d8976f'
  );
  assert.equal(reverted.confirmed, false);
});

test('parseSolanaRpcTx verifies SOL balance delta and slot confirmations', () => {
  const ok = parseSolanaRpcTx(
    {
      slot: 300000000,
      meta: { err: null, preBalances: [5_000_000_000, 1_000_000_000], postBalances: [4_500_000_000, 1_500_000_000] },
      transaction: {
        message: {
          accountKeys: [{ pubkey: 'SenderWallet111' }, { pubkey: 'MerchantSolWallet222' }],
        },
      },
    },
    300000040,
    'MerchantSolWallet222'
  );
  assert.equal(ok.confirmed, true);
  assert.equal(ok.confirmations, 41);
  assert.equal(ok.recipientMatched, true);
  assert.equal(ok.receivedAmountCrypto, 0.5);
});

test('parseTronScanUsdtTx enforces official TRON USDT contract and rejects spoofed TRC-20 tokens', () => {
  const legit = parseTronScanUsdtTx(
    {
      hash: 'a'.repeat(64),
      confirmed: true,
      contractRet: 'SUCCESS',
      confirmations: 24,
      trc20TransferInfo: [
        {
          contract_address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
          to_address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
          decimals: 6,
          amount_str: '50004182',
        },
      ],
    },
    'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
  );
  assert.equal(legit.confirmed, true);
  assert.equal(legit.recipientMatched, true);
  assert.equal(legit.receivedAmountCrypto, 50.004182);

  // Spoofed fake USDT contract must be ignored
  const fakeToken = parseTronScanUsdtTx(
    {
      hash: 'b'.repeat(64),
      confirmed: true,
      contractRet: 'SUCCESS',
      confirmations: 24,
      trc20TransferInfo: [
        {
          contract_address: 'TFakeUsdtContractAddress123456789012',
          to_address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
          decimals: 6,
          amount_str: '50004182',
        },
      ],
    },
    'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
  );
  assert.equal(fakeToken.recipientMatched, false);
  assert.equal(fakeToken.receivedAmountCrypto, 0);
});
