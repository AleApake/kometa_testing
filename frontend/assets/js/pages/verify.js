import { api } from '../../../services/api.js';
import { getApiBase, getPathSegmentAfter, getQueryParam } from '../core/config.js';
import { brandCrestSvg, iconSvg } from '../core/icons.js';
import { decodeQrFromImageFile, extractTokenFromQrPayload } from '../core/qr.js';
import { escapeHtml, formatDateTime } from '../core/workflow.js';

function getUiTheme() {
  try {
    return localStorage.getItem('kometa_ui_theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

async function main() {
  document.documentElement.setAttribute('data-theme', getUiTheme());
  const root = document.getElementById('verify-root');
  if (!root) return;

  let isLoggedIn = false;
  try {
    const st = await api.bootstrapStatus();
    isLoggedIn = Boolean(st && st.authenticated);
  } catch {
    isLoggedIn = false;
  }

  const initialToken = getQueryParam('token') || getPathSegmentAfter('verifikasi') || '';

  const state = {
    inputCode: initialToken === 'index.html' ? '' : initialToken,
    result: null,
    loading: false,
    cameraActive: false,
    cameraError: '',
  };

  let stream = null;
  let rafId = null;

  function stopCamera() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    state.cameraActive = false;
  }

  async function runVerify(raw, updateUrl = true) {
    const clean = extractTokenFromQrPayload(raw);
    if (!clean) {
      state.result = {
        valid: false,
        token: '',
        detail: 'Masukkan atau pindai kode verifikasi QR terlebih dahulu.',
      };
      render();
      return;
    }
    state.inputCode = clean;
    state.loading = true;
    render();

    if (updateUrl && window.history?.replaceState) {
      window.history.replaceState(null, '', `/verifikasi/${encodeURIComponent(clean)}`);
    }

    try {
      const res = await fetch(`${getApiBase()}/verify/${encodeURIComponent(clean)}/`, {
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (data && typeof data === 'object') {
        state.result = res.ok ? data : { valid: false, token: clean, ...data };
      } else {
        state.result = {
          valid: false,
          token: clean,
          detail: 'Kode QR tidak valid atau tidak terdaftar.',
        };
      }
    } catch (err) {
      state.result = {
        valid: false,
        token: clean,
        detail: err instanceof Error ? err.message : 'Gagal menghubungi server verifikasi.',
      };
    } finally {
      state.loading = false;
      render();
    }
  }

  async function startCamera() {
    state.cameraError = '';
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        state.cameraError = 'Browser tidak mendukung akses kamera langsung. Gunakan unggah gambar QR atau input kode.';
        render();
        return;
      }
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      state.cameraActive = true;
      render();

      const video = document.getElementById('qr-video');
      const canvas = document.getElementById('qr-scan-canvas');
      if (video) {
        video.srcObject = stream;
        video.play().catch(() => {});
      }

      const tick = () => {
        if (!video || !canvas || !stream) return;
        if (video.readyState === video.HAVE_ENOUGH_DATA && typeof window.jsQR === 'function') {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = window.jsQR(imgData.data, imgData.width, imgData.height);
            if (code && code.data) {
              stopCamera();
              const tok = extractTokenFromQrPayload(code.data);
              runVerify(tok);
              return;
            }
          }
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } catch {
      state.cameraError = 'Izin kamera ditolak atau kamera tidak ditemukan. Unggah file gambar QR sebagai alternatif.';
      stopCamera();
      render();
    }
  }

  function renderResultHtml(result) {
    if (!result) return '';
    if (result.valid) {
      return `
        <div class="card card-p" role="region" aria-label="Hasil Verifikasi">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap">
            <span class="badge b-ok"><span class="dot"></span> DOKUMEN / TANDA TANGAN SAH</span>
            <span class="mono" style="font-size:12.5px;color:var(--muted)">Token: ${escapeHtml(result.token)}</span>
          </div>

          <div class="kv-row">
            <div class="kv-lbl">Nomor Surat</div>
            <div class="kv-val mono"><b>${escapeHtml(result.nomor || '—')}</b></div>
          </div>
          <div class="kv-row">
            <div class="kv-lbl">Perihal</div>
            <div class="kv-val">${escapeHtml(result.subject)}</div>
          </div>
          <div class="kv-row">
            <div class="kv-lbl">Organisasi Pengaju</div>
            <div class="kv-val">${escapeHtml(result.orgName)} (${escapeHtml(result.orgCategory)})</div>
          </div>
          <div class="kv-row">
            <div class="kv-lbl">Tanggal Pengajuan</div>
            <div class="kv-val">${escapeHtml(formatDateTime(result.letterDate, 'id'))}</div>
          </div>
          ${
            result.completedAt
              ? `<div class="kv-row">
                   <div class="kv-lbl">Selesai Disetujui</div>
                   <div class="kv-val">${escapeHtml(formatDateTime(result.completedAt, 'id'))}</div>
                 </div>`
              : ''
          }

          ${
            result.kind === 'signer' && result.signer
              ? `<div style="margin-top:14px;padding:14px;border-radius:10px;background:var(--ok-soft);border:1px solid var(--ok-line)">
                   <b style="display:block;margin-bottom:6px">Detail Penandatangan Pejabat / Pengurus</b>
                   <div style="font-size:13px">
                     <div><b>${escapeHtml(result.signer.name)}</b> — ${escapeHtml(result.signer.title)}</div>
                     <div class="mono" style="font-size:12px">NIP/NIM: ${escapeHtml(result.signer.nip || '—')} · Tahap #${escapeHtml(String(result.signer.order || ''))}</div>
                     <div style="font-size:12px;color:var(--muted);margin-top:4px">
                       Disahkan pada ${escapeHtml(formatDateTime(result.signer.approvedAt, 'id'))} · ${escapeHtml(result.signer.approvedAfter || '')}
                     </div>
                   </div>
                 </div>`
              : ''
          }

          ${
            result.approvers && result.approvers.length > 0
              ? `<div style="margin-top:16px">
                   <h2 style="font-size:14px;font-weight:800;margin-bottom:10px">
                     Rantai Persetujuan Resmi (${result.approvers.length} Tahap)
                   </h2>
                   <div class="tl">
                     ${result.approvers
                       .map(
                         (ap) => `
                         <div class="tl-it ok">
                           <div class="tt">
                             <span>${escapeHtml(ap.name)}</span>
                             <span class="badge b-ok" style="font-size:11px;padding:2px 8px">Tahap ${escapeHtml(String(ap.order))}</span>
                           </div>
                           <div class="tm">${escapeHtml(ap.title)} · ${escapeHtml(formatDateTime(ap.approvedAt, 'id'))}</div>
                           <div class="tx">Kode QR: <span class="mono">${escapeHtml(ap.sigCode)}</span> · ${escapeHtml(ap.approvedAfter || '')}</div>
                         </div>`
                       )
                       .join('')}
                   </div>
                 </div>`
              : ''
          }
        </div>`;
    }

    return `
      <div class="card card-p" role="region" aria-label="Hasil Verifikasi">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
          <span class="badge b-err"><span class="dot"></span> TIDAK VALID / TIDAK DITEMUKAN</span>
        </div>
        <p style="color:var(--ink2);font-size:13.5px">
          ${escapeHtml(result.detail || 'Token verifikasi tidak terdaftar atau dokumen telah dibatalkan/ditolak.')}
        </p>
      </div>`;
  }

  function render() {
    root.innerHTML = `
      <div class="verify-wrap">
        <div class="verify-card">
          <div class="card card-p" style="margin-bottom:16px">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px;flex-wrap:wrap">
              <div class="brand-mark" style="width:40px;height:40px">${brandCrestSvg(22)}</div>
              <div style="flex:1 1 220px;min-width:0">
                <h1 style="font-size:19px;font-weight:800">Verifikasi Keaslian Dokumen KOMETA</h1>
                <p style="font-size:13px;color:var(--muted)">
                  Periksa token QR dokumen akhir (<span class="mono">KM-...</span>) atau tanda tangan pejabat (<span class="mono">SG-...</span>)
                  secara real-time terhadap database resmi Universitas Budi Luhur.
                </p>
              </div>
              <a href="${isLoggedIn ? '/dashboard.html' : '/login.html'}" class="btn btn-sec btn-sm" style="text-decoration:none">
                ${iconSvg('back', 14)} ${isLoggedIn ? 'Dasbor' : 'Masuk'}
              </a>
            </div>

            <form id="verify-form" style="display:flex;gap:8px;flex-wrap:wrap">
              <input id="verify-input" type="text" class="input mono" style="flex:1;min-width:220px" placeholder="Contoh: KM-2026-9F31A atau tempel URL verifikasi..." value="${escapeHtml(state.inputCode)}" aria-label="Token atau kode tanda tangan QR" />
              <button type="submit" class="btn btn-pri" ${state.loading ? 'disabled' : ''}>
                ${iconSvg('search', 16)} ${state.loading ? 'Memeriksa...' : 'Verifikasi'}
              </button>
            </form>

            <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
              ${
                !state.cameraActive
                  ? `<button type="button" id="btn-cam-start" class="btn btn-sec btn-sm">${iconSvg('scan', 15)} Pindai Kamera QR</button>`
                  : `<button type="button" id="btn-cam-stop" class="btn btn-dan btn-sm">${iconSvg('close', 15)} Hentikan Kamera</button>`
              }
              <label class="btn btn-sec btn-sm" style="cursor:pointer;margin-bottom:0">
                ${iconSvg('upload', 15)} Unggah Gambar QR
                <input id="qr-file-input" type="file" accept="image/png,image/jpeg,image/webp" style="display:none" />
              </label>
            </div>

            ${
              state.cameraError
                ? `<div class="f-err" style="margin-top:10px">${iconSvg('warn', 15)} <span>${escapeHtml(state.cameraError)}</span></div>`
                : ''
            }

            ${
              state.cameraActive
                ? `<div style="margin-top:12px;border-radius:12px;overflow:hidden;border:1px solid var(--line)">
                     <video id="qr-video" playsinline muted style="width:100%;max-height:280px;object-fit:cover"></video>
                     <canvas id="qr-scan-canvas" style="display:none"></canvas>
                   </div>`
                : ''
            }
          </div>

          ${renderResultHtml(state.result)}
        </div>
      </div>
    `;

    const inputEl = document.getElementById('verify-input');
    inputEl?.addEventListener('input', (e) => {
      state.inputCode = e.target.value;
    });

    document.getElementById('verify-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      runVerify(state.inputCode);
    });

    document.getElementById('btn-cam-start')?.addEventListener('click', startCamera);
    document.getElementById('btn-cam-stop')?.addEventListener('click', () => {
      stopCamera();
      render();
    });

    document.getElementById('qr-file-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const decoded = await decodeQrFromImageFile(file);
        if (decoded) {
          runVerify(decoded);
        } else {
          state.result = {
            valid: false,
            token: '',
            detail: 'QR code tidak terbaca dari gambar yang diunggah. Pastikan gambar fokus dan jelas.',
          };
          render();
        }
      } catch {
        state.result = {
          valid: false,
          token: '',
          detail: 'Gagal memproses gambar QR.',
        };
        render();
      }
      e.target.value = '';
    });
  }

  window.addEventListener('beforeunload', stopCamera);
  render();

  if (state.inputCode) {
    await runVerify(state.inputCode, false);
  }
}

main();
