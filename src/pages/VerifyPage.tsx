import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import jsQR from 'jsqr';
import { api } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { extractTokenFromQrPayload } from '../utils/qr';
import { formatDateTime } from '../utils/workflow';
import { BrandCrest, Icon } from '../components/Icon';
import type { VerifyPublicResult } from '../types/kometa';

export const VerifyPage: React.FC = () => {
  const { token: urlToken } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [inputCode, setInputCode] = useState(urlToken || '');
  const [result, setResult] = useState<VerifyPublicResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const runVerify = useCallback(
    async (raw: string) => {
      const clean = extractTokenFromQrPayload(raw);
      if (!clean) {
        setResult({ valid: false, token: '', detail: 'Masukkan atau pindai kode verifikasi QR terlebih dahulu.' });
        return;
      }
      setInputCode(clean);
      setLoading(true);
      try {
        const res = await api.verifyPublicToken(clean);
        setResult(res);
      } catch (err: unknown) {
        const payload = (err as { payload?: VerifyPublicResult })?.payload;
        if (payload && typeof payload === 'object') {
          setResult(payload);
        } else {
          setResult({
            valid: false,
            token: clean,
            detail: err instanceof Error ? err.message : 'Kode QR tidak valid atau tidak terdaftar.',
          });
        }
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (urlToken) {
      runVerify(urlToken);
    }
    return () => stopCamera();
  }, [urlToken, runVerify, stopCamera]);

  const startCamera = async () => {
    setCameraError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Browser tidak mendukung akses kamera langsung. Gunakan unggah gambar QR atau input kode.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        const scanTick = () => {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas || !streamRef.current) return;
          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height);
              if (code?.data) {
                stopCamera();
                const tok = extractTokenFromQrPayload(code.data);
                navigate(`/verifikasi/${encodeURIComponent(tok)}`);
                runVerify(tok);
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanTick);
        };
        rafRef.current = requestAnimationFrame(scanTick);
      });
    } catch {
      setCameraError('Izin kamera ditolak atau kamera tidak ditemukan. Unggah file gambar QR sebagai alternatif.');
      stopCamera();
    }
  };

  const handleUploadQrImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, c.width, c.height);
        const decoded = jsQR(imgData.data, imgData.width, imgData.height);
        if (decoded?.data) {
          const tok = extractTokenFromQrPayload(decoded.data);
          navigate(`/verifikasi/${encodeURIComponent(tok)}`);
          runVerify(tok);
        } else {
          setResult({
            valid: false,
            token: '',
            detail: 'QR code tidak terbaca dari gambar yang diunggah. Pastikan gambar fokus dan jelas.',
          });
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className="verify-wrap">
      <div className="verify-card">
        <div className="card card-p" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
            <div className="brand-mark" style={{ width: 40, height: 40 }}>
              <BrandCrest size={22} />
            </div>
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <h1 style={{ fontSize: 19, fontWeight: 800 }}>Verifikasi Keaslian Dokumen KOMETA</h1>
              <p style={{ fontSize: 13, color: 'var(--muted)' }}>
                Periksa token QR dokumen akhir (<span className="mono">KM-...</span>) atau tanda tangan pejabat (
                <span className="mono">SG-...</span>) secara real-time terhadap database resmi Universitas Budi Luhur.
              </p>
            </div>
            <Link to={user ? '/dashboard' : '/login'} className="btn btn-sec btn-sm" style={{ textDecoration: 'none' }}>
              <Icon name="back" size={14} /> {user ? 'Dasbor' : 'Masuk'}
            </Link>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = extractTokenFromQrPayload(inputCode);
              if (clean) navigate(`/verifikasi/${encodeURIComponent(clean)}`);
              runVerify(inputCode);
            }}
            style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
          >
            <input
              type="text"
              className="input mono"
              style={{ flex: 1, minWidth: 220 }}
              placeholder="Contoh: KM-2026-9F31A atau tempel URL verifikasi..."
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value)}
              aria-label="Token atau kode tanda tangan QR"
            />
            <button type="submit" className="btn btn-pri" disabled={loading}>
              <Icon name="search" size={16} /> {loading ? 'Memeriksa...' : 'Verifikasi'}
            </button>
          </form>

          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            {!cameraActive ? (
              <button type="button" className="btn btn-sec btn-sm" onClick={startCamera}>
                <Icon name="scan" size={15} /> Pindai Kamera QR
              </button>
            ) : (
              <button type="button" className="btn btn-dan btn-sm" onClick={stopCamera}>
                <Icon name="close" size={15} /> Hentikan Kamera
              </button>
            )}

            <label className="btn btn-sec btn-sm" style={{ cursor: 'pointer', marginBottom: 0 }}>
              <Icon name="upload" size={15} /> Unggah Gambar QR
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleUploadQrImage}
                style={{ display: 'none' }}
              />
            </label>
          </div>

          {cameraError && (
            <div className="f-err" style={{ marginTop: 10 }}>
              <Icon name="warn" size={15} /> <span>{cameraError}</span>
            </div>
          )}

          {cameraActive && (
            <div style={{ marginTop: 12, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--line)' }}>
              <video ref={videoRef} playsInline muted style={{ width: '100%', maxHeight: 280, objectFit: 'cover' }} />
              <canvas ref={canvasRef} style={{ display: 'none' }} />
            </div>
          )}
        </div>

        {result && (
          <div className="card card-p" role="region" aria-label="Hasil Verifikasi">
            {result.valid ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span className="badge b-ok">
                    <span className="dot" /> DOKUMEN / TANDA TANGAN SAH
                  </span>
                  <span className="mono" style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                    Token: {result.token}
                  </span>
                </div>

                <div className="kv-row">
                  <div className="kv-lbl">Nomor Surat</div>
                  <div className="kv-val mono">
                    <b>{result.nomor || '—'}</b>
                  </div>
                </div>
                <div className="kv-row">
                  <div className="kv-lbl">Perihal</div>
                  <div className="kv-val">{result.subject}</div>
                </div>
                <div className="kv-row">
                  <div className="kv-lbl">Organisasi Pengaju</div>
                  <div className="kv-val">
                    {result.orgName} ({result.orgCategory})
                  </div>
                </div>
                <div className="kv-row">
                  <div className="kv-lbl">Tanggal Pengajuan</div>
                  <div className="kv-val">{formatDateTime(result.letterDate, 'id')}</div>
                </div>
                {result.completedAt && (
                  <div className="kv-row">
                    <div className="kv-lbl">Selesai Disetujui</div>
                    <div className="kv-val">{formatDateTime(result.completedAt, 'id')}</div>
                  </div>
                )}

                {result.kind === 'signer' && result.signer && (
                  <div style={{ marginTop: 14, padding: 14, borderRadius: 10, background: 'var(--ok-soft)', border: '1px solid var(--ok-line)' }}>
                    <b style={{ display: 'block', marginBottom: 6 }}>Detail Penandatangan Pejabat / Pengurus</b>
                    <div style={{ fontSize: 13 }}>
                      <div>
                        <b>{result.signer.name}</b> — {result.signer.title}
                      </div>
                      <div className="mono" style={{ fontSize: 12 }}>
                        NIP/NIM: {result.signer.nip} · Tahap #{result.signer.order}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                        Disahkan pada {formatDateTime(result.signer.approvedAt, 'id')} · {result.signer.approvedAfter}
                      </div>
                    </div>
                  </div>
                )}

                {result.approvers && result.approvers.length > 0 && (
                  <div style={{ marginTop: 16 }}>
                    <h2 style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>
                      Rantai Persetujuan Resmi ({result.approvers.length} Tahap)
                    </h2>
                    <div className="tl">
                      {result.approvers.map((ap, idx) => (
                        <div className="tl-it ok" key={idx}>
                          <div className="tt">
                            <span>{ap.name}</span>
                            <span className="badge b-ok" style={{ fontSize: 11, padding: '2px 8px' }}>
                              Tahap {ap.order}
                            </span>
                          </div>
                          <div className="tm">
                            {ap.title} · {formatDateTime(ap.approvedAt, 'id')}
                          </div>
                          <div className="tx">
                            Kode QR: <span className="mono">{ap.sigCode}</span> · {ap.approvedAfter}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                  <span className="badge b-err">
                    <span className="dot" /> TIDAK VALID / TIDAK DITEMUKAN
                  </span>
                </div>
                <p style={{ color: 'var(--ink2)', fontSize: 13.5 }}>
                  {result.detail || 'Token verifikasi tidak terdaftar atau dokumen telah dibatalkan/ditolak.'}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
