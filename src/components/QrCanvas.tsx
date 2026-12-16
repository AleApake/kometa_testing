import React, { useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { useApp } from '../contexts/AppContext';
import { buildVerifyUrl } from '../utils/qr';
import type { QrInspectorPayload } from '../types/kometa';

interface QrCanvasProps {
  value: string;
  size?: number;
  inspector?: Omit<QrInspectorPayload, 'verifyUrl'>;
  className?: string;
}

export const QrCanvas: React.FC<QrCanvasProps> = ({ value, size = 84, inspector, className = '' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { openQrInspector } = useApp();

  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !value) return;
    QRCode.toCanvas(el, value, {
      width: size,
      margin: 1,
      color: { dark: '#0b2a63', light: '#ffffff' },
    }).catch(() => {});
  }, [value, size]);

  if (!inspector) {
    return <canvas ref={canvasRef} width={size} height={size} className={className} />;
  }

  const handleInspect = () => {
    openQrInspector({
      ...inspector,
      verifyUrl: buildVerifyUrl(inspector.sigCode),
    });
  };

  return (
    <button
      type="button"
      onClick={handleInspect}
      className={`qr-clickable border-0 bg-transparent p-0 inline-flex flex-col items-center ${className}`}
      title={`Periksa QR ${inspector.sigCode}`}
      aria-label={`Periksa tanda tangan QR ${inspector.signerName} (${inspector.sigCode})`}
    >
      <canvas ref={canvasRef} width={size} height={size} />
    </button>
  );
};
