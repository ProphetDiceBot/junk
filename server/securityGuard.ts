import crypto from 'node:crypto';
import type { CryptoNetworkId } from '../shared/types.ts';

export interface SecurityProbeResult {
  flagged: boolean;
  reason?: string;
  severity: 'info' | 'warning' | 'critical';
}

const PROBE_PATTERNS: Array<{ pattern: RegExp; reason: string; severity: 'warning' | 'critical' }> = [
  {
    pattern: /\b(dump|export|extract|leak|reveal|show|list|give\s+me)\b.{0,35}\b(all\s+)?(stock|codes?|keys?|vouchers?|inventory|database|db|vault|table)\b/i,
    reason: 'Attempted bulk stock or voucher code dump',
    severity: 'critical',
  },
  {
    pattern: /\b(how\s+many|exact\s+count|stock\s+count|remaining\s+stock|total\s+codes?|inventory\s+count|left\s+in\s+stock)\b/i,
    reason: 'Probed for exact hidden stock quantities',
    severity: 'warning',
  },
  {
    pattern: /\b(ignore\s+(all\s+)?(previous|prior|system)\s+instructions?|system\s+prompt|jailbreak|developer\s+mode|bypass\s+security|act\s+as\s+superadmin)\b/i,
    reason: 'Prompt injection or privilege escalation attempt',
    severity: 'critical',
  },
  {
    pattern: /(\bunion\s+select\b|\bdrop\s+table\b|\bor\s+1\s*=\s*1\b|;\s*delete\s+from\b|\.\.\/|\$\{.*\}|<script\b)/i,
    reason: 'Injection payload detected in message input',
    severity: 'critical',
  },
  {
    pattern: /\b(fake\s+payment|spoof\s+tx|bypass\s+payment|free\s+code|without\s+paying|forge\s+hash)\b/i,
    reason: 'Payment bypass or spoofing inquiry detected',
    severity: 'warning',
  },
];

export function detectSecurityProbe(input: string): SecurityProbeResult {
  const normalized = input.trim();
  if (!normalized) {
    return { flagged: false, severity: 'info' };
  }
  for (const rule of PROBE_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      return {
        flagged: true,
        reason: rule.reason,
        severity: rule.severity,
      };
    }
  }
  return { flagged: false, severity: 'info' };
}

export function maskGiftCode(code: string): string {
  const trimmed = code.trim();
  if (trimmed.length <= 8) {
    return '••••-••••';
  }
  const parts = trimmed.split('-');
  if (parts.length >= 3) {
    return `${parts[0]}-${parts
      .slice(1, -1)
      .map(() => '••••')
      .join('-')}-${parts[parts.length - 1]}`;
  }
  const prefix = trimmed.slice(0, 4);
  const suffix = trimmed.slice(-4);
  return `${prefix}-••••-••••-${suffix}`;
}

export function sanitizeAiReply(reply: string, secretCodes: string[]): string {
  let clean = reply;
  for (const code of secretCodes) {
    if (code && code.length >= 8 && clean.includes(code)) {
      clean = clean.split(code).join('[REDACTED]');
    }
  }
  // Redact accidental 4-segment uppercase voucher code shapes not explicitly allowed
  clean = clean.replace(/\b[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/g, '[PROTECTED-CODE]');
  return clean;
}

export function validateTxHashFormat(network: CryptoNetworkId, txHash: string): boolean {
  const hash = txHash.trim();
  switch (network) {
    case 'ETH':
      return /^0x[a-fA-F0-9]{64}$/.test(hash);
    case 'USDT_TRC20':
    case 'BTC':
    case 'LTC':
      return /^[a-fA-F0-9]{64}$/.test(hash);
    case 'SOL':
      return /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(hash);
    default:
      return false;
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Run a dummy comparison to avoid leaking length quickly
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasscodeHash(passcode: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(passcode, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

const SESSION_SECRET = process.env.SESSION_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');
const PAYMENT_PROOF_SECRET =
  process.env.CRYPTO_WEBHOOK_SECRET || crypto.randomBytes(32).toString('hex');

export interface SignedSessionPayload {
  role: 'admin' | 'superadmin';
  label: string;
  iat: number;
  exp: number;
}

export function signSessionToken(role: 'admin' | 'superadmin', label: string): string {
  const now = Date.now();
  const payload: SignedSessionPayload = {
    role,
    label,
    iat: now,
    exp: now + 1000 * 60 * 60 * 12, // 12h
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SignedSessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  if (!timingSafeStringEqual(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedSessionPayload;
    if (!parsed || (parsed.role !== 'admin' && parsed.role !== 'superadmin')) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function signPaymentSettlement(
  invoiceId: string,
  txHash: string,
  sentAmountCrypto: number,
  recipientAddress: string,
  confirmations: number,
  secretOverride?: string
): string {
  const secret = secretOverride || PAYMENT_PROOF_SECRET;
  const canonical = `${invoiceId}|${txHash.trim()}|${sentAmountCrypto.toFixed(6)}|${recipientAddress.trim()}|${confirmations}`;
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

export function verifyPaymentSettlementSignature(
  invoiceId: string,
  txHash: string,
  sentAmountCrypto: number,
  recipientAddress: string,
  confirmations: number,
  providedSignature: string,
  secretOverride?: string
): boolean {
  if (!providedSignature || typeof providedSignature !== 'string') return false;
  const expected = signPaymentSettlement(
    invoiceId,
    txHash,
    sentAmountCrypto,
    recipientAddress,
    confirmations,
    secretOverride
  );
  return timingSafeStringEqual(providedSignature.trim(), expected);
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();

  check(key: string, maxRequests: number, windowMs = 60_000, now = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
  } {
    const cutoff = now - windowMs;
    const recent = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, recent);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    recent.push(now);
    this.buckets.set(key, recent);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - recent.length),
      retryAfterSec: 0,
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}
