import React, { useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { api } from '../services/api';
import { Icon } from './Icon';
import { PaperSheet } from './PaperSheet';

export const DocViewerModal: React.FC = () => {
  const { docViewerLetter, openDocViewer, toast } = useApp();
  const [zoom, setZoom] = useState<number>(1);

  if (!docViewerLetter) return null;

  const hasAttachments = (docViewerLetter.files || []).length > 0;

  const scrollToSheet = (id: string) => {
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="doc-viewer" role="dialog" aria-modal="true" aria-label="Pratinjau Dokumen Penuh">
      <div className="doc-toolbar">
        <button type="button" className="btn btn-sec btn-sm" onClick={() => openDocViewer(null)}>
          <Icon name="back" size={15} /> Tutup
        </button>
        <div style={{ fontWeight: 700, fontSize: 13.5, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {docViewerLetter.subject} · <span className="mono">{docViewerLetter.nomor || 'Draft'}</span>
        </div>

        <div className="zoom-seg" role="group" aria-label="Zoom dokumen">
          {[0.7, 0.85, 1, 1.2].map((z) => (
            <button
              type="button"
              key={z}
              className={zoom === z ? 'on' : ''}
              onClick={() => setZoom(z)}
            >
              {Math.round(z * 100)}%
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn btn-sec btn-sm"
          onClick={() => window.print()}
        >
          <Icon name="print" size={15} /> Cetak
        </button>
        <button
          type="button"
          className="btn btn-pri btn-sm"
          onClick={() => {
            api
              .downloadLetterPdf(
                docViewerLetter.slug,
                `KOMETA-${(docViewerLetter.nomor || docViewerLetter.slug).replaceAll('/', '_')}.pdf`
              )
              .catch((e) => toast('Gagal mengunduh PDF', 'err', e.message));
          }}
        >
          <Icon name="download" size={15} /> Unduh PDF
        </button>
      </div>

      <div className="doc-body">
        <div style={{ zoom }}>
          <PaperSheet letter={docViewerLetter} />
        </div>
      </div>

      <div className="sheet-thumbs" role="navigation" aria-label="Loncat ke halaman">
        <button type="button" className="on" onClick={() => scrollToSheet('sheet-1')}>
          Hal 1 · Surat
        </button>
        <button type="button" onClick={() => scrollToSheet('sheet-2')}>
          Hal 2 · Pengesahan
        </button>
        {hasAttachments && (
          <button type="button" onClick={() => scrollToSheet('sheet-3')}>
            Hal 3 · Lampiran
          </button>
        )}
      </div>
    </div>
  );
};
