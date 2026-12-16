export function buildVerifyUrl(token) {
  if (typeof window === 'undefined') return token;
  return `${window.location.origin}/verifikasi/${encodeURIComponent(token)}`;
}

export function extractTokenFromQrPayload(raw) {
  const txt = (raw || '').trim();
  if (!txt) return '';
  try {
    if (txt.startsWith('http://') || txt.startsWith('https://')) {
      const url = new URL(txt);
      const qTok = url.searchParams.get('token');
      if (qTok) return qTok.trim();
      const parts = url.pathname.split('/').filter(Boolean);
      const last = parts[parts.length - 1];
      if (last && last !== 'verifikasi') return decodeURIComponent(last);
    }
  } catch {
    // plain text fallback
  }
  const match = txt.match(/((?:KM|SG)-[A-Za-z0-9_-]+)/);
  if (match) return match[1];
  return txt;
}

export async function renderQrToCanvas(canvas, value, size = 128) {
  if (!canvas || !value) return;
  const qrLib = window.QRCode;
  if (!qrLib || typeof qrLib.toCanvas !== 'function') return;
  try {
    await qrLib.toCanvas(canvas, value, {
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  } catch {
    // ignore canvas errors
  }
}

export function mountQrCanvases(root = document) {
  const canvases = root.querySelectorAll('canvas[data-qr-value]');
  canvases.forEach((canvas) => {
    const value = canvas.getAttribute('data-qr-value') || '';
    const size = Number(canvas.getAttribute('data-qr-size') || '128');
    renderQrToCanvas(canvas, value, size);
  });
}

export async function decodeQrFromImageFile(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (typeof window.jsQR !== 'function') return null;
  const code = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'attemptBoth' });
  return code ? code.data : null;
}
