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
  'portfolio/hero-rochelle.jpg',
  'portfolio/hero-cleon.jpg',
  'portfolio/hero-anson.jpg',
  'portfolio/studio-alden.jpg',
  'portfolio/studio-rita.jpg',
  'portfolio/studio-genevie.jpg',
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
  'src/features/deliveries/deliveryMessages.js',
  'src/utils/dbSearch.js',
  'src/utils/googleDrive.js',
];

for (const file of files) {
  const target = join(out, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, file), target);
}
