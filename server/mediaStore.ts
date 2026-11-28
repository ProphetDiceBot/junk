import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');
export const BUILTIN_ASSETS_DIR = path.resolve(process.cwd(), 'src', 'assets', 'images');

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB decoded binary cap
const SAFE_FILENAME_PATTERN = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i;

const DATA_URL_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^0\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd/i,
  /\.local$/i,
  /\.internal$/i,
];

function detectImageExtensionFromMagicBytes(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'webp';
  }
  return null;
}

export function isValidPublicHttpsImageUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    if (!parsed.hostname || parsed.username || parsed.password) return false;
    if (PRIVATE_HOST_PATTERNS.some((p) => p.test(parsed.hostname))) return false;
    return raw.length <= 600;
  } catch {
    return false;
  }
}

export function isValidArtworkUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  if (trimmed.startsWith('/src/assets/images/')) {
    const file = trimmed.slice('/src/assets/images/'.length);
    return SAFE_FILENAME_PATTERN.test(file) && !file.includes('/') && !file.includes('..');
  }

  if (trimmed.startsWith('/api/media/')) {
    const file = trimmed.slice('/api/media/'.length);
    return SAFE_FILENAME_PATTERN.test(file) && !file.includes('/') && !file.includes('..');
  }

  return isValidPublicHttpsImageUrl(trimmed);
}

export function resolveLocalArtworkFile(
  artworkUrl: string | undefined,
  uploadsDir = UPLOADS_DIR,
  assetsDir = BUILTIN_ASSETS_DIR
): { filePath: string; contentType: string } | null {
  if (!artworkUrl) return null;

  let baseDir: string;
  let filename: string;
  if (artworkUrl.startsWith('/src/assets/images/')) {
    baseDir = path.resolve(assetsDir);
    filename = artworkUrl.slice('/src/assets/images/'.length);
  } else if (artworkUrl.startsWith('/api/media/')) {
    baseDir = path.resolve(uploadsDir);
    filename = artworkUrl.slice('/api/media/'.length);
  } else {
    return null;
  }

  if (!SAFE_FILENAME_PATTERN.test(filename) || filename.includes('/') || filename.includes('..')) {
    return null;
  }

  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }

  return {
    filePath: resolved,
    contentType: getContentTypeForExtension(path.extname(resolved)),
  };
}

export function getContentTypeForExtension(ext: string): string {
  const lower = ext.toLowerCase();
  if (lower === '.png') return 'image/png';
  if (lower === '.webp') return 'image/webp';
  return 'image/jpeg';
}

export function saveUploadedBannerImage(
  dataUrl: string,
  uploadsDir = UPLOADS_DIR
): { ok: true; url: string; filename: string } | { ok: false; error: string } {
  if (typeof dataUrl !== 'string') {
    return { ok: false, error: 'Image data is required.' };
  }
  const match = DATA_URL_PATTERN.exec(dataUrl.trim());
  if (!match) {
    return {
      ok: false,
      error: 'Only JPG, PNG, or WEBP images are supported.',
    };
  }

  const base64Body = match[2];
  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      error: 'Image must be smaller than 4 MB.',
    };
  }

  const detectedExt = detectImageExtensionFromMagicBytes(buffer);
  if (!detectedExt) {
    return {
      ok: false,
      error: 'Uploaded file failed image signature validation. Please choose a valid JPG, PNG, or WEBP file.',
    };
  }

  const targetDir = path.resolve(uploadsDir);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const filename = `banner_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${detectedExt}`;
  const fullPath = path.resolve(targetDir, filename);
  if (!fullPath.startsWith(targetDir + path.sep)) {
    return { ok: false, error: 'Invalid storage path.' };
  }

  fs.writeFileSync(fullPath, buffer);
  return {
    ok: true,
    filename,
    url: `/api/media/${filename}`,
  };
}
