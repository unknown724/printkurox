'use client';

import React, { useState, useEffect } from 'react';
import {
  Printer,
  ArrowRight,
  Loader2,
  Lock,
  Check,
  Zap,
  KeyRound,
  X,
  AlertTriangle,
  Eye,
  EyeOff,
  WifiOff,
  MessageCircle,
  Phone,
  Building2,
  MapPin,
  ChevronRight,
  Tag,
  Sparkles,
} from 'lucide-react';
import { PricingResult, PageConfig, isValidPromoCode, CURRENT_VALID_PROMO_CODE } from '@/lib/pricing';
import { usePrinterStatus } from '@/lib/usePrinterStatus';
import { useRouter } from 'next/navigation';
import { BorderBeam } from '@/components/ui/BorderBeam';
import { TextOverlayConfig } from '@/components/studio/PhotoLayoutSelector';
import { getStationConfig } from '@/lib/stations';
import { parseJsonResponse } from '@/lib/safe-fetch';

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Razorpay: any;
  }
}

interface CostSummaryProps {
  pricing: PricingResult;
  fileKey: string;
  fileName: string;
  totalPages: number;
  pageRange: string;
  pageConfigs?: PageConfig[];
  layoutMode?: string;
  customCols?: number;
  customRows?: number;
  textOverlay?: TextOverlayConfig;
  orientation?: 'auto' | 'portrait' | 'landscape';
  autoRotate?: boolean;
  stationId?: string;
  customScale?: number;
  fitMode?: 'fit' | 'fill' | 'actual' | 'custom';
  drawBorder?: boolean;
  onOpenStationModal?: () => void;
  promoCode?: string;
  onPromoCodeChange?: (code: string) => void;
  compact?: boolean;
}

export function CostSummary({
  pricing,
  fileKey,
  fileName,
  totalPages,
  pageRange,
  pageConfigs,
  layoutMode,
  customCols,
  customRows,
  textOverlay,
  orientation = 'auto',
  autoRotate = true,
  stationId = 'main',
  customScale = 100,
  fitMode = 'fit',
  drawBorder = false,
  onOpenStationModal,
  promoCode,
  onPromoCodeChange,
  compact = false,
}: CostSummaryProps) {
  const router = useRouter();
  const station = getStationConfig(stationId);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        const cached = localStorage.getItem('kurox_admin_verified') || sessionStorage.getItem('kurox_admin_verified');
        if (cached === 'true') return true;
        if (document.cookie.includes('printkurox_admin_device_id') || document.cookie.includes('station_admin_pin')) return true;
      } catch {}
    }
    return false;
  });
  const [showStaffModal, setShowStaffModal] = useState(false);
  const [staffPin, setStaffPin] = useState('');
  const [showStaffPin, setShowStaffPin] = useState(false);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);

  // Counter order submission state (e.g. for Romen Xerox)
  const [counterOrder, setCounterOrder] = useState<{
    jobId: string;
    pickupCode: string;
    totalPrice: number;
    whatsappUrl: string;
  } | null>(null);

  // Live printer status & global pause / max-page gate for this station
  const {
    online: printerOnline,
    printingPaused,
    pauseMessage,
    maxAutoPrintPages,
  } = usePrinterStatus(30_000, station.id);
  const requestedPagesWithCopies = (pricing?.totalPages || 0) * Math.max(1, pricing?.copies || 1);
  const exceedsMaxAutoPages = maxAutoPrintPages > 0 && requestedPagesWithCopies > maxAutoPrintPages;
  const checkoutBlockedReason = printingPaused
    ? (pauseMessage || 'Printing is currently paused by the operator. Please try again later.')
    : exceedsMaxAutoPages
    ? `Selected print count (${requestedPagesWithCopies} pages) exceeds the max ${maxAutoPrintPages} pages per auto-print order. Please select a smaller page range (e.g. 1–20) and print in parts.`
    : null;

  // Student phone number for silent auto-prefill in Razorpay (from localStorage if saved)
  const [phoneNumber, setPhoneNumber] = useState('');
  const [lastCreatedJobId, setLastCreatedJobId] = useState<string | null>(null);
  const [openingHostedLink, setOpeningHostedLink] = useState(false);

  // Promo code state
  const [inputPromo, setInputPromo] = useState('');
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoSuccess, setPromoSuccess] = useState<string | null>(null);

  const isPromoActive = Boolean(pricing?.promoApplied || isValidPromoCode(promoCode));
  const activePromoCode = promoCode || (pricing?.promoApplied ? CURRENT_VALID_PROMO_CODE : '');

  const formatPrice = (val: number) => {
    if (typeof val !== 'number' || isNaN(val)) return '0';
    return val % 1 === 0 ? String(val) : val.toFixed(2).replace(/\.00$/, '');
  };

  const handleApplyPromo = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = inputPromo.trim().toUpperCase();
    if (!clean) {
      setPromoError('Please enter a promo code');
      return;
    }
    if (isValidPromoCode(clean)) {
      onPromoCodeChange?.(clean);
      setPromoSuccess(`🎉 Promo applied! Special discount activated.`);
      setPromoError(null);
      setInputPromo('');
    } else {
      setPromoError('Invalid promo code');
      setPromoSuccess(null);
    }
  };

  const handleRemovePromo = () => {
    onPromoCodeChange?.('');
    setInputPromo('');
    setPromoError(null);
    setPromoSuccess(null);
  };

  const handlePhoneChange = (val: string) => {
    const digitsOnly = val.replace(/\D/g, '').slice(0, 10);
    setPhoneNumber(digitsOnly);
    try {
      if (digitsOnly.length === 10) {
        localStorage.setItem('nerist_print_user_phone', digitsOnly);
      } else if (digitsOnly.length === 0) {
        localStorage.removeItem('nerist_print_user_phone');
      }
    } catch {}
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem('nerist_print_user_phone');
      if (saved && saved.length === 10) {
        setPhoneNumber(saved);
      }
    } catch {}
  }, []);

  // Preload Razorpay checkout gateway so payment modal opens instantly with zero lag
  useEffect(() => {
    if (typeof window !== 'undefined' && !window.Razorpay) {
      const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
      if (!existing) {
        const script = document.createElement('script');
        script.src = 'https://checkout.razorpay.com/v1/checkout.js';
        script.async = true;
        document.body.appendChild(script);
      }
    }
  }, []);

  useEffect(() => {
    // Check both master admin and station admin session
    fetch(`/api/station/auth?station_id=${encodeURIComponent(station.id)}`)
      .then((r) => r.json())
      .then((d) => {
        const active = Boolean(d.isStationAdmin || d.isMasterAdmin);
        setIsAdmin(active);
        try {
          if (active) {
            localStorage.setItem('kurox_admin_verified', 'true');
            sessionStorage.setItem('kurox_admin_verified', 'true');
          } else {
            localStorage.removeItem('kurox_admin_verified');
            sessionStorage.removeItem('kurox_admin_verified');
          }
        } catch {}
      })
      .catch(() => {});
  }, [station.id]);

  const getEffectiveOrientation = () => {
    if (orientation === 'landscape') return 'landscape';
    if (orientation === 'portrait') return 'portrait';
    return 'auto';
  };

  const handleAdminBypass = async () => {
    setIsProcessing(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/admin-bypass', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileKey,
          fileName,
          docPages: totalPages,
          pageRange,
          colorMode: pricing.colorMode,
          isDuplex: pricing.isDuplex,
          copies: pricing.copies,
          orientation: getEffectiveOrientation(),
          pageConfigs,
          layoutMode,
          customCols,
          customRows,
          textOverlay,
          station_id: station.id,
          customScale,
          fitMode,
          drawBorder,
          autoRotate,
          phone: phoneNumber.length === 10 ? phoneNumber : undefined,
          promoCode: promoCode || (pricing.promoApplied ? CURRENT_VALID_PROMO_CODE : undefined),
        }),
      });
      const parsed = await parseJsonResponse<{ error?: string; jobId?: string }>(res, 'Admin bypass failed.');
      if (!parsed.ok || !parsed.data?.jobId) {
        throw new Error(parsed.errorMessage || 'Admin bypass failed');
      }
      const data = parsed.data;
      router.push(`/status/${data.jobId}`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Bypass error');
      setIsProcessing(false);
    }
  };

  const handleStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffError(null);
    setStaffLoading(true);
    try {
      const res = await fetch('/api/admin-bypass', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileKey,
          fileName,
          docPages: totalPages,
          pageRange,
          colorMode: pricing.colorMode,
          isDuplex: pricing.isDuplex,
          copies: pricing.copies,
          orientation: getEffectiveOrientation(),
          pageConfigs,
          layoutMode,
          customCols,
          customRows,
          textOverlay,
          pin: staffPin,
          station_id: station.id,
          customScale,
          fitMode,
          drawBorder,
          autoRotate,
          phone: phoneNumber.length === 10 ? phoneNumber : undefined,
          promoCode: promoCode || (pricing.promoApplied ? CURRENT_VALID_PROMO_CODE : undefined),
        }),
      });
      const parsed = await parseJsonResponse<{ error?: string; jobId?: string }>(res, 'Incorrect staff passcode');
      if (!parsed.ok || !parsed.data?.jobId) {
        throw new Error(parsed.errorMessage || 'Incorrect staff passcode');
      }
      const data = parsed.data;
      try {
        localStorage.setItem('kurox_admin_verified', 'true');
        sessionStorage.setItem('kurox_admin_verified', 'true');
      } catch {}
      setShowStaffModal(false);
      router.push(`/status/${data.jobId}`);
    } catch (err: unknown) {
      setStaffError(err instanceof Error ? err.message : 'Invalid Passcode');
    } finally {
      setStaffLoading(false);
    }
  };

  const handleCounterOrder = async () => {
    setIsProcessing(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/counter-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileKey,
          fileName,
          docPages: totalPages,
          pageRange,
          colorMode: pricing.colorMode,
          isDuplex: pricing.isDuplex,
          copies: pricing.copies,
          orientation: getEffectiveOrientation(),
          pageConfigs,
          layoutMode,
          customCols,
          customRows,
          textOverlay,
          station_id: station.id,
          customScale,
          fitMode,
          drawBorder,
          autoRotate,
          phone: phoneNumber.length === 10 ? phoneNumber : undefined,
          promoCode: promoCode || (pricing.promoApplied ? CURRENT_VALID_PROMO_CODE : undefined),
        }),
      });

      const parsed = await parseJsonResponse<{ error?: string; jobId?: string; pickupCode?: string }>(res, 'Failed to submit counter order');
      if (!parsed.ok || !parsed.data?.jobId || !parsed.data?.pickupCode) {
        throw new Error(parsed.errorMessage || 'Failed to submit counter order');
      }
      const data = {
        jobId: parsed.data.jobId,
        pickupCode: parsed.data.pickupCode,
      };

      const cleanPhone = station.whatsappNumber.replace(/[^0-9]/g, '');
      const modeText = pricing.colorMode === 'bw' ? 'B&W' : 'Color';
      const sideText = pricing.isDuplex ? 'Double-sided' : 'Single-sided';
      const promoText = pricing.promoApplied ? ` (Promo ${pricing.promoCode || CURRENT_VALID_PROMO_CODE} applied)` : '';
      const waMessage = `Hi ${station.operatorName || 'Romen'} (${station.name})! 🖨️\nI submitted a print order at your counter.\n\n📄 File: ${fileName}\n🔖 Pickup Code: ${data.pickupCode}\n📊 Pages: ${pricing.totalPages} (${modeText}, ${sideText})\n📑 Copies: ${pricing.copies}\n💰 Total Amount: ₹${formatPrice(pricing.totalPrice)}${promoText}\n\nPlease approve & print my document. Thank you!`;
      const whatsappUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(waMessage)}`;

      setCounterOrder({
        jobId: data.jobId,
        pickupCode: data.pickupCode,
        totalPrice: pricing.totalPrice,
        whatsappUrl,
      });
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Error submitting counter order');
    } finally {
      setIsProcessing(false);
    }
  };

  const openHostedPaymentLink = async (existingId?: string | null) => {
    setOpeningHostedLink(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checkoutMode: 'payment_link',
          existingJobId: existingId || undefined,
          fileKey,
          fileName,
          docPages: totalPages,
          pageRange,
          colorMode: pricing.colorMode,
          isDuplex: pricing.isDuplex,
          copies: pricing.copies,
          orientation: getEffectiveOrientation(),
          pageConfigs,
          layoutMode,
          customCols,
          customRows,
          textOverlay,
          station_id: station.id,
          customScale,
          fitMode,
          drawBorder,
          autoRotate,
          phone: phoneNumber.length === 10 ? phoneNumber : undefined,
          promoCode: promoCode || (pricing.promoApplied ? CURRENT_VALID_PROMO_CODE : undefined),
        }),
      });
      const parsed = await parseJsonResponse<{ paymentLinkUrl?: string; error?: string }>(
        res,
        'Could not generate Hosted Payment Link.'
      );
      if (!parsed.ok || !parsed.data?.paymentLinkUrl) {
        throw new Error(parsed.errorMessage || 'Could not generate Hosted Payment Link.');
      }
      window.location.assign(parsed.data.paymentLinkUrl);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Hosted link checkout failed.');
      setOpeningHostedLink(false);
    }
  };

  const handlePayAndPrint = async () => {
    setIsProcessing(true);
    setErrorMessage(null);
    try {
      const orderRes = await fetch('/api/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileKey,
          fileName,
          docPages: totalPages,
          pageRange,
          colorMode: pricing.colorMode,
          isDuplex: pricing.isDuplex,
          copies: pricing.copies,
          orientation: getEffectiveOrientation(),
          pageConfigs,
          layoutMode,
          customCols,
          customRows,
          textOverlay,
          station_id: station.id,
          customScale,
          fitMode,
          drawBorder,
          autoRotate,
          phone: phoneNumber.length === 10 ? phoneNumber : undefined,
          promoCode: promoCode || (pricing.promoApplied ? CURRENT_VALID_PROMO_CODE : undefined),
        }),
      });

      const parsedOrder = await parseJsonResponse<{
        jobId?: string;
        orderId?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        keyId?: string;
        pickupCode?: string;
        paymentLinkUrl?: string;
        error?: string;
      }>(orderRes, 'Failed to create order.');

      if (!parsedOrder.ok || !parsedOrder.data) {
        throw new Error(parsedOrder.errorMessage || 'Failed to create order.');
      }

      const { jobId, orderId, order_id, amount, currency, keyId, pickupCode, paymentLinkUrl } = parsedOrder.data;
      const activeOrderId = order_id || orderId;
      if (jobId) setLastCreatedJobId(jobId);
      if (paymentLinkUrl) {
        window.location.assign(paymentLinkUrl);
        return;
      }

      if (typeof window !== 'undefined') {
        if (!window.Razorpay) {
          // If script is still downloading in background, wait up to 3s
          await new Promise<void>((resolve, reject) => {
            const start = Date.now();
            const checkTimer = setInterval(() => {
              if (window.Razorpay) {
                clearInterval(checkTimer);
                resolve();
              } else if (Date.now() - start > 4000) {
                clearInterval(checkTimer);
                reject(new Error('Payment gateway took too long to load. Check your connection.'));
              }
            }, 50);
          });
        }

        if (!window.Razorpay) {
          throw new Error('Payment gateway loading. Check your internet and retry.');
        }

        // Resolve effective contact for Razorpay:
        // 1. If student entered/saved 10 digits, use it.
        // 2. Otherwise, quietly fall back to station/kiosk phone number.
        // This ensures prefill.contact is NEVER empty, so Razorpay
        // completely skips asking for a phone number and opens straight into UPI / QR code!
        const stationContactDigits = ((station as { contact?: string })?.contact || station?.whatsappNumber || '9362980761').replace(/\D/g, '');
        const effectiveContact = (phoneNumber && phoneNumber.length === 10)
          ? phoneNumber
          : (stationContactDigits.length === 10 ? stationContactDigits : '9362980761');

        const options = {
          key: keyId || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
          amount,
          currency: currency || 'INR',
          name: process.env.NEXT_PUBLIC_SHOP_NAME || 'PrintKurox',
          description: `Order ${pickupCode} • ${pricing.totalPages} pgs (${pricing.copies}x)`,
          order_id: activeOrderId,
          config: {
            display: {
              blocks: {
                upi: {
                  name: 'Pay via UPI / QR Code',
                  instruments: [
                    { method: 'upi' },
                    { method: 'card' },
                    { method: 'netbanking' },
                  ],
                },
              },
              sequence: ['block.upi'],
              preferences: {
                show_default_blocks: true,
              },
            },
          },
          handler: async function (response: {
            razorpay_payment_id?: string;
            razorpay_order_id?: string;
            razorpay_signature?: string;
          }) {
            try {
              const verifyRes = await fetch('/api/verify-payment', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  jobId,
                  razorpay_order_id: response.razorpay_order_id || activeOrderId,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature,
                }),
              });

              const parsedVerify = await parseJsonResponse<{ success?: boolean; error?: string }>(
                verifyRes,
                'Payment signature verification failed.'
              );
              if (!parsedVerify.ok || !parsedVerify.data?.success) {
                throw new Error(parsedVerify.errorMessage || 'Payment signature verification failed.');
              }

              router.push(`/status/${jobId}`);
            } catch (vErr: unknown) {
              setErrorMessage(vErr instanceof Error ? vErr.message : 'Payment verification failed.');
              setIsProcessing(false);
            }
          },
          prefill: {
            name: 'Student',
            contact: effectiveContact,
          },
          readonly: {
            name: true,
          },
          theme: { color: '#6366f1', backdrop_color: 'rgba(7, 11, 20, 0.90)' },
          modal: {
            confirm_close: true,
            ondismiss: () => {
              setIsProcessing(false);
              setErrorMessage('Payment cancelled by user.');
            },
          },
        };
        const rzp = new window.Razorpay(options);
        rzp.on('payment.failed', (r: { error?: { description?: string; reason?: string } }) => {
          const msg = r.error?.description || r.error?.reason || 'Payment was cancelled or failed.';
          setErrorMessage(msg);
          setIsProcessing(false);
          if (/register|domain|risk|merchant|website/i.test(msg)) {
            void openHostedPaymentLink(jobId);
          }
        });
        rzp.open();
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Error initiating payment.');
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* =========================================================================
          PROMINENT HIGHLIGHTED STATION VERIFICATION CARD
          Positioned directly between Print & Advanced Settings and Order Summary
          so users can verify or change their pickup hostel before checkout.
          ========================================================================= */}
      {!compact && (
      <div className="relative rounded-2xl border-2 border-amber-500/40 dark:border-amber-400/50 bg-gradient-to-r from-amber-50/70 via-white to-amber-50/40 dark:from-amber-950/25 dark:via-[#14151a] dark:to-zinc-950/60 backdrop-blur-xl p-3 sm:p-3.5 shadow-md shadow-amber-500/10 overflow-hidden animate-fade-in-up">
        {/* Luminous Top Perimeter Accent */}
        <div className="absolute top-0 left-0 right-0 h-0.5 bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 animate-pulse" />

        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 shadow-2xs">
              <Building2 className="w-5 h-5" />
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-mono font-black uppercase tracking-wider text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                  Pickup Station
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-white/10 text-zinc-700 dark:text-zinc-300 font-semibold border border-zinc-300 dark:border-white/10">
                  {printerOnline ? '🟢 Live Online' : '🟡 Standby'}
                </span>
              </div>

              {/* Bold High-Contrast Station Name */}
              <h4 className="text-sm sm:text-base font-black text-zinc-950 dark:text-white tracking-tight flex items-center gap-1.5 flex-wrap">
                <span className="bg-amber-400/25 dark:bg-amber-400/20 text-amber-950 dark:text-amber-300 px-2 py-0.5 rounded-lg border border-amber-400/40">
                  {station.name}
                </span>
              </h4>

              <p className="text-[11px] text-zinc-600 dark:text-zinc-400 flex items-center gap-1 font-medium truncate">
                <MapPin className="w-3 h-3 text-amber-500 shrink-0" />
                <span className="truncate">
                  {station.id.includes('block_b') || station.id === 'main'
                    ? 'Room 29 (1st Floor) · Pare Hostel'
                    : station.id.includes('block_c')
                    ? 'Ground Floor Common Area · Dibang Hostel'
                    : station.address || `${station.name}, NERIST`}
                </span>
              </p>
            </div>
          </div>

          {onOpenStationModal && (
            <button
              type="button"
              onClick={onOpenStationModal}
              className="px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-95 text-zinc-950 font-bold text-xs flex items-center gap-1 shrink-0 shadow-sm shadow-amber-500/25 border border-amber-400/60 transition-all cursor-pointer"
              title="Change your pickup hostel station"
            >
              <span>Change</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="mt-2 pt-2 border-t border-amber-500/20 text-[10px] sm:text-[11px] text-amber-800 dark:text-amber-300/80 font-medium flex items-center justify-between gap-2">
          <span>⚠️ Check carefully: Your printout will be placed at this hostel tray.</span>
        </div>
      </div>
      )}

      {/* Itemized Summary Card (Glassmorphic with Qronos Moving Border Beam) */}
      <div className="relative rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#16161c]/95 backdrop-blur-xl shadow-xs overflow-hidden group">
        {/* Dynamic Specular Border Beam gliding slowly & smoothly around perimeter */}
        <BorderBeam duration={14} borderWidth={1.5} borderRadius={16} colorFrom="rgba(255, 255, 255, 0.85)" />

        {/* Header bar */}
        <div className="px-3.5 py-2 border-b border-zinc-100 dark:border-white/[0.06] flex items-center justify-between relative z-10">
          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 tracking-tight flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
            Order Summary
          </span>
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
            <span>Verified Secure</span>
          </div>
        </div>

        {/* Line items */}
        <div className="px-3.5 py-1.5 space-y-0 divide-y divide-zinc-100 dark:divide-white/[0.06] relative z-10">
          <div className="flex items-center justify-between py-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Document</span>
            <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <span>{pricing.totalPages} Page{pricing.totalPages > 1 ? 's' : ''}</span>
              {pricing.colorMode === 'bw' ? (
                <span className="px-1.5 py-0.5 rounded-md bg-zinc-200 dark:bg-white/10 text-zinc-900 dark:text-white border border-zinc-300 dark:border-white/15 font-bold text-[10px] font-mono">
                  B&amp;W
                </span>
              ) : pricing.colorMode === 'color' ? (
                <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-white border border-white/20 font-bold text-[10px] font-mono">
                  FULL COLOR
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-white border border-white/20 font-bold text-[10px] font-mono">
                  MIXED
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center justify-between py-1.5">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Paper Layout</span>
            <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300 text-right">
              {pricing.isDuplex ? (
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                  <span>Double-Sided (Eco)</span>
                  <span className="text-[10px] font-mono text-zinc-400">({pricing.breakdown})</span>
                </span>
              ) : (
                <span>Single-Sided ({pricing.breakdown})</span>
              )}
            </span>
          </div>

          {pricing.copies > 1 && (
            <div className="flex items-center justify-between py-1.5">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">Copies</span>
              <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 font-mono">
                {pricing.copies} Sets × ₹{formatPrice(pricing.unitPrice)}
              </span>
            </div>
          )}

          {/* Promo code line item if applied */}
          {isPromoActive && (
            <div className="flex items-center justify-between py-1.5 animate-fade-in-up">
              <span className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                <Tag className="w-3 h-3" />
                <span>Promo ({activePromoCode || CURRENT_VALID_PROMO_CODE})</span>
              </span>
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                {pricing.savings > 0 ? `-₹${formatPrice(pricing.savings)} OFF` : 'Special Rate Applied'}
              </span>
            </div>
          )}
        </div>

        {/* Promo Code Input & Management Section */}
        {(!compact || isPromoActive) && (
        <div className="px-3.5 py-2.5 border-t border-zinc-100 dark:border-white/[0.06] bg-zinc-50/70 dark:bg-white/[0.02]">
          {isPromoActive ? (
            <div className="p-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 dark:bg-emerald-950/25 flex items-center justify-between gap-2.5 shadow-2xs animate-fade-in-up">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/30">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono font-black text-xs text-emerald-700 dark:text-emerald-300 tracking-wider">
                      {activePromoCode || CURRENT_VALID_PROMO_CODE}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 uppercase">
                      Applied
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-300 font-medium truncate mt-0.5">
                    ₹3/pg B&amp;W (₹2.5 for 10+) · ₹5/pg Color (₹4 for 10+)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRemovePromo}
                className="p-1.5 rounded-lg hover:bg-emerald-500/20 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors shrink-0 cursor-pointer"
                title="Remove promo code"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <form onSubmit={handleApplyPromo} className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-zinc-400">
                    <Tag className="w-3.5 h-3.5" />
                  </div>
                  <input
                    type="text"
                    value={inputPromo}
                    onChange={(e) => {
                      setInputPromo(e.target.value.toUpperCase());
                      setPromoError(null);
                    }}
                    placeholder="ENTER PROMO CODE"
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/90 text-xs font-mono font-bold uppercase tracking-wider text-zinc-900 dark:text-white placeholder:text-zinc-400 placeholder:normal-case placeholder:font-normal focus:outline-none focus:ring-1 focus:ring-amber-500 focus:border-amber-500 transition-all shadow-2xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!inputPromo.trim()}
                  className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-950 font-black text-xs shrink-0 shadow-xs active:scale-95 transition-all cursor-pointer"
                >
                  Apply
                </button>
              </div>
              {promoError && (
                <p className="text-[11px] text-rose-500 font-medium flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{promoError}</span>
                </p>
              )}
              {promoSuccess && (
                <p className="text-[11px] text-emerald-500 font-medium flex items-center gap-1">
                  <Check className="w-3 h-3 shrink-0" />
                  <span>{promoSuccess}</span>
                </p>
              )}
            </form>
          )}
        </div>
        )}

        {/* Total Row with Golden Highlight */}
        <div className="px-3.5 py-2.5 bg-gradient-to-r from-amber-500/[0.08] via-amber-500/[0.02] to-transparent border-t border-amber-500/20 dark:border-amber-400/25 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wide">
                Total Payable
              </span>
              {pricing.savings > 0 && (
                <span className="px-2 py-0.5 text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 rounded-md border border-emerald-500/30">
                  Save ₹{formatPrice(pricing.savings)}
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              {isPromoActive ? (
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  Promo {activePromoCode || CURRENT_VALID_PROMO_CODE} applied
                </span>
              ) : pricing.savings > 0 ? (
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Bulk discount applied</span>
              ) : (
                'Includes paper, ink & taxes'
              )}
            </p>
          </div>

          <div className="flex items-baseline gap-1">
            {pricing.savings > 0 && (
              <span className="text-xs font-medium line-through text-zinc-400 tabular-nums font-mono mr-1">
                ₹{formatPrice(pricing.originalPrice)}
              </span>
            )}
            <span className="text-base font-bold text-amber-500 dark:text-amber-400">₹</span>
            <span className="text-3xl sm:text-4xl font-black text-amber-500 dark:text-amber-300 drop-shadow-[0_0_16px_rgba(245,158,11,0.45)] tracking-tight tabular-nums font-mono">
              {formatPrice(pricing.totalPrice)}
            </span>
          </div>
        </div>
      </div>

      {/* Optional WhatsApp / Mobile Number Input (for pickup alerts & 1-tap checkout) */}
      <div className="p-3 rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/80 dark:bg-zinc-900/40 backdrop-blur-sm space-y-1.5 transition-all">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-bold text-zinc-600 dark:text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
            <Phone className="w-3.5 h-3.5 text-emerald-500" />
            <span>WhatsApp / Mobile</span>
            <span className="text-[10px] font-normal text-zinc-500 lowercase">(optional · for pickup alerts)</span>
          </label>
          {phoneNumber.length === 10 && (
            <span className="text-[10px] font-bold text-emerald-500 bg-emerald-500/10 px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-500/20">
              <Check className="w-2.5 h-2.5" /> Auto-saved
            </span>
          )}
        </div>
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-zinc-400 font-mono text-xs font-semibold">
            +91
          </div>
          <input
            type="tel"
            inputMode="numeric"
            value={phoneNumber}
            onChange={(e) => handlePhoneChange(e.target.value)}
            placeholder="Enter 10-digit number for instant pickup alert"
            maxLength={10}
            className="w-full pl-11 pr-2.5 py-1.5 rounded-xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900/90 text-xs font-mono font-medium text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500 transition-all shadow-2xs"
          />
        </div>
      </div>

      {/* Printer Offline Warning */}
      {/* Live Printer Status Badge */}
      {!printerOnline && !statusLoading && (
        <div className="flex items-start gap-3 p-3.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200">
          <div className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5 border border-amber-500/30">
            <WifiOff className="w-3.5 h-3.5" />
          </div>
          <div className="space-y-0.5">
            <p className="font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <span>Station Standby · Offline Auto-Queue Active</span>
            </p>
            <p className="text-zinc-600 dark:text-zinc-300 leading-relaxed text-[11px]">
              The printer station is currently in standby mode. You can proceed with payment — your job will be safely held in the high-priority queue and will auto-print immediately when the station wakes up.
            </p>
          </div>
        </div>
      )}

      {/* Admin Bypass Button (if verified) */}
      {isAdmin && (
        <button
          type="button"
          onClick={handleAdminBypass}
          disabled={isProcessing}
          className="relative overflow-hidden w-full h-10 sm:h-11 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-2 shadow-xs transition-all active:scale-[0.99] disabled:opacity-50 cursor-pointer"
        >
          <div className="absolute inset-0 w-1/2 h-full bg-gradient-to-r from-transparent via-white/25 to-transparent animate-shimmer-sheen pointer-events-none" />
          <Zap className="w-4 h-4 fill-zinc-950" />
          <span>Admin Free Print Active (Bypass)</span>
        </button>
      )}

      {/* Primary Action Button: Counter WhatsApp submit OR Razorpay Pay & Print */}
      {checkoutBlockedReason && (
        <div className="p-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5 whitespace-pre-wrap">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0 leading-relaxed">
            <span className="font-bold block">
              {printingPaused ? 'Printing Temporarily Unavailable' : 'Page Limit Exceeded'}
            </span>
            <span>{checkoutBlockedReason}</span>
          </div>
        </div>
      )}

      {station.requireCounterApproval ? (
        <button
          type="button"
          onClick={handleCounterOrder}
          disabled={isProcessing}
          className="relative overflow-hidden group w-full h-11 sm:h-12 rounded-2xl bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-white font-black text-sm sm:text-base flex items-center justify-center gap-2.5 shadow-[0_0_24px_rgba(16,185,129,0.38)] hover:shadow-[0_0_36px_rgba(16,185,129,0.58)] border border-emerald-400/50 transition-all duration-300 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          <div className="absolute inset-0 w-1/2 h-full bg-gradient-to-r from-transparent via-white/25 to-transparent animate-shimmer-sheen pointer-events-none" />
          {isProcessing ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin text-white" />
              <span className="tracking-wide">Submitting Order…</span>
            </>
          ) : (
            <>
              <MessageCircle className="w-5 h-5 fill-white shrink-0" />
              <span className="tracking-wide font-black">
                Submit &amp; Contact {station.operatorName || 'Romen'} (₹{formatPrice(pricing.totalPrice)})
              </span>
              <ArrowRight className="w-4 h-4 text-white opacity-85 group-hover:translate-x-1 transition-transform" />
            </>
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={handlePayAndPrint}
          disabled={isProcessing || Boolean(checkoutBlockedReason)}
          className="relative overflow-hidden group w-full h-11 sm:h-11.5 rounded-2xl bg-gradient-to-r from-amber-400 via-amber-300 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-zinc-950 font-black text-sm sm:text-base flex items-center justify-center gap-2.5 shadow-[0_0_24px_rgba(245,158,11,0.38)] hover:shadow-[0_0_36px_rgba(245,158,11,0.58)] border border-amber-200/90 dark:border-amber-300/80 transition-all duration-300 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {/* Moving light sheen */}
          <div className="absolute inset-0 w-1/2 h-full bg-gradient-to-r from-transparent via-white/35 to-transparent animate-shimmer-sheen pointer-events-none" />

          {isProcessing ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin text-zinc-950" />
              <span className="tracking-wide">Processing Secure Payment…</span>
            </>
          ) : (
            <>
              <Printer className="w-5 h-5 text-zinc-950 stroke-[2.2]" />
              <span className="tracking-wide font-black">
                {printerOnline ? `Pay ₹${formatPrice(pricing.totalPrice)} & Print` : `Pay ₹${formatPrice(pricing.totalPrice)} · Queue for Auto-Print`}
              </span>
              <ArrowRight className="w-4 h-4 text-zinc-950 stroke-[2.5] opacity-85 group-hover:translate-x-1 transition-transform" />
            </>
          )}
        </button>
      )}

      {/* Payment methods & Staff trigger */}
      {checkoutBlockedReason && (
        <div className="p-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5 whitespace-pre-wrap">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0 leading-relaxed">
            <span className="font-bold block">
              {printingPaused ? 'Printing Temporarily Unavailable' : 'Page Limit Exceeded'}
            </span>
            <span>{checkoutBlockedReason}</span>
          </div>
        </div>
      )}

      {station.requireCounterApproval ? (
        <div className="p-2.5 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 backdrop-blur-md space-y-1 text-xs text-center">
          <p className="text-emerald-700 dark:text-emerald-300 font-semibold text-[11px]">
            Pay at Counter in Cash or UPI • Order picked up at {station.name}
          </p>
          <div className="flex items-center justify-center gap-2 text-[10px] text-zinc-500">
            <span>Operator: {station.operatorName}</span>
            <span>•</span>
            <button
              type="button"
              onClick={() => setShowStaffModal(true)}
              className="text-amber-500 hover:underline cursor-pointer font-medium"
            >
              Staff Passcode Unlock
            </button>
          </div>
        </div>
      ) : (
        <div className="p-2.5 rounded-2xl border border-zinc-200 dark:border-white/10 bg-white/50 dark:bg-[#08080a]/80 backdrop-blur-md space-y-1.5 text-xs">
          <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
            <button
              type="button"
              onClick={() => setShowStaffModal(true)}
              className="flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
              title="Staff passcode access"
            >
              <Lock className="w-3 h-3 text-emerald-500" />
              <span>RBI Compliant &amp; TLS Encrypted</span>
            </button>
            <span>Instant Verification</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px] text-zinc-600 dark:text-zinc-400">
            {['UPI', 'Google Pay', 'PhonePe', 'Paytm', 'Cards', 'NetBanking'].map((m) => (
              <span
                key={m}
                className="px-2.5 py-0.5 rounded-full bg-white/80 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-zinc-300 font-medium shadow-2xs"
              >
                {m}
              </span>
            ))}
          </div>

          <div className="pt-1 text-center">
            <button
              type="button"
              disabled={isProcessing || openingHostedLink || Boolean(checkoutBlockedReason)}
              onClick={() => void openHostedPaymentLink(lastCreatedJobId)}
              className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
            >
              {openingHostedLink ? 'Opening Hosted Razorpay Link…' : 'Pay via Hosted Razorpay UPI Link (Direct rzp.io)'}
            </button>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/20 text-xs text-rose-800 dark:text-rose-300 flex flex-col items-center justify-center gap-2 text-center">
          <div className="flex items-center justify-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            disabled={openingHostedLink}
            onClick={() => void openHostedPaymentLink(lastCreatedJobId)}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
          >
            {openingHostedLink ? 'Redirecting to Razorpay…' : 'Open Hosted Razorpay UPI Link Instead'}
          </button>
        </div>
      )}

      {/* Staff Passcode Modal */}
      {showStaffModal && (
        <div
          onClick={() => setShowStaffModal(false)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in-up"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-sm w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 shadow-lg space-y-3.5 text-center animate-scale-in"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
                <KeyRound className="w-4 h-4 text-amber-500" />
                <span className="text-xs font-semibold uppercase tracking-wider">
                  Staff Print Bypass
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowStaffModal(false)}
                className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 w-6 h-6 flex items-center justify-center rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed text-left">
              Enter the staff passcode to print directly without Razorpay checkout.
            </p>

            {staffError && (
              <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{staffError}</span>
              </div>
            )}

            <form onSubmit={handleStaffSubmit} className="space-y-3">
              <div className="relative">
                <input
                  type={showStaffPin ? 'text' : 'password'}
                  value={staffPin}
                  onChange={(e) => setStaffPin(e.target.value)}
                  placeholder="Enter Staff Passcode"
                  required
                  autoFocus
                  className="w-full h-10 px-3 pr-10 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 text-xs text-center focus:outline-none focus:ring-1 focus:ring-zinc-950 dark:focus:ring-zinc-300 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowStaffPin(!showStaffPin)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 transition-colors"
                >
                  {showStaffPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>

              <button
                type="submit"
                disabled={staffLoading || !staffPin}
                className="w-full h-10 rounded-lg bg-zinc-900 text-zinc-50 dark:bg-zinc-50 dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-200 text-xs font-semibold disabled:opacity-50 flex items-center justify-center gap-2 shadow-xs transition-colors"
              >
                {staffLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5" />
                    <span>Authorize &amp; Print</span>
                  </>
                )}
              </button>
            </form>

            <a
              href="/adminkurox"
              className="inline-block text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline transition-colors"
            >
              Permanent device authorization at /adminkurox →
            </a>
          </div>
        </div>
      )}

      {/* Counter Order Submitted Modal (Direct WhatsApp Handoff) */}
      {counterOrder && (
        <div
          onClick={() => setCounterOrder(null)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in-up"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-md w-full rounded-2xl border border-emerald-500/40 bg-zinc-950 p-6 shadow-2xl space-y-4 text-center animate-scale-in"
          >
            <div className="w-12 h-12 mx-auto rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
              <Check className="w-6 h-6 stroke-[2.5]" />
            </div>

            <div>
              <h3 className="text-lg font-bold text-white tracking-tight">Order Ready for {station.name}!</h3>
              <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                Pay at the counter and contact {station.operatorName || 'Romen'} on WhatsApp to print your document immediately.
              </p>
            </div>

            {/* Pickup Code Card */}
            <div className="p-4 rounded-xl bg-zinc-900/90 border border-zinc-800 space-y-1.5">
              <span className="text-[11px] text-zinc-400 uppercase tracking-widest font-semibold">Your Pickup Code</span>
              <div className="text-3xl sm:text-4xl font-black text-amber-400 font-mono tracking-wider">
                {counterOrder.pickupCode}
              </div>
              <div className="text-xs font-semibold text-zinc-300 pt-1">
                Amount to Pay at Counter: <span className="text-emerald-400 font-bold font-mono text-sm">₹{counterOrder.totalPrice}</span>
              </div>
            </div>

            {/* WhatsApp CTA */}
            <a
              href={counterOrder.whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-sm flex items-center justify-center gap-2.5 shadow-[0_0_24px_rgba(16,185,129,0.45)] transition-all active:scale-[0.98] cursor-pointer"
            >
              <MessageCircle className="w-5 h-5 fill-white" />
              <span>Contact {station.operatorName || 'Romen'} on WhatsApp</span>
            </a>

            {/* Sub-actions */}
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => router.push(`/status/${counterOrder.jobId}`)}
                className="flex-1 py-2 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
              >
                Track Live Status
              </button>
              <button
                type="button"
                onClick={() => setCounterOrder(null)}
                className="py-2 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
