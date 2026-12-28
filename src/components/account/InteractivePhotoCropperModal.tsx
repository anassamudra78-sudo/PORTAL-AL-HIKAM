import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Move, ZoomIn, ZoomOut } from 'lucide-react';
import { cropImageToSquareJpeg } from '../../lib/storage';
import { Modal } from '../ui/Primitives';

interface InteractivePhotoCropperModalProps {
  file: File | null;
  saving?: boolean;
  onCancel: () => void;
  onConfirm: (cropped: { blob: Blob; dataUrl: string }) => Promise<void> | void;
}

const STAGE_SIZE = 264;
const CIRCLE_DIAMETER = 224;
const OUTPUT_SIZE = 200;
const OUTPUT_QUALITY = 0.72;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function InteractivePhotoCropperModal({
  file,
  saving = false,
  onCancel,
  onConfirm,
}: InteractivePhotoCropperModalProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [processing, setProcessing] = useState(false);

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    if (!file) {
      setImageUrl(null);
      setNaturalSize(null);
      setLoadError(null);
      return;
    }

    const url = URL.createObjectURL(file);
    setImageUrl(url);
    setNaturalSize(null);
    setLoadError(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setIsDragging(false);
    dragStateRef.current = null;

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const baseScale = useMemo(() => {
    if (!naturalSize || naturalSize.w <= 0 || naturalSize.h <= 0) return 1;
    return Math.max(CIRCLE_DIAMETER / naturalSize.w, CIRCLE_DIAMETER / naturalSize.h);
  }, [naturalSize]);

  const effectiveScale = baseScale * zoom;
  const dispW = naturalSize ? naturalSize.w * effectiveScale : CIRCLE_DIAMETER;
  const dispH = naturalSize ? naturalSize.h * effectiveScale : CIRCLE_DIAMETER;

  const clampOffset = useCallback(
    (rawX: number, rawY: number, nextZoom: number) => {
      if (!naturalSize) return { x: 0, y: 0 };
      const scale = baseScale * nextZoom;
      const w = naturalSize.w * scale;
      const h = naturalSize.h * scale;
      const maxX = Math.max(0, (w - CIRCLE_DIAMETER) / 2);
      const maxY = Math.max(0, (h - CIRCLE_DIAMETER) / 2);
      return {
        x: clamp(rawX, -maxX, maxX),
        y: clamp(rawY, -maxY, maxY),
      };
    },
    [naturalSize, baseScale]
  );

  const handleZoomChange = (nextZoomRaw: number) => {
    const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
    setZoom(nextZoom);
    setOffset((prev) => clampOffset(prev.x, prev.y, nextZoom));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!naturalSize || saving || processing) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    setOffset(clampOffset(drag.originX + dx, drag.originY + dy, zoom));
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setIsDragging(false);
  };

  const handleSaveCrop = async () => {
    if (!imageUrl || !naturalSize || saving || processing) return;
    setProcessing(true);
    setLoadError(null);
    try {
      const clamped = clampOffset(offset.x, offset.y, zoom);
      const scale = baseScale * zoom;
      const w = naturalSize.w * scale;
      const h = naturalSize.h * scale;

      const cropLeftDisp = (w - CIRCLE_DIAMETER) / 2 - clamped.x;
      const cropTopDisp = (h - CIRCLE_DIAMETER) / 2 - clamped.y;

      const sx = cropLeftDisp / scale;
      const sy = cropTopDisp / scale;
      const sSize = CIRCLE_DIAMETER / scale;

      const cropped = await cropImageToSquareJpeg(
        imageUrl,
        { sx, sy, sSize },
        OUTPUT_SIZE,
        OUTPUT_QUALITY
      );
      await onConfirm(cropped);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Gagal memproses potongan foto profil.'
      );
    } finally {
      setProcessing(false);
    }
  };

  const isBusy = saving || processing;

  return (
    <Modal
      open={Boolean(file)}
      onClose={() => {
        if (!isBusy) onCancel();
      }}
      title="Sesuaikan Foto Profil"
      subtitle="Geser foto dan atur zoom agar wajah berada tepat di tengah bingkai lingkaran."
      maxWidth="max-w-md"
    >
      <div className="space-y-4">
        {loadError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs font-medium text-[#991B1B] dark:text-rose-200"
          >
            {loadError}
          </div>
        )}

        {/* Area Pratinjau Bingkai Lingkaran 1:1 */}
        <div className="flex flex-col items-center">
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            style={{ width: STAGE_SIZE, height: STAGE_SIZE }}
            className={`relative rounded-2xl overflow-hidden bg-[#061A14] border border-[#1E3B31] select-none touch-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
            aria-label="Area geser foto profil"
          >
            {imageUrl && (
              <img
                src={imageUrl}
                alt="Pratinjau foto profil"
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                    setOffset({ x: 0, y: 0 });
                    setZoom(1);
                  } else {
                    setLoadError('Dimensi gambar tidak dapat dibaca.');
                  }
                }}
                onError={() => setLoadError('File gambar tidak valid atau rusak.')}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: dispW,
                  height: dispH,
                  maxWidth: 'none',
                  maxHeight: 'none',
                  transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
                  opacity: naturalSize ? 1 : 0,
                }}
                className="pointer-events-none select-none"
              />
            )}

            {/* Lapisan gelap semi-transparan di luar lingkaran 1:1 */}
            <div
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
              aria-hidden="true"
            >
              <div
                style={{
                  width: CIRCLE_DIAMETER,
                  height: CIRCLE_DIAMETER,
                  boxShadow: '0 0 0 9999px rgba(6, 26, 20, 0.72)',
                }}
                className="rounded-full border-2 border-[#D4AF37] shadow-inner"
              />
            </div>

            {!naturalSize && !loadError && (
              <div className="absolute inset-0 flex items-center justify-center text-xs font-medium text-[#D6ECE2]">
                Memuat gambar...
              </div>
            )}
          </div>

          <div className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#597067] dark:text-slate-300">
            <Move className="w-3.5 h-3.5 text-[#9A721A] dark:text-[#E8C55A]" />
            <span>Seret atau geser foto untuk mengatur posisi</span>
          </div>
        </div>

        {/* Kontrol Zoom Slider 1x - 3x */}
        <div className="p-3.5 rounded-2xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31] space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
            <span>Perbesaran (Zoom)</span>
            <span className="font-mono text-[#9A721A] dark:text-[#E8C55A] tabular-nums">
              {zoom.toFixed(2)}×
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isBusy || zoom <= MIN_ZOOM}
              onClick={() => handleZoomChange(zoom - 0.2)}
              aria-label="Perkecil zoom"
              className="p-1.5 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#EAF4EE] dark:hover:bg-[#132B23] disabled:opacity-40 cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              value={zoom}
              disabled={!naturalSize || isBusy}
              onChange={(e) => handleZoomChange(Number(e.target.value))}
              aria-label="Slider zoom foto profil"
              className="flex-1 accent-[#0B3D2E] dark:accent-[#D4AF37] cursor-pointer"
            />
            <button
              type="button"
              disabled={isBusy || zoom >= MAX_ZOOM}
              onClick={() => handleZoomChange(zoom + 0.2)}
              aria-label="Perbesar zoom"
              className="p-1.5 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#EAF4EE] dark:hover:bg-[#132B23] disabled:opacity-40 cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tombol Aksi Batal & Simpan Foto */}
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#4C635A] dark:text-slate-300 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!naturalSize || Boolean(loadError) || isBusy}
            onClick={() => void handleSaveCrop()}
            className="px-5 py-2.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
          >
            {isBusy ? 'Menyimpan...' : 'Simpan Foto'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
