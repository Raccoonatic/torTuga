/* ************************************************************************** */
/*                                                                            */
/*                                                   ▒▓              ▓▒       */
/*   TorTugaCard.jsx                                ▒▒ ▓▓▓        ▓▓▓ ▒▒      */
/*                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      */
/*   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       */
/*                                                   ███████░░░░███████       */
/*   Created: 2026/12/08 21:46:34 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      */
/*   Updated: 2026/12/10 00:09:35 by Mapache            ▒ ░██  ██░ ▒          */
/*                                                         ██████             */
/*                                                                            */
/* ************************************************************************** */

import React from 'react';
import { resolveCategoryTheme } from './categories.js';

function buildBenDayDots(accentHex) {
  const dots = [];

  for (let row = 0; row < 20; row++) {
    const y = 770 + row * 21;
    const baseEdgeX = 1022 - row * 3.1;
    for (let col = 0; col < 5; col++) {
      const x = baseEdgeX - col * 19 + (row % 2 === 0 ? 0 : 9);
      const r = Math.max(1.8, 5.4 - col * 0.95);
      const fill = col % 2 === 0 ? '#09090B' : accentHex;
      dots.push({ cx: x, cy: y, r, fill, key: `r-${row}-${col}` });
    }
  }

  for (let col = 0; col < 26; col++) {
    const x = 435 + col * 20;
    const baseEdgeY = 1265 - col * 3.5;
    for (let row = 0; row < 4; row++) {
      const y = baseEdgeY - row * 18 + (col % 2 === 0 ? 0 : 8);
      const r = Math.max(1.8, 5.2 - row * 1.0);
      const fill = row % 2 === 0 ? '#09090B' : accentHex;
      dots.push({ cx: x, cy: y, r, fill, key: `b-${col}-${row}` });
    }
  }

  return dots;
}

export function TorTugaCard({
  imageDataUri,
  logoDataUri,
  logoWidth = 520,
  logoHeight = 149,
  headline,
  category = 'Política',
  editionNumber = null,
}) {
  const theme = resolveCategoryTheme(category);
  const hasEdition = Number.isInteger(Number(editionNumber)) && Number(editionNumber) > 0;
  const formattedId = hasEdition ? `#${String(editionNumber).padStart(4, '0')}` : 'DRAFT';
  const benDayDots = buildBenDayDots(theme.color);
  const headlineFontSize = headline.length > 72 ? '56px' : '64px';

  return (
    <div
      style={{
        position: 'relative',
        width: '1080px',
        height: '1350px',
        display: 'flex',
        overflow: 'hidden',
        backgroundColor: '#09090B',
      }}
    >
      {/* LAYER 5: BASE EDITORIAL IMAGE */}
      {imageDataUri ? (
        <img
          src={imageDataUri}
          width={1080}
          height={1350}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '1080px',
            height: '1350px',
            objectFit: 'cover',
          }}
        />
      ) : null}

      {/* Subtle bottom legibility gradient so floating white headline always pops */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: '620px',
          display: 'flex',
          backgroundImage:
            'linear-gradient(to top, rgba(9,9,11,0.78) 0%, rgba(9,9,11,0.35) 55%, rgba(9,9,11,0) 100%)',
        }}
      />

      {/* LAYER 4: TAPERED BACKWARDS-L HALF-FRAME OVERLAY (65% Opacity) */}
      <svg
        width="1080"
        height="1350"
        viewBox="0 0 1080 1350"
        style={{ position: 'absolute', top: 0, left: 0 }}
      >
        <g opacity="0.65">
          {benDayDots.map((dot) => (
            <circle key={dot.key} cx={dot.cx} cy={dot.cy} r={dot.r} fill={dot.fill} />
          ))}

          <polygon
            points="1080,0 1080,1350 0,1350 540,1222 962,1178 996,880 1038,540"
            fill={theme.color}
          />

          {/* Stepped-Fret Tribal Cuts (Right Leg) */}
          <path
            d="M1080,780 L1006,838 L1006,872 L1052,840 L1052,884 L998,926 L996,958 L1068,906 L1068,952 L992,1008 L990,1040 L1080,978 Z"
            fill="#09090B"
          />
          <path
            d="M1080,1018 L990,1076 L986,1108 L1046,1072 L1046,1112 L1080,1090 Z"
            fill="#09090B"
          />

          {/* Stepped-Fret Tribal Cuts (Bottom-Left Leg — stops before category lane) */}
          <path d="M210,1350 L278,1284 L318,1274 L268,1350 Z" fill="#09090B" />
          <path
            d="M326,1350 L388,1258 L442,1245 L414,1296 L462,1284 L424,1350 L382,1350 L408,1306 L362,1316 L342,1350 Z"
            fill="#09090B"
          />
          <path d="M474,1350 L516,1232 L548,1225 L524,1350 Z" fill="#09090B" />
        </g>
      </svg>

      {/* LAYER 3: SINGLE-LINE CATEGORY + 4-DIGIT GLITCH #ID (100% Opacity) */}
      <div
        style={{
          position: 'absolute',
          right: '42px',
          bottom: '38px',
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          gap: '22px',
        }}
      >
        <span
          style={{
            fontFamily: 'IBM Plex Mono',
            fontWeight: 700,
            fontSize: '34px',
            letterSpacing: '0.06em',
            color: '#09090B',
            textShadow: '2px 2px 0px #FAFAFA, -1px -1px 0px rgba(250,250,250,0.8)',
          }}
        >
          {theme.label}
        </span>

        <div
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              position: 'absolute',
              top: '-5px',
              left: '-5px',
              right: '5px',
              bottom: '5px',
              display: 'flex',
              backgroundColor: theme.glitchA,
            }}
          />
          <div
            style={{
              position: 'absolute',
              top: '5px',
              left: '5px',
              right: '-5px',
              bottom: '-5px',
              display: 'flex',
              backgroundColor: theme.glitchB,
            }}
          />
          <div
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: '#09090B',
              border: '3px solid #FAFAFA',
              padding: '8px 20px',
            }}
          >
            <span
              style={{
                fontFamily: 'IBM Plex Mono',
                fontWeight: 700,
                fontSize: '34px',
                letterSpacing: '0.04em',
                color: '#FAFAFA',
                lineHeight: 1,
              }}
            >
              {formattedId}
            </span>
          </div>
        </div>
      </div>

      {/* LAYER 2: BOX-FREE FLOATING HEADLINE (100% Opacity) */}
      <div
        style={{
          position: 'absolute',
          left: '52px',
          bottom: '190px',
          maxWidth: '830px',
          display: 'flex',
        }}
      >
        <span
          style={{
            fontFamily: 'Bricolage Grotesque',
            fontWeight: 800,
            fontSize: headlineFontSize,
            lineHeight: 0.98,
            letterSpacing: '-0.03em',
            color: '#FAFAFA',
            textShadow: '0px 4px 0px #09090B, 0px 10px 24px rgba(0, 0, 0, 0.9)',
          }}
        >
          {headline}
        </span>
      </div>

      {/* LAYER 1: PRE-BUILT Logo+Logotype.png OVERLAY (+20% Larger, 100% Opacity) */}
      {logoDataUri ? (
        <div
          style={{
            position: 'absolute',
            top: '34px',
            left: '38px',
            display: 'flex',
          }}
        >
          <img
            src={logoDataUri}
            width={logoWidth}
            height={logoHeight}
            style={{
              width: `${logoWidth}px`,
              height: `${logoHeight}px`,
              objectFit: 'contain',
              filter: 'drop-shadow(0px 4px 12px rgba(0, 0, 0, 0.85))',
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
