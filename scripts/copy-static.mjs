import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const root = process.cwd();
const out = join(root, 'dist');

const files = [
  'index.html',
  '404.html',
  'robots.txt',
  'sitemap.xml',
  'og-cover.jpg',
  'portfolio/RCHL-69.jpg',
  'portfolio/CLE-239.jpg',
  'portfolio/AML-116.jpg',
  'portfolio/ADN-108.jpg',
  'portfolio/DSCF5482.jpg',
  'portfolio/GEN-036.jpg',
  '_redirects',
  '_worker.js',
  'animate.css',
  'animate.js',
  'gate.css',
  'gate.js',
  'logo-hero.png',
  'logo-hero-white.png',
  'logo-pre.png',
  'logo-pre-white.png',
  'logo.png',
  'logo.svg',
  'logo-symbol.png',
  'logo-symbol-white.png',
  'logo-wordmark.png',
  'logo-wordmark-white.png',
  'favicon.png',
  'favicon-32.png',
  'apple-touch-icon.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'manifest.webmanifest',
  'sw.js',
  'pwa-register.js',
  'payment-qr.png',
  'invitations-assets/botanical-corner.webp',
  'invitations-assets/sample-cover.webp',
  'src/features/deliveries/deliveryMessages.js',
  'src/utils/dbSearch.js',
  'src/utils/googleDrive.js',
  'src/utils/invitationHelpers.js',
];

for (const file of files) {
  const target = join(out, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, file), target);
}
