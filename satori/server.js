/* ************************************************************************** */
/*                                                                            */
/*                                                   ▒▓              ▓▒       */
/*   server.js                                      ▒▒ ▓▓▓        ▓▓▓ ▒▒      */
/*                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      */
/*   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       */
/*                                                   ███████░░░░███████       */
/*   Created: 2026/12/08 21:47:21 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      */
/*   Updated: 2026/12/13 13:38:42 by Mapache            ▒ ░██  ██░ ▒          */
/*                                                         ██████             */
/*                                                                            */
/* ************************************************************************** */

import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import React from 'react';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { TorTugaCard } from './src/TorTugaCard.jsx';

const app = express();
app.use(express.json({ limit: '25mb' }));

// Load bundled @fontsource WOFF fonts (natively supported by Satori, full PT Latin-1 accents)
const bricolageFont = fs.readFileSync(
  path.resolve('node_modules/@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-800-normal.woff')
);
const plexMonoFont = fs.readFileSync(
  path.resolve('node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-700-normal.woff')
);

// Load mounted Logo+Logotype.png once at startup, trim transparent padding, and scale 20% larger (~520px wide)
const LOGO_PATH = process.env.LOGO_PATH || '/app/assets/Logo+Logotype.png';
const TARGET_LOGO_WIDTH = Number(process.env.LOGO_WIDTH || 520);
let logoDataUri = null;
let logoWidth = TARGET_LOGO_WIDTH;
let logoHeight = 149;

if (fs.existsSync(LOGO_PATH)) {
  const rawLogoBuf = fs.readFileSync(LOGO_PATH);
  let finalBuf = rawLogoBuf;
  let meta = await sharp(rawLogoBuf).metadata();
  try {
    const trimmed = await sharp(rawLogoBuf).trim().toBuffer({ resolveWithObject: true });
    if (trimmed.info.width > 10 && trimmed.info.height > 10) {
      finalBuf = trimmed.data;
      meta = trimmed.info;
    }
  } catch (_e) {
    // Fallback to untrimmed buffer if trim fails
  }
  const ratio = (meta.width && meta.height) ? (meta.width / meta.height) : 3.49;
  logoWidth = TARGET_LOGO_WIDTH;
  logoHeight = Math.round(TARGET_LOGO_WIDTH / ratio);
  logoDataUri = `data:image/png;base64,${finalBuf.toString('base64')}`;
  console.log(`[satori] Loaded Logo+Logotype from ${LOGO_PATH} -> rendered at ${logoWidth}x${logoHeight}px`);
} else {
  console.warn(`[satori] WARNING: Logo+Logotype not found at ${LOGO_PATH}`);
}

async function resolveImageDataUri({ imageBase64, imageUrl }) {
  let rawBuf = null;

  if (imageBase64) {
    const cleanB64 = String(imageBase64).replace(/^data:[^;]+;base64,/i, '').trim();
    rawBuf = Buffer.from(cleanB64, 'base64');
  } else if (imageUrl) {
    const res = await fetch(imageUrl);
    if (!res.ok) throw new Error(`Failed to fetch imageUrl (${res.status})`);
    rawBuf = Buffer.from(await res.arrayBuffer());
  }

  if (!rawBuf || rawBuf.length === 0) return null;

  // Auto-detect actual image bytes (PNG/WebP/JPEG) and normalize to a clean 1080x1350 PNG
  // so Satori's header parser never trips on MIME mismatches or JPEG DataView bounds
  const normalizedPng = await sharp(rawBuf)
    .rotate()
    .resize(1080, 1350, { fit: 'cover', position: 'centre' })
    .png({ compressionLevel: 1 })
    .toBuffer();

  return `data:image/png;base64,${normalizedPng.toString('base64')}`;
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, logoLoaded: Boolean(logoDataUri) });
});

app.post('/render', async (req, res) => {
  try {
    const {
      headline = 'Manchete de teste da TorTuga Demente',
      category = 'Política',
      editionNumber = null,
      imageBase64,
      imageUrl,
    } = req.body || {};

    const parsedEdition =
      editionNumber !== null && editionNumber !== undefined && editionNumber !== '' && Number(editionNumber) > 0
        ? Number(editionNumber)
        : null;

    const imageDataUri = await resolveImageDataUri({ imageBase64, imageUrl });

    const svg = await satori(
      React.createElement(TorTugaCard, {
        imageDataUri,
        logoDataUri,
        logoWidth,
        logoHeight,
        headline: String(headline).trim(),
        category,
        editionNumber: parsedEdition,
      }),
      {
        width: 1080,
        height: 1350,
        fonts: [
          { name: 'Bricolage Grotesque', data: bricolageFont, weight: 800, style: 'normal' },
          { name: 'IBM Plex Mono', data: plexMonoFont, weight: 700, style: 'normal' },
        ],
      }
    );

    const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } });
    const pngBuffer = resvg.render().asPng();
    const jpegBuffer = await sharp(pngBuffer).jpeg({ quality: 92, mozjpeg: true }).toBuffer();

    res.setHeader('Content-Type', 'image/jpeg');
    const fileTag = parsedEdition ? String(parsedEdition).padStart(4, '0') : 'draft';
    res.setHeader('Content-Disposition', `inline; filename="tortuga_${fileTag}.jpg"`);
    return res.send(jpegBuffer);
  } catch (err) {
    console.error('[satori] Render error:', err);
    return res.status(500).json({ error: err.message });
  }
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, '0.0.0.0', () => {
  console.log(`[satori] TorTuga Card Renderer listening on :${PORT}`);
});
