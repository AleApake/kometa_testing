import QRCode from 'qrcode';
import jsQR from 'jsqr';

export async function renderQrToCanvas(canvas: HTMLCanvasElement, text: string, size = 92): Promise<void> {
  await QRCode.toCanvas(canvas, text, {
    width: size,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#0f1e3c', light: '#ffffff' },
  });
}

export async function generateQrPngDataUrl(text: string, size = 260): Promise<string> {
  return QRCode.toDataURL(text, {
    width: size,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0f1e3c', light: '#ffffff' },
  });
}

export async function decodeQrFromImageFile(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, imageData.width, imageData.height);
        resolve(decoded ? decoded.data : null);
      };
      img.onerror = () => resolve(null);
      img.src = String(reader.result || '');
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export function extractTokenFromQrPayload(raw: string): string {
  const trimmed = (raw || '').trim();
  const match = trimmed.match(/\/verifikasi\/([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  return trimmed;
}

export function buildVerifyUrl(token: string): string {
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://kometa-ubl.vercel.app';
  return `${origin}/#/verifikasi/${encodeURIComponent(token)}`;
}

