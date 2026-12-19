import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Download,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../../lib/usePWAInstall';
import { useBackLayer } from '../../lib/backNavigation';

const APK_RELEASE_DOWNLOAD_URL =
  'https://github.com/anassamudra78-sudo/PORTAL-AL-HIKAM/releases/download/latest/app-debug.apk';

const TITLE_WORDS = ['Selamat', 'Datang', 'di', 'Portal', 'Al-Hikam'] as const;
const TITLE_WORD_DELAY_CLASSES = [
  '[animation-delay:0ms]',
  '[animation-delay:260ms]',
  '[animation-delay:520ms]',
  '[animation-delay:780ms]',
  '[animation-delay:1040ms]',
] as const;

const MOTTO_TEXT = 'Membangun Generasi yang Religius, Berilmu, dan Berakhlak Mulia';
const MOTTO_WORDS_WITH_OFFSETS = (() => {
  const words = MOTTO_TEXT.split(' ');
  let charCursor = 0;
  return words.map((word) => {
    const startOffset = charCursor;
    charCursor += word.length;
    return { word, startOffset };
  });
})();

const SERVICE_TEXT =
  'Layanan Digitalisasi Terpadu, Menghubungkan Seluruh Keluarga Ponpes Al-Hikam Kemayoran';
const SERVICE_WORDS = SERVICE_TEXT.split(' ');

export const WelcomeScreen: React.FC<{ onEnterPortal: () => void }> = ({ onEnterPortal }) => {
  const [stageLogo, setStageLogo] = useState(true);
  const [stageSalamArab, setStageSalamArab] = useState(false);
  const [stageSalamLatin, setStageSalamLatin] = useState(false);
  const [stageTitle, setStageTitle] = useState(false);
  const [stageInstansi, setStageInstansi] = useState(false);
  const [stageMotto, setStageMotto] = useState(false);
  const [stageMottoSettled, setStageMottoSettled] = useState(false);
  const [stageService, setStageService] = useState(false);
  const [stageServiceSettled, setStageServiceSettled] = useState(false);
  const [stageActions, setStageActions] = useState(false);
  const [showInstallGuideModal, setShowInstallGuideModal] = useState(false);
  const [installFeedback, setInstallFeedback] = useState<
    'accepted' | 'dismissed' | 'unavailable' | 'already_installed' | null
  >(null);
  const { deferredPrompt, isInstalled, isIOS, installWithStatus } = usePWAInstall();

  const handleInstallClick = async () => {
    if (isInstalled) {
      setInstallFeedback('already_installed');
      return;
    }
    if (!deferredPrompt) {
      setInstallFeedback('unavailable');
      return;
    }
    const status = await installWithStatus();
    if (status === 'accepted') {
      setInstallFeedback('accepted');
      return;
    }
    if (status === 'dismissed') {
      setInstallFeedback('dismissed');
      return;
    }
    setInstallFeedback('unavailable');
  };

  useEffect(() => {
    setStageLogo(true);
    const tSalamArab = window.setTimeout(() => setStageSalamArab(true), 120);
    const tSalamLatin = window.setTimeout(() => setStageSalamLatin(true), 280);
    const tTitle = window.setTimeout(() => setStageTitle(true), 160);
    const tInstansi = window.setTimeout(() => setStageInstansi(true), 360);
    const tMotto = window.setTimeout(() => setStageMotto(true), 500);
    const tService = window.setTimeout(() => setStageService(true), 680);
    const tActions = window.setTimeout(() => setStageActions(true), 850);
    const tSettled = window.setTimeout(() => {
      setStageMottoSettled(true);
      setStageServiceSettled(true);
    }, 1500);

    return () => {
      window.clearTimeout(tSalamArab);
      window.clearTimeout(tSalamLatin);
      window.clearTimeout(tTitle);
      window.clearTimeout(tInstansi);
      window.clearTimeout(tMotto);
      window.clearTimeout(tService);
      window.clearTimeout(tActions);
      window.clearTimeout(tSettled);
    };
  }, []);

  useBackLayer(showInstallGuideModal, () => setShowInstallGuideModal(false), 'install-guide');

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
    <div className="font-welcome-jakarta relative min-h-[100dvh] w-full bg-gradient-to-br from-[#051F17] via-[#0B3D2E] to-[#13523F] text-white flex flex-col items-center px-4 py-4 sm:px-6 md:px-8 lg:px-10 md:py-8 overflow-x-hidden overflow-y-auto">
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

      <main className="relative z-10 w-full max-w-5xl md:max-w-6xl mx-auto my-auto grid grid-cols-1 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] gap-4 md:gap-6 lg:gap-10 xl:gap-12 items-center">
        {/* Kolom Kiri: Logo Al-Hikam & Salam Pesantren */}
        <section className="flex flex-col items-center text-center min-w-0 w-full max-w-full md:px-4 lg:px-6">
          {/* Tahap 1 (Delay 0ms): Logo Muncul Mekar Agung dengan Pancaran Cahaya Emas */}
          <div className={stageLogo ? 'animate-logo-majestic' : 'opacity-0'}>
            <div className="relative w-[72px] h-[72px] sm:w-24 sm:h-24 md:w-28 md:h-28 lg:w-32 lg:h-32 mx-auto flex items-center justify-center">
              <div
                className="absolute -inset-6 rounded-full bg-amber-400/20 blur-2xl pointer-events-none animate-pulse"
                aria-hidden="true"
              />
              <img
                src="/logo-alhikam.png"
                alt="Logo Pondok Pesantren Al-Hikam Kemayoran"
                referrerPolicy="no-referrer"
                className="relative z-10 w-full h-full object-contain"
              />
            </div>
          </div>

          {/* Tahap 2A (Delay 1500ms): Salam Arab Mengalir Kanan ke Kiri */}
          <div className="mt-3 sm:mt-4 w-full max-w-full min-w-0">
            <div className={`w-full max-w-full min-w-0 ${stageSalamArab ? 'animate-rtl-calligraphy' : 'opacity-0'}`}>
              <p
                dir="rtl"
                lang="ar"
                className="font-arabic-pesantren text-gold-shimmer text-2xl sm:text-3xl md:text-3xl lg:text-4xl font-bold py-2 px-1 md:py-3 md:px-5 lg:px-6 max-w-full min-w-0 md:leading-[1.9]"
              >
                اَلسَّلَامُ عَلَيْكُمْ وَرَحْمَةُ اللهِ وَبَرَكَاتُهُ
              </p>
            </div>

            {/* Tahap 2B (Delay 3400ms): Salam Latin Mengalir Kiri ke Kanan */}
            <div className={`mt-0.5 w-full max-w-full min-w-0 ${stageSalamLatin ? 'animate-ltr-greeting' : 'opacity-0'}`}>
              <p className="text-emerald-100/95 text-xs sm:text-sm md:text-base font-medium tracking-wide max-w-full min-w-0 md:px-3 lg:px-4 break-words">
                Assalamu&apos;alaikum Warahmatullahi Wabarakatuh
              </p>
            </div>
          </div>
        </section>

        {/* Kolom Kanan: Kartu Sambutan Lengkap & Tombol Unduhan */}
        <section className="animate-welcome-card w-full min-w-0 md:max-w-2xl md:mx-auto md:max-h-[calc(100dvh-4rem)] md:overflow-y-auto border border-amber-400/20 bg-emerald-950/40 backdrop-blur-md rounded-2xl p-4 sm:p-6 md:p-7 lg:p-8 shadow-[0_24px_60px_rgba(0,0,0,0.32)] text-center md:text-left">
          <div className="mb-1.5 inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.2em] text-[#E8C55A]">
            PORTAL AL-HIKAM
          </div>
          {/* Tahap 3: Judul Utama Kata per Kata */}
          <h1
            aria-label="Selamat Datang di Portal Al-Hikam"
            className="font-display text-[clamp(17px,4.8vw,22px)] sm:text-2xl md:text-[26px] lg:text-[30px] xl:text-3xl font-extrabold tracking-tight whitespace-nowrap md:whitespace-normal leading-snug pr-1 md:pr-0 max-w-full inline-flex flex-nowrap md:flex-wrap items-baseline justify-center md:justify-start gap-x-[0.26em] gap-y-0.5"
          >
            {TITLE_WORDS.map((word, index) => (
              <span
                key={word}
                aria-hidden="true"
                className={`inline-block ${
                  stageTitle
                    ? `animate-word-pop ${TITLE_WORD_DELAY_CLASSES[index]}`
                    : 'opacity-0'
                }`}
              >
                <span className="inline-block text-white-shimmer pr-[0.04em]">{word}</span>
              </span>
            ))}
          </h1>

          {/* Tahap 4 (Delay 6600ms): Subjudul Instansi & Garis Tirai Emas */}
          <div>
            <p
              className={`text-sm sm:text-base md:text-lg font-semibold text-amber-300 mt-1 transition-opacity duration-1000 ease-out ${
                stageInstansi ? 'opacity-100' : 'opacity-0'
              }`}
            >
              Pondok Pesantren Al-Hikam Kemayoran
            </p>
            <div
              className={`mt-3 h-px w-full origin-center bg-gradient-to-r from-transparent via-[#D4AF37]/85 to-transparent md:from-amber-400/75 md:via-[#D4AF37]/70 md:to-transparent transition-transform duration-[1500ms] ease-out ${
                stageInstansi ? 'scale-x-100' : 'scale-x-0'
              }`}
              aria-hidden="true"
            />
          </div>

          {/* Tahap 5 (Delay 7600ms): Motto Pesantren Huruf demi Huruf */}
          <div className="mt-3">
            <p
              aria-label={MOTTO_TEXT}
              className={`text-[15px] sm:text-base md:text-lg text-white font-medium leading-snug ${
                stageMottoSettled ? 'animate-motto-breath' : ''
              }`}
            >
              {MOTTO_WORDS_WITH_OFFSETS.map(({ word, startOffset }, wordIdx) => (
                <React.Fragment key={`${word}-${wordIdx}`}>
                  {wordIdx > 0 && ' '}
                  <span aria-hidden="true" className="inline-block whitespace-nowrap">
                    {Array.from(word).map((char, charIdx) => (
                      <span
                        key={charIdx}
                        className={`inline-block ${
                          stageMotto ? 'animate-letter-wave' : 'opacity-0'
                        }`}
                        style={
                          stageMotto
                            ? { animationDelay: `${(startOffset + charIdx) * 32}ms` }
                            : undefined
                        }
                      >
                        {char}
                      </span>
                    ))}
                  </span>
                </React.Fragment>
              ))}
            </p>

            {/* Tahap 6 (Delay 9900ms): Penjelasan Layanan Per Kata */}
            <p
              aria-label={SERVICE_TEXT}
              className={`text-sm sm:text-[15px] md:text-base text-emerald-50/95 mt-2 leading-snug ${
                stageServiceSettled ? 'animate-service-breath' : ''
              }`}
            >
              {SERVICE_WORDS.map((word, wordIdx) => (
                <React.Fragment key={`${word}-${wordIdx}`}>
                  {wordIdx > 0 && ' '}
                  <span
                    aria-hidden="true"
                    className={`inline-block ${
                      stageService ? 'animate-word-gentle' : 'opacity-0'
                    }`}
                    style={
                      stageService
                        ? { animationDelay: `${wordIdx * 85}ms` }
                        : undefined
                    }
                  >
                    {word}
                  </span>
                </React.Fragment>
              ))}
            </p>
          </div>

          {/* Tahap 7 (Delay 11800ms): Blok Tombol Aksi dengan Jeda Lega */}
          <div
            className={`mt-6 sm:mt-7 pt-4 border-t border-amber-400/15 text-center transition-all duration-[900ms] ease-out ${
              stageActions
                ? 'opacity-100 translate-y-0 scale-100'
                : 'opacity-0 translate-y-3 scale-95'
            }`}
          >
            <button
              type="button"
              onClick={handleInstallClick}
              className="py-2 px-4 text-xs sm:text-sm font-semibold rounded-xl w-full max-w-[280px] mx-auto bg-gradient-to-r from-[#D4AF37] via-[#E5C158] to-[#D4AF37] text-[#051F17] shadow-[0_8px_22px_rgba(212,175,55,0.26)] hover:brightness-105 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 transition-all flex items-center justify-center gap-2 text-center cursor-pointer"
            >
              <Smartphone className="w-4 h-4 shrink-0" />
              <span>Pasang Aplikasi Portal Al-Hikam</span>
            </button>

            {installFeedback === 'accepted' && (
              <p className="mt-2 inline-flex items-center justify-center gap-1.5 text-[11px] sm:text-xs font-medium text-amber-200">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>Aplikasi sedang dipasang ke layar utama HP Anda.</span>
              </p>
            )}
            {installFeedback === 'already_installed' && (
              <p className="mt-2 text-[11px] sm:text-xs font-medium text-emerald-200">
                Aplikasi Portal Al-Hikam sudah terpasang di perangkat ini. Silakan Masuk ke Portal.
              </p>
            )}
            {installFeedback === 'dismissed' && (
              <p className="mt-2 text-[11px] sm:text-xs font-medium text-emerald-100/85">
                Pemasangan dibatalkan. Anda dapat memasang nanti atau langsung Masuk ke Portal.
              </p>
            )}
            {installFeedback === 'unavailable' && (
              <p className="mt-2 text-[11px] sm:text-xs font-medium text-amber-200/95">
                Dialog pasang otomatis belum tersedia di browser ini. Silakan Masuk ke Portal atau klik Lihat Panduan Instalasi.
              </p>
            )}

            <button
              type="button"
              onClick={() => setShowInstallGuideModal(true)}
              className="py-1.5 px-4 text-xs font-semibold rounded-xl w-full max-w-[280px] mx-auto mt-2 border border-amber-400/30 bg-emerald-950/50 hover:bg-emerald-900/60 text-amber-200 hover:text-amber-100 flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60 transition-colors cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0 text-[#D4AF37]" />
              <span>Lihat Panduan Instalasi</span>
            </button>

            <div className="text-center">
              <button
                type="button"
                onClick={onEnterPortal}
                className="inline-flex max-w-full items-center justify-center gap-1 text-xs sm:text-sm font-medium text-emerald-100 mt-3.5 leading-snug hover:text-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60 rounded-lg px-2 py-1 transition-colors cursor-pointer text-center"
              >
                <span>Sudah terpasang atau login lewat browser? Masuk ke Portal</span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0 text-[#D4AF37]" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Modal Popup Panduan Pemasangan Aplikasi (PWA) & Cadangan APK */}
      {showInstallGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 animate-backdrop-fade"
          role="dialog"
          aria-modal="true"
          aria-labelledby="panduan-instalasi-title"
          onClick={() => setShowInstallGuideModal(false)}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-[#07261C] border border-[#D4AF37]/35 p-5 sm:p-6 shadow-2xl text-left space-y-4 animate-modal-responsive"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="panduan-instalasi-title"
                  className="font-display text-base sm:text-lg font-bold text-amber-300 leading-snug"
                >
                  Cara Memasang Portal Al-Hikam di Layar Utama HP
                </h2>
                <p className="text-xs text-emerald-100/85 mt-1 leading-relaxed">
                  Pasang langsung dari browser agar tampil seperti aplikasi asli, lebih ringan, dan aman tanpa peringatan Play Protect.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallGuideModal(false)}
                aria-label="Tutup panduan instalasi"
                className="p-1.5 rounded-lg text-emerald-100/75 hover:text-amber-300 hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={`flex flex-col gap-3 ${isIOS ? 'flex-col-reverse' : ''}`}>
              {/* Panduan Android Chrome */}
              <div className="rounded-xl bg-emerald-950/65 border border-amber-400/20 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-amber-300">
                  <Smartphone className="w-4 h-4 shrink-0 text-[#D4AF37]" />
                  <span>Untuk HP Android (Google Chrome)</span>
                </div>
                <ol className="space-y-2 text-xs sm:text-[13px] text-emerald-50/95 leading-relaxed">
                  <li className="flex items-start gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#D4AF37]/20 text-amber-300 font-bold text-[11px] shrink-0 mt-0.5">
                      1
                    </span>
                    <span>
                      Ketuk ikon{' '}
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/10 text-white font-semibold align-middle">
                        Titik Tiga <MoreVertical className="w-3.5 h-3.5 inline" />
                      </span>{' '}
                      di pojok kanan atas layar Chrome.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#D4AF37]/20 text-amber-300 font-bold text-[11px] shrink-0 mt-0.5">
                      2
                    </span>
                    <span>
                      Pilih menu{' '}
                      <span className="font-semibold text-white">
                        &ldquo;Tambahkan ke layar utama&rdquo;
                      </span>{' '}
                      atau{' '}
                      <span className="font-semibold text-white">
                        &ldquo;Instal aplikasi&rdquo;
                      </span>
                      .
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#D4AF37]/20 text-amber-300 font-bold text-[11px] shrink-0 mt-0.5">
                      3
                    </span>
                    <span>
                      Ketuk <span className="font-semibold text-white">&ldquo;Instal&rdquo;</span>, lalu buka ikon{' '}
                      <span className="font-semibold text-amber-200">Al-Hikam</span> dari layar utama HP Anda.
                    </span>
                  </li>
                </ol>
              </div>

              {/* Panduan iPhone / iPad Safari */}
              <div className="rounded-xl bg-emerald-950/65 border border-amber-400/20 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-amber-300">
                  <Share className="w-4 h-4 shrink-0 text-[#D4AF37]" />
                  <span>Untuk iPhone / iPad (Browser Safari)</span>
                </div>
                <ol className="space-y-2 text-xs sm:text-[13px] text-emerald-50/95 leading-relaxed">
                  <li className="flex items-start gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#D4AF37]/20 text-amber-300 font-bold text-[11px] shrink-0 mt-0.5">
                      1
                    </span>
                    <span>
                      Pastikan halaman ini dibuka menggunakan browser{' '}
                      <span className="font-semibold text-white">Safari</span>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#D4AF37]/20 text-amber-300 font-bold text-[11px] shrink-0 mt-0.5">
                      2
                    </span>
                    <span>
                      Ketuk tombol{' '}
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/10 text-white font-semibold align-middle">
                        <Share className="w-3 h-3 inline" /> Bagikan (Share)
                      </span>{' '}
                      di bagian bawah layar.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#D4AF37]/20 text-amber-300 font-bold text-[11px] shrink-0 mt-0.5">
                      3
                    </span>
                    <span>
                      Gulir ke bawah, pilih{' '}
                      <span className="inline-flex items-center gap-1 font-semibold text-white">
                        <PlusSquare className="w-3.5 h-3.5 inline text-amber-300" /> Tambahkan ke Layar Utama
                      </span>
                      , lalu ketuk <span className="font-semibold text-white">&ldquo;Tambah&rdquo;</span>.
                    </span>
                  </li>
                </ol>
              </div>
            </div>

            {/* Opsi Cadangan Perangkat Lama (.APK Manual) */}
            <div className="pt-3 border-t border-amber-400/15 space-y-2">
              <p className="text-[11px] sm:text-xs text-emerald-100/75 leading-relaxed">
                Opsi cadangan untuk perangkat Android lama yang belum mendukung pemasangan lewat browser:
              </p>
              <a
                href={APK_RELEASE_DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                download="app-debug.apk"
                className="w-full py-2 px-3 rounded-xl border border-amber-400/25 bg-emerald-950/50 hover:bg-emerald-900/60 text-amber-200 hover:text-amber-100 text-xs font-medium transition-colors flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 shrink-0 text-[#D4AF37]" />
                <span>Unduh File .APK Manual (Cadangan Perangkat Lama)</span>
              </a>
            </div>

            <button
              type="button"
              onClick={() => setShowInstallGuideModal(false)}
              className="w-full min-h-[42px] py-2 px-4 rounded-xl bg-[#D4AF37] hover:brightness-105 text-[#051F17] text-xs sm:text-sm font-bold transition cursor-pointer"
            >
              Mengerti &amp; Tutup
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
