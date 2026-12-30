import React, { useEffect, useState } from 'react';

const RAW_LOGO_URL = '/assets/aistudio/___________3b3d6e53.jpg';

let cachedTransparentLogoUrl: string | null = null;
let inflightLogoPromise: Promise<string | null> | null = null;

/**
 * Removes the solid white backdrop from the official АГНКС «Лимон» JPEG logo
 * while preserving the two interior white lemon seeds via exterior flood-fill
 * above the horizon arc and clean luma keying below the arc (clearing enclosed
 * letter counters such as inside «о»).
 */
function buildTransparentLogoDataUrl(): Promise<string | null> {
  if (cachedTransparentLogoUrl) {
    return Promise.resolve(cachedTransparentLogoUrl);
  }
  if (inflightLogoPromise) {
    return inflightLogoPromise;
  }

  inflightLogoPromise = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxWidth = 560;
        const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }

        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const data = imageData.data;

        const isNearWhite = (idx: number, threshold = 228) => {
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const minC = Math.min(r, g, b);
          const maxC = Math.max(r, g, b);
          return minC >= threshold && maxC - minC <= 26;
        };

        // 1. Exterior BFS flood-fill for outer white background (keeps interior white seeds)
        const total = w * h;
        const visited = new Uint8Array(total);
        const queue = new Int32Array(total);
        let head = 0;
        let tail = 0;

        const enqueue = (x: number, y: number) => {
          if (x < 0 || x >= w || y < 0 || y >= h) return;
          const p = y * w + x;
          if (visited[p]) return;
          const idx = p * 4;
          if (!isNearWhite(idx, 214)) return;
          visited[p] = 1;
          queue[tail++] = p;
        };

        for (let x = 0; x < w; x++) {
          enqueue(x, 0);
          enqueue(x, h - 1);
        }
        for (let y = 0; y < h; y++) {
          enqueue(0, y);
          enqueue(w - 1, y);
        }

        while (head < tail) {
          const p = queue[head++];
          const x = p % w;
          const y = (p - x) / w;
          enqueue(x + 1, y);
          enqueue(x - 1, y);
          enqueue(x, y + 1);
          enqueue(x, y - 1);
        }

        // Wordmark region begins below the lemon slice (~44% of height)
        const wordmarkStartY = Math.floor(h * 0.44);

        // 2. Apply clean alpha keying
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const p = y * w + x;
            const idx = p * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const minC = Math.min(r, g, b);
            const maxC = Math.max(r, g, b);
            const sat = maxC - minC;

            if (visited[p]) {
              data[idx + 3] = 0;
            } else if (y >= wordmarkStartY && minC >= 216 && sat <= 34) {
              // Remove interior white counters inside Cyrillic letters («о», gaps)
              data[idx + 3] = 0;
            } else if (minC >= 190 && sat <= 40) {
              // Soft anti-aliased fringe smoothing for pixels adjacent to transparent background
              let touchesBg = false;
              if (x > 0 && visited[p - 1]) touchesBg = true;
              else if (x + 1 < w && visited[p + 1]) touchesBg = true;
              else if (y > 0 && visited[p - w]) touchesBg = true;
              else if (y + 1 < h && visited[p + w]) touchesBg = true;
              else if (y >= wordmarkStartY) touchesBg = true;

              if (touchesBg) {
                const factor = Math.max(0, Math.min(1, (242 - minC) / 52));
                data[idx + 3] = Math.round(factor * 255);
              }
            }
          }
        }

        ctx.putImageData(imageData, 0, 0);

        // 3. Tightly crop empty bottom/side whitespace so sizing is predictable
        let minX = w;
        let minY = h;
        let maxX = 0;
        let maxY = 0;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            if (data[(y * w + x) * 4 + 3] > 18) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }

        const pad = 4;
        const cropX = Math.max(0, minX - pad);
        const cropY = Math.max(0, minY - pad);
        const cropW = Math.max(1, Math.min(w - cropX, maxX - minX + 1 + pad * 2));
        const cropH = Math.max(1, Math.min(h - cropY, maxY - minY + 1 + pad * 2));

        const cropped = document.createElement('canvas');
        cropped.width = cropW;
        cropped.height = cropH;
        const cCtx = cropped.getContext('2d');
        if (!cCtx) {
          resolve(null);
          return;
        }
        cCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

        cachedTransparentLogoUrl = cropped.toDataURL('image/png');
        resolve(cachedTransparentLogoUrl);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = RAW_LOGO_URL;
  });

  return inflightLogoPromise;
}

interface LimonBrandLogoProps {
  className?: string;
  height?: number;
  withGlow?: boolean;
}

export const LimonBrandLogo: React.FC<LimonBrandLogoProps> = ({
  className = '',
  height = 56,
  withGlow = true,
}) => {
  const [logoUrl, setLogoUrl] = useState<string | null>(cachedTransparentLogoUrl);

  useEffect(() => {
    let active = true;
    if (!logoUrl) {
      void buildTransparentLogoDataUrl().then((url) => {
        if (active && url) setLogoUrl(url);
      });
    }
    return () => {
      active = false;
    };
  }, [logoUrl]);

  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt="АГНКС «Лимон»"
        referrerPolicy="no-referrer"
        style={{ height: `${height}px` }}
        className={`w-auto object-contain select-none ${
          withGlow ? 'drop-shadow-[0_4px_18px_rgba(245,212,40,0.22)]' : ''
        } ${className}`}
      />
    );
  }

  // Instant clean vector fallback while offscreen cutout completes (~10ms)
  return (
    <svg
      height={height}
      viewBox="0 0 120 96"
      fill="none"
      aria-label="АГНКС «Лимон»"
      className={`w-auto select-none ${className}`}
    >
      <path
        d="M22 54C22 28 39 10 60 10C81 10 98 28 98 54"
        fill="#F5E628"
        stroke="#363B42"
        strokeWidth="4"
      />
      <path
        d="M8 66C36 46 84 46 112 66C84 56 36 56 8 66Z"
        fill="#4EB546"
      />
      <path
        d="M36 86C54 81 74 80 94 84"
        stroke="#F5E628"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
    </svg>
  );
};
