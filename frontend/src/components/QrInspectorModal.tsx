import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import { useApp } from '../contexts/AppContext';
import { formatDateTime } from '../utils/workflow';
import { Icon } from './Icon';

export const QrInspectorModal: React.FC = () => {
  const { qrInspector, openQrInspector, toast, lang } = useApp();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!qrInspector || !canvasRef.current) return;
    QRCode.toCanvas(canvasRef.current, qrInspector.verifyUrl || qrInspector.sigCode, {
      width: 170,
      margin: 2,
      color: { dark: '#0b2a63', light: '#ffffff' },
    }).catch(() => {});
  }, [qrInspector]);

  if (!qrInspector) return null;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(qrInspector.sigCode);
      toast('Kode QR disalin', 'ok', qrInspector.sigCode);
    } catch {
      toast('Gagal menyalin kode', 'warn');
    }
  };

  const downloadPng = () => {
    if (!canvasRef.current) return;
    const url = canvasRef.current.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `KOMETA-QR-${qrInspector.sigCode}.png`;
    a.click();
  };

  return (
    <div
      className="mback"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-insp-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) openQrInspector(null);
      }}
    >
      <div className="modal">
        <div className="m-head">
          <h3 id="qr-insp-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="qr" size={18} /> Detail Tanda Tangan QR
          </h3>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 34, height: 34 }}
            onClick={() => openQrInspector(null)}
            aria-label="Tutup modal QR"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="m-body">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ padding: 10, border: '1px solid var(--line)', borderRadius: 12, background: '#fff' }}>
              <canvas ref={canvasRef} width={170} height={170} />
            </div>
            <span className="badge b-ok" style={{ marginTop: 10 }}>
              <span className="dot" /> Terverifikasi Kriptografis KOMETA
            </span>
          </div>

          <div className="kv-row">
            <div className="kv-lbl">Kode Tanda Tangan</div>
            <div className="kv-val mono">{qrInspector.sigCode}</div>
          </div>
          <div className="kv-row">
            <div className="kv-lbl">Penandatangan</div>
            <div className="kv-val">
              <b>{qrInspector.signerName}</b>
            </div>
          </div>
          <div className="kv-row">
            <div className="kv-lbl">Jabatan</div>
            <div className="kv-val">{qrInspector.signerTitle}</div>
          </div>
          {qrInspector.signerNip && (
            <div className="kv-row">
              <div className="kv-lbl">NIP / NIM</div>
              <div className="kv-val mono">{qrInspector.signerNip}</div>
            </div>
          )}
          {qrInspector.nomor && (
            <div className="kv-row">
              <div className="kv-lbl">Nomor Surat</div>
              <div className="kv-val mono">{qrInspector.nomor}</div>
            </div>
          )}
          <div className="kv-row">
            <div className="kv-lbl">Waktu Persetujuan</div>
            <div className="kv-val">{formatDateTime(qrInspector.approvedAt, lang)}</div>
          </div>
          {qrInspector.order !== undefined && (
            <div className="kv-row">
              <div className="kv-lbl">Urutan Tahap</div>
              <div className="kv-val">Tahap ke-{qrInspector.order}</div>
            </div>
          )}
          {qrInspector.approvedAfter && (
            <div className="kv-row">
              <div className="kv-lbl">Rantai Sebelumnya</div>
              <div className="kv-val">{qrInspector.approvedAfter}</div>
            </div>
          )}
        </div>

        <div className="m-foot" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sec btn-sm" onClick={copyCode}>
            <Icon name="copy" size={14} /> Salin Kode
          </button>
          <button type="button" className="btn btn-sec btn-sm" onClick={downloadPng}>
            <Icon name="download" size={14} /> Unduh PNG
          </button>
          <Link
            to={`/verifikasi/${encodeURIComponent(qrInspector.sigCode)}`}
            onClick={() => openQrInspector(null)}
            className="btn btn-pri btn-sm"
            style={{ textDecoration: 'none' }}
          >
            <Icon name="shield" size={14} /> Buka Verifikasi Publik
          </Link>
        </div>
      </div>
    </div>
  );
};
