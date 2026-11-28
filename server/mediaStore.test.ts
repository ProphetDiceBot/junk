import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  isValidArtworkUrl,
  resolveLocalArtworkFile,
  saveUploadedBannerImage,
} from './mediaStore';
import { VaultEngine, createInitialVaultState } from './voucherEngine';

test('isValidArtworkUrl allows local assets, uploaded media, and public https URLs while blocking traversal and SSRF targets', () => {
  assert.equal(
    isValidArtworkUrl('/src/assets/images/bot_hero_banner_1795855412203.jpg'),
    true
  );
  assert.equal(isValidArtworkUrl('/api/media/banner_1700000_abcd1234.png'), true);
  assert.equal(isValidArtworkUrl('https://cdn.example.com/banners/hero.jpg'), true);

  // Reject unsafe schemes, traversal, and private/SSRF hosts
  assert.equal(isValidArtworkUrl('http://cdn.example.com/hero.jpg'), false);
  assert.equal(isValidArtworkUrl('javascript:alert(1)'), false);
  assert.equal(isValidArtworkUrl('data:image/svg+xml,<svg/>'), false);
  assert.equal(isValidArtworkUrl('/api/media/../../package.json'), false);
  assert.equal(isValidArtworkUrl('https://127.0.0.1/secret.png'), false);
  assert.equal(isValidArtworkUrl('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isValidArtworkUrl('https://localhost:3000/img.png'), false);
});

test('saveUploadedBannerImage verifies PNG magic bytes and rejects forged payloads', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultdrop-media-'));
  try {
    // Minimal 12+ byte buffer with valid PNG signature
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52,
    ]);
    const res = saveUploadedBannerImage(
      `data:image/png;base64,${validPng.toString('base64')}`,
      tmpDir
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.ok(res.url.startsWith('/api/media/banner_'));
      assert.ok(res.url.endsWith('.png'));
      const resolved = resolveLocalArtworkFile(res.url, tmpDir);
      assert.ok(resolved && resolved.contentType === 'image/png');
    }

    // Spoofed PNG containing HTML text must be rejected
    const fakeHtml = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
    const badRes = saveUploadedBannerImage(
      `data:image/png;base64,${fakeHtml.toString('base64')}`,
      tmpDir
    );
    assert.equal(badRes.ok, false);

    // SVG must be rejected
    const svgRes = saveUploadedBannerImage(
      `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
      tmpDir
    );
    assert.equal(svgRes.ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('VaultEngine supports custom hero banners and category create, edit, artwork, and safe deletion', () => {
  const engine = new VaultEngine({ persistPath: null, initialState: createInitialVaultState() });

  // Custom HTTPS hero banner
  const updatedMenu = engine.updateMenuConfig('admin', {
    heroBannerUrl: 'https://cdn.example.com/custom-hero.jpg',
    welcomeTitle: 'VIP Gift Vault',
  });
  assert.equal(updatedMenu.heroBannerUrl, 'https://cdn.example.com/custom-hero.jpg');
  assert.equal(updatedMenu.welcomeTitle, 'VIP Gift Vault');

  // Create new category with custom artwork
  const withNewCat = engine.upsertCategory('admin', {
    id: '',
    label: 'Crypto Gift Cards',
    description: 'Prepaid crypto & travel vouchers',
    artworkUrl: '/api/media/banner_1700000_abcd1234.jpg',
    sortOrder: 4,
    visible: true,
  });
  const createdCat = withNewCat.categories.find((c) => c.label === 'Crypto Gift Cards');
  assert.ok(createdCat);
  assert.equal(createdCat.artworkUrl, '/api/media/banner_1700000_abcd1234.jpg');

  // Edit category and move to top (sortOrder: 0 before existing sortOrder: 1)
  const editedMenu = engine.upsertCategory('admin', {
    ...createdCat,
    label: 'Travel & Crypto',
    sortOrder: 0,
  });
  assert.equal(editedMenu.categories[0].label, 'Travel & Crypto');

  // Delete category safely reassigns vouchers and succeeds when >1 categories remain
  const delRes = engine.deleteCategory('admin', createdCat.id);
  assert.equal(delRes.ok, true);
  if (delRes.ok) {
    assert.equal(
      delRes.menu.categories.some((c) => c.id === createdCat.id),
      false
    );
  }
});
