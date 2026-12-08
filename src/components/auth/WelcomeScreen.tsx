import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Download, X } from 'lucide-react';

const APK_RELEASE_DOWNLOAD_URL =
  'https://github.com/anassamudra78-sudo/PORTAL-AL-HIKAM/releases/download/latest/app-debug.apk';

export function WelcomeScreen({ onEnterPortal }: { onEnterPortal: () => void }) {
  const [stageLogo, setStageLogo] = useState(false);
  const [stageSalam, setStageSalam] = useState(false);
  const [stageTitle, setStageTitle] = useState(false);
  const [stageInstansi, setStageInstansi] = useState(false);
  const [stageMotto, setStageMotto] = useState(false);
  const [stageActions, setStageActions] = useState(false);
  const [showInstallGuideModal, setShowInstallGuideModal] = useState(false);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      setStageLogo(true);
    });
    const tSalam = window.setTimeout(() => setStageSalam(true), 550);
    const tTitle = window.setTimeout(() => setStageTitle(true), 1100);
    const tInstansi = window.setTimeout(() => setStageInstansi(true), 1650);
    const tMotto = window.setTimeout(() => setStageMotto(true), 2200);
    const tActions = window.setTimeout(() => setStageActions(true), 2750);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(tSalam);
      window.clearTimeout(tTitle);
      window.clearTimeout(tInstansi);
      window.clearTimeout(tMotto);
      window.clearTimeout(tActions);
    };
  }, []);

  useEffect(() => {
    if (!showInstallGuideModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowInstallGuideModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showInstallGuideModal]);

  return (
    <div className="relative min-h-[100dvh] w-full bg-gradient-to-br from-[#051F17] via-[#0B3D2E] to-[#13523F] text-white flex items-center justify-center px-4 py-5 sm:px-6 md:px-10 md:py-8 overflow-x-hidden overflow-y-auto">
      {/* Ornamen Geometris Islami Transparan Tipis */}
      <div
        className="fixed inset-0 pointer-events-none opacity-[0.06]"
        aria-hidden="true"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg width='56' height='56' viewBox='0 0 56 56' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' stroke='%23E8C55A' stroke-width='1'%3E%3Cpath d='M28 2L34 22L54 28L34 34L28 54L22 34L2 28L22 22Z'/%3E%3Crect x='18' y='18' width='20' height='20' transform='rotate(45 28 28)'/%3E%3Ccircle cx='28' cy='28' r='4'/%3E%3C/g%3E%3C/svg%3E\")",
        }}
      />

      {/* Pendar Cahaya Radial Emas Halus Menyebar Luas */}
      <div
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_center,rgba(212,175,55,0.14)_0%,transparent_75%)]"
        aria-hidden="true"
      />

      <main className="relative z-10 w-full max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-5 md:gap-8 lg:gap-12 items-center">
        {/* Kolom Kiri: Logo Al-Hikam & Salam Pesantren */}
        <section className="flex flex-col items-center text-center">
          {/* Tahap 1 (Delay 0ms): Logo Muncul */}
          <div
            className={`transition-all duration-1000 ease-out ${
              stageLogo ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
            }`}
          >
            <div className="w-20 h-20 sm:w-24 sm:h-24 md:w-28 md:h-28 lg:w-32 lg:h-32 mx-auto flex items-center justify-center">
              <img
                src="/logo-alhikam.png"
                alt="Logo Pondok Pesantren Al-Hikam Kemayoran"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain drop-shadow-[0_0_20px_rgba(212,175,55,0.4)]"
              />
            </div>
          </div>

          {/* Tahap 2 (Delay 550ms): Salam Pesantren */}
          <div
            className={`mt-3.5 sm:mt-5 transition-all duration-1000 ease-out ${
              stageSalam ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
            }`}
          >
            <p
              dir="rtl"
              lang="ar"
              className="text-amber-300 font-semibold text-lg sm:text-xl md:text-2xl leading-relaxed"
            >
              اَلسَّلَامُ عَلَيْكُمْ وَرَحْمَةُ اللهِ وَبَرَكَاتُهُ
            </p>
            <p className="text-emerald-100/90 text-xs sm:text-sm md:text-base mt-1 font-medium tracking-wide">
              Assalamu&apos;alaikum Warahmatullahi Wabarakatuh
            </p>
          </div>
        </section>

        {/* Kolom Kanan: Kartu Sambutan Lengkap & Tombol Unduhan */}
        <section className="w-full border border-amber-400/20 bg-emerald-950/40 backdrop-blur-md rounded-2xl p-5 sm:p-6 md:p-8 shadow-[0_24px_60px_rgba(0,0,0,0.32)] text-center md:text-left">
          {/* Tahap 3 (Delay 1100ms): Judul Utama Sambutan */}
          <div
            className={`transition-all duration-1000 ease-out ${
              stageTitle ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
            }`}
          >
            <h1 className="font-display text-xl sm:text-2xl md:text-3xl font-bold text-white leading-snug">
              Selamat Datang di Portal Al-Hikam
            </h1>
          </div>

          {/* Tahap 4 (Delay 1650ms): Nama Instansi */}
          <div
            className={`transition-all duration-1000 ease-out ${
              stageInstansi ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
            }`}
          >
            <p className="text-sm sm:text-base md:text-lg font-semibold text-amber-300/95 mt-1">
              Pondok Pesantren Al-Hikam Kemayoran
            </p>
          </div>

          {/* Tahap 5 (Delay 2200ms): Dua Baris Motto & Keterangan Layanan */}
          <div
            className={`mt-3.5 pt-3.5 border-t border-amber-400/20 transition-all duration-1000 ease-out ${
              stageMotto ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
            }`}
          >
            <p className="text-xs sm:text-sm md:text-base text-emerald-50 font-medium leading-relaxed">
              Membangun Generasi yang Religius, Berilmu, dan Berakhlak Mulia
            </p>
            <p className="text-[11px] sm:text-xs md:text-sm text-emerald-200/80 mt-2 leading-relaxed">
              Layanan Digitalisasi Terpadu, Menghubungkan Seluruh Keluarga Ponpes Al-Hikam Kemayoran
            </p>
          </div>

          {/* Tahap 6 (Delay 2750ms): Blok Tombol Aksi */}
          <div
            className={`mt-5 pt-4 border-t border-amber-400/15 space-y-2.5 transition-all duration-1000 ease-out ${
              stageActions ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
            }`}
          >
            <a
              href={APK_RELEASE_DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              download="app-debug.apk"
              className="w-full min-h-[44px] py-2.5 px-5 rounded-xl bg-gradient-to-r from-[#D4AF37] via-[#E5C158] to-[#D4AF37] text-[#051F17] font-bold text-xs sm:text-sm shadow-[0_10px_28px_rgba(212,175,55,0.28)] hover:brightness-105 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 transition-all flex items-center justify-center gap-2 text-center"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Unduh Aplikasi Android (.APK)</span>
            </a>

            <div className="flex justify-center md:justify-start">
              <button
                type="button"
                onClick={() => setShowInstallGuideModal(true)}
                className="min-h-[40px] py-2 px-4 rounded-xl border border-amber-400/30 bg-emerald-950/50 hover:bg-emerald-900/60 text-amber-200 hover:text-amber-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60 transition-colors cursor-pointer w-full sm:w-auto"
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0 text-[#D4AF37]" />
                <span>Lihat Panduan Instalasi</span>
              </button>
            </div>

            <div className="pt-1 text-center md:text-left">
              <button
                type="button"
                onClick={onEnterPortal}
                className="inline-flex items-center justify-center md:justify-start gap-1.5 min-h-[38px] text-xs sm:text-sm font-medium text-emerald-100/90 hover:text-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60 rounded-lg px-1 transition-colors cursor-pointer"
              >
                <span>Sudah terpasang atau login lewat browser? Masuk ke Portal</span>
                <ArrowRight className="w-4 h-4 shrink-0 text-[#D4AF37]" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Modal Popup Panduan Instalasi APK */}
      {showInstallGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="panduan-instalasi-title"
          onClick={() => setShowInstallGuideModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#07261C] border border-[#D4AF37]/35 p-6 shadow-2xl text-left space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2
                id="panduan-instalasi-title"
                className="font-display text-base font-bold text-amber-300"
              >
                Panduan Instalasi Aplikasi Android
              </h2>
              <button
                type="button"
                onClick={() => setShowInstallGuideModal(false)}
                aria-label="Tutup panduan instalasi"
                className="p-1.5 rounded-lg text-emerald-100/75 hover:text-amber-300 hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="space-y-2.5 text-xs sm:text-sm text-emerald-50/90 leading-relaxed">
              <li className="p-3 rounded-xl bg-emerald-950/60 border border-amber-400/15">
                <span className="font-semibold text-amber-300">1. Unduh APK:</span> Ketuk tombol{' '}
                <span className="font-medium text-white">Unduh Aplikasi Android (.APK)</span> dan tunggu proses unduhan selesai.
              </li>
              <li className="p-3 rounded-xl bg-emerald-950/60 border border-amber-400/15">
                <span className="font-semibold text-amber-300">2. Buka File Instalasi:</span> Buka file{' '}
                <span className="font-mono text-amber-200">app-debug.apk</span> di folder{' '}
                <span className="font-medium text-white">Download</span> perangkat Anda.
              </li>
              <li className="p-3 rounded-xl bg-emerald-950/60 border border-amber-400/15">
                <span className="font-semibold text-amber-300">3. Izinkan Google Play Protect:</span> Jika muncul pemberitahuan Play Protect, pilih{' '}
                <span className="font-medium text-white">Detail selengkapnya</span> lalu pilih{' '}
                <span className="font-medium text-white">Tetap instal</span>.
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowInstallGuideModal(false)}
              className="w-full min-h-[42px] py-2 px-4 rounded-xl bg-[#D4AF37] hover:brightness-105 text-[#051F17] text-xs sm:text-sm font-bold transition cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
