export interface CoverMeta {
  title: string;
  author: string;
  category: string;
  description?: string;
}

interface Palette {
  bg1: string;
  bg2: string;
  bg3: string;
  accent: string;
  accentSoft: string;
  glow: string;
  sealBg: string;
  motif: 'mountain' | 'arcane' | 'eclipse' | 'bloom' | 'astrolabe';
}

const CATEGORY_PALETTES: Record<string, Palette[]> = {
  仙侠武侠: [
    {
      bg1: '#0b1e1c',
      bg2: '#173b36',
      bg3: '#091211',
      accent: '#e2c275',
      accentSoft: '#94d2bd',
      glow: '#2a9d8f',
      sealBg: '#9b2226',
      motif: 'mountain',
    },
    {
      bg1: '#1a1612',
      bg2: '#33291e',
      bg3: '#0f0c09',
      accent: '#e6be8a',
      accentSoft: '#d4a373',
      glow: '#b08968',
      sealBg: '#991b1b',
      motif: 'mountain',
    },
  ],
  玄幻奇幻: [
    {
      bg1: '#140f24',
      bg2: '#2a1b4a',
      bg3: '#0d0917',
      accent: '#f5c451',
      accentSoft: '#c4b5fd',
      glow: '#7c3aed',
      sealBg: '#b91c1c',
      motif: 'arcane',
    },
    {
      bg1: '#1f1010',
      bg2: '#421a1a',
      bg3: '#110808',
      accent: '#f59e0b',
      accentSoft: '#fca5a5',
      glow: '#dc2626',
      sealBg: '#991b1b',
      motif: 'arcane',
    },
  ],
  奇幻悬疑: [
    {
      bg1: '#0f172a',
      bg2: '#1e1b4b',
      bg3: '#070b14',
      accent: '#eab308',
      accentSoft: '#93c5fd',
      glow: '#4f46e5',
      sealBg: '#9f1239',
      motif: 'eclipse',
    },
    {
      bg1: '#18181b',
      bg2: '#2e1f27',
      bg3: '#09090b',
      accent: '#fbbf24',
      accentSoft: '#fda4af',
      glow: '#9f1239',
      sealBg: '#be123c',
      motif: 'eclipse',
    },
  ],
  现代言情: [
    {
      bg1: '#3b1828',
      bg2: '#6b2740',
      bg3: '#210d16',
      accent: '#fde68a',
      accentSoft: '#fbcfe8',
      glow: '#ec4899',
      sealBg: '#be185d',
      motif: 'bloom',
    },
  ],
  历史科幻: [
    {
      bg1: '#0a1628',
      bg2: '#162c4d',
      bg3: '#060c18',
      accent: '#38bdf8',
      accentSoft: '#fcd34d',
      glow: '#0284c7',
      sealBg: '#b45309',
      motif: 'astrolabe',
    },
  ],
};

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hashTitle(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function splitTitleLines(title: string): string[] {
  const clean = title.trim() || '无名之书';
  if (clean.length <= 5) return [clean];
  if (clean.length <= 10) {
    const mid = Math.ceil(clean.length / 2);
    return [clean.slice(0, mid), clean.slice(mid)];
  }
  const chunk = Math.min(7, Math.ceil(clean.length / 3));
  const lines: string[] = [];
  for (let i = 0; i < clean.length && lines.length < 3; i += chunk) {
    lines.push(clean.slice(i, i + chunk));
  }
  if (clean.length > chunk * 3) {
    lines[2] = lines[2].slice(0, Math.max(1, lines[2].length - 1)) + '…';
  }
  return lines;
}

function renderMotif(palette: Palette): string {
  switch (palette.motif) {
    case 'mountain':
      return `
        <circle cx="295" cy="148" r="54" fill="${palette.accent}" opacity="0.14"/>
        <circle cx="295" cy="148" r="38" fill="${palette.accent}" opacity="0.22"/>
        <path d="M0 420 Q85 335 165 385 T330 355 T400 390 L400 560 L0 560 Z" fill="#000000" opacity="0.28"/>
        <path d="M0 455 Q110 385 215 430 T400 410 L400 560 L0 560 Z" fill="#000000" opacity="0.38"/>
        <path d="M0 495 Q140 445 265 480 T400 465 L400 560 L0 560 Z" fill="#000000" opacity="0.52"/>
        <path d="M238 145 q10 -9 20 0 q10 -9 20 0" stroke="${palette.accent}" stroke-width="1.6" fill="none" opacity="0.55"/>
        <path d="M266 128 q7 -6 14 0 q7 -6 14 0" stroke="${palette.accent}" stroke-width="1.2" fill="none" opacity="0.4"/>
      `;
    case 'arcane':
      return `
        <g opacity="0.25" stroke="${palette.accent}" fill="none">
          <circle cx="200" cy="255" r="145" stroke-width="1.2" stroke-dasharray="6 5"/>
          <circle cx="200" cy="255" r="118" stroke-width="1"/>
          <circle cx="200" cy="255" r="88" stroke-width="0.8" stroke-dasharray="2 4"/>
          <polygon points="200,122 315,321 85,321" stroke-width="0.9"/>
          <polygon points="200,388 315,189 85,189" stroke-width="0.9"/>
        </g>
        <path d="M0 460 Q120 420 220 455 T400 435 L400 560 L0 560 Z" fill="#000000" opacity="0.4"/>
      `;
    case 'eclipse':
      return `
        <circle cx="200" cy="170" r="68" fill="${palette.accent}" opacity="0.16"/>
        <circle cx="200" cy="170" r="52" fill="${palette.bg1}"/>
        <circle cx="200" cy="170" r="54" fill="none" stroke="${palette.accent}" stroke-width="1.5" opacity="0.6"/>
        <ellipse cx="200" cy="440" rx="230" ry="52" fill="${palette.glow}" opacity="0.16"/>
        <path d="M0 445 L75 400 L110 422 L175 375 L230 415 L315 385 L400 430 L400 560 L0 560 Z" fill="#000000" opacity="0.45"/>
      `;
    case 'bloom':
      return `
        <circle cx="310" cy="155" r="85" fill="${palette.accentSoft}" opacity="0.13"/>
        <circle cx="95" cy="410" r="95" fill="${palette.glow}" opacity="0.15"/>
        <path d="M20 470 Q150 385 260 445 T400 390" stroke="${palette.accent}" stroke-width="1.5" fill="none" opacity="0.4"/>
        <circle cx="115" cy="150" r="4" fill="${palette.accent}" opacity="0.5"/>
        <circle cx="315" cy="360" r="5" fill="${palette.accentSoft}" opacity="0.45"/>
        <circle cx="275" cy="135" r="3" fill="#ffffff" opacity="0.5"/>
      `;
    case 'astrolabe':
    default:
      return `
        <g opacity="0.28" stroke="${palette.accent}" fill="none">
          <circle cx="200" cy="250" r="142" stroke-width="1.1"/>
          <ellipse cx="200" cy="250" rx="142" ry="52" stroke-width="0.9" transform="rotate(-24 200 250)"/>
          <ellipse cx="200" cy="250" rx="142" ry="52" stroke-width="0.9" transform="rotate(24 200 250)"/>
          <line x1="58" y1="250" x2="342" y2="250" stroke-width="0.7" stroke-dasharray="4 4"/>
          <line x1="200" y1="108" x2="200" y2="392" stroke-width="0.7" stroke-dasharray="4 4"/>
        </g>
        <circle cx="88" cy="132" r="2.2" fill="#ffffff" opacity="0.7"/>
        <circle cx="322" cy="164" r="1.8" fill="#ffffff" opacity="0.6"/>
        <circle cx="298" cy="398" r="2.4" fill="${palette.accentSoft}" opacity="0.7"/>
      `;
  }
}

export function generateArtisticCoverSvg(meta: CoverMeta): string {
  const rawTitle = (meta.title || '未命名小说').trim();
  // Collapse extraneous spaces inside Chinese titles like "蛊真      人" -> "蛊真人"
  const title = /^[\u4e00-\u9fff\s·：《》]+$/.test(rawTitle)
    ? rawTitle.replace(/\s+/g, '')
    : rawTitle.replace(/\s+/g, ' ');
  const author = (meta.author || '佚名').trim();
  const category = (meta.category || '精品小说').trim();

  const pool = CATEGORY_PALETTES[category] || CATEGORY_PALETTES['玄幻奇幻'];
  const h = hashTitle(`${title}:${author}`);
  const palette = pool[h % pool.length];
  const lines = splitTitleLines(title);
  const fontSize = lines.length === 1 ? (title.length <= 3 ? 52 : 42) : lines.length === 2 ? 38 : 31;
  const lineHeight = fontSize + 14;
  const startY = 258 - ((lines.length - 1) * lineHeight) / 2;
  const sealChar = title.replace(/[《》\s]/g, '').slice(0, 2) || '声阅';

  const titleSvg = lines
    .map(
      (line, idx) =>
        `<text x="200" y="${Math.round(startY + idx * lineHeight)}" text-anchor="middle" fill="#FFFDF7" font-size="${fontSize}" font-weight="700" letter-spacing="4" font-family="'Noto Serif SC','Songti SC','STSong','SimSun',Georgia,serif" filter="url(#txtShadow)">${escapeXml(line)}</text>`
    )
    .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560" width="400" height="560">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.bg1}"/>
      <stop offset="52%" stop-color="${palette.bg2}"/>
      <stop offset="100%" stop-color="${palette.bg3}"/>
    </linearGradient>
    <radialGradient id="topGlow" cx="50%" cy="32%" r="58%">
      <stop offset="0%" stop-color="${palette.glow}" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="${palette.bg3}" stop-opacity="0"/>
    </radialGradient>
    <filter id="txtShadow" x="-15%" y="-15%" width="130%" height="130%">
      <feDropShadow dx="0" dy="3" stdDeviation="5" flood-color="#000000" flood-opacity="0.55"/>
    </filter>
  </defs>

  <rect width="400" height="560" fill="url(#bgGrad)"/>
  <rect width="400" height="560" fill="url(#topGlow)"/>
  ${renderMotif(palette)}

  <!-- Book Spine Highlight -->
  <rect x="0" y="0" width="14" height="560" fill="#ffffff" opacity="0.06"/>
  <line x1="14" y1="0" x2="14" y2="560" stroke="#000000" stroke-opacity="0.35" stroke-width="1"/>

  <!-- Double Classical Frame -->
  <rect x="22" y="22" width="356" height="516" rx="6" fill="none" stroke="${palette.accent}" stroke-opacity="0.52" stroke-width="1.2"/>
  <rect x="29" y="29" width="342" height="502" rx="4" fill="none" stroke="${palette.accent}" stroke-opacity="0.22" stroke-width="0.8"/>

  <!-- Category Pill -->
  <rect x="142" y="58" width="116" height="26" rx="13" fill="#000000" fill-opacity="0.32" stroke="${palette.accent}" stroke-opacity="0.55" stroke-width="0.9"/>
  <text x="200" y="75" text-anchor="middle" fill="${palette.accent}" font-size="12" letter-spacing="3" font-family="'PingFang SC','Microsoft YaHei',sans-serif">${escapeXml(category)}</text>

  <!-- Ornamental Divider -->
  <line x1="120" y1="184" x2="280" y2="184" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="0.9"/>
  <circle cx="200" cy="184" r="3" fill="${palette.accent}" opacity="0.8"/>

  <!-- Main Book Title -->
  ${titleSvg}

  <!-- Bottom Divider & Traditional Seal -->
  <line x1="120" y1="${Math.round(startY + lines.length * lineHeight + 6)}" x2="280" y2="${Math.round(startY + lines.length * lineHeight + 6)}" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="0.9"/>
  <g transform="translate(182, ${Math.min(410, Math.round(startY + lines.length * lineHeight + 24))})">
    <rect x="0" y="0" width="36" height="36" rx="5" fill="${palette.sealBg}" stroke="${palette.accent}" stroke-opacity="0.7" stroke-width="1"/>
    <text x="18" y="23" text-anchor="middle" fill="#FFF7ED" font-size="13" font-weight="700" font-family="'Noto Serif SC','Songti SC',serif">${escapeXml(sealChar)}</text>
  </g>

  <!-- Author & Imprint -->
  <text x="200" y="476" text-anchor="middle" fill="${palette.accentSoft}" font-size="15" letter-spacing="3" font-family="'Noto Serif SC','PingFang SC',sans-serif">${escapeXml(author)} · 著</text>
  <text x="200" y="505" text-anchor="middle" fill="#ffffff" fill-opacity="0.42" font-size="10" letter-spacing="4" font-family="'PingFang SC','Microsoft YaHei',sans-serif">声阅阁 · 有声典藏版</text>
</svg>`;
}
