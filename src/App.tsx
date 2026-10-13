import React, { useState, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { loadStripe } from '@stripe/stripe-js';
import type { Stripe } from '@stripe/stripe-js';
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from '@stripe/react-stripe-js';
import { AdminPanel } from './components/AdminPanel';
import { cn } from './lib/utils';
import {
  Calendar,
  Clock,
  Scissors,
  Star,
  ChevronRight,
  MessageSquare,
  X,
  CheckCircle2,  // Camera removed — was imported but never used
  Menu,
  Instagram,
  Phone,
  MapPin,
  User,
  LogOut,
  Mail,
  ArrowRight,
  ArrowLeft,
  Settings,
  Shield,
  Sparkles,
  Check,
  AlertTriangle,
} from 'lucide-react';
import DatePicker from 'react-datepicker';
import "react-datepicker/dist/react-datepicker.css";
import { format } from 'date-fns';
import { getStyleAdvice } from './services/geminiService';
import Markdown from 'react-markdown';
import { io } from 'socket.io-client';
import {
  BALANCE_PAYMENT_METHODS,
  BOHO_ADDON_PRICE_CENTS,
  DEPOSIT_DISPLAY,
  DEPOSIT_POLICY_LABEL,
  HAIR_LENGTH_OPTIONS,
  calculateBalanceDueCents,
  formatCurrencyCents,
  getBohoExtraPriceCents,
  getEffectivePriceCents,
  getEffectiveDurationMinutes,
  getHairLengthExtraPriceCents,
  normalizeHairLengthSelection,
  serviceSupportsBohoOption,
  serviceSupportsHairLength,
  isCustomStyleService,
} from './shared/bookingRules';
import type { HairLengthOption } from './shared/bookingRules';

const socket = io();

interface Service {
  id: number;
  name: string;
  description: string;
  price: number;
  duration: number;
  category: string;
  requires_quote?: boolean;
  hair_included?: boolean;
  prep_instructions?: string | null;
  variants?: any[];
  options?: any[];
  intake_questions?: Array<{
    id: number;
    question_key: string;
    label: string;
    input_type: string;
    required: number | boolean;
  }>;
}

export default function App() {
  const [services, setServices] = useState<Service[]>([]);
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [bookingDate, setBookingDate] = useState<Date | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [selectedLength, setSelectedLength] = useState<HairLengthOption | null>(null);
  const [addBoho, setAddBoho] = useState<boolean>(false);
  const [selectedColor, setSelectedColor] = useState('1B');
  const [mixColorDetails, setMixColorDetails] = useState('');
  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [bookingStep, setBookingStep] = useState(1);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successMode, setSuccessMode] = useState<'confirmed' | 'requested'>('confirmed');
  const [successBooking, setSuccessBooking] = useState<any>(null);
  const [manageBooking, setManageBooking] = useState<any>(null);
  const [isManageModalOpen, setIsManageModalOpen] = useState(false);
  const [manageRescheduleDate, setManageRescheduleDate] = useState<Date | null>(null);
  const [manageRescheduleTime, setManageRescheduleTime] = useState<string | null>(null);
  const [manageRescheduleError, setManageRescheduleError] = useState('');
  const [isManageRescheduling, setIsManageRescheduling] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isDashboardOpen, setIsDashboardOpen] = useState(false);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [myBookings, setMyBookings] = useState<any[]>([]);
  const [bookedSlots, setBookedSlots] = useState<any[]>([]);
  const [gallery, setGallery] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>({});
  const [authEmail, setAuthEmail] = useState('');
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [authMessage, setAuthMessage] = useState('');
  const [stripePromise, setStripePromise] = useState<Promise<Stripe | null> | null>(null);
  const [checkoutClientSecret, setCheckoutClientSecret] = useState<string | null>(null);
  const [checkoutSessionId, setCheckoutSessionId] = useState<string | null>(null);
  const [isCheckoutConfirming, setIsCheckoutConfirming] = useState(false);
  const [depositPolicyAccepted, setDepositPolicyAccepted] = useState(false);
  const [customStyleConfirmed, setCustomStyleConfirmed] = useState(false);
  const [customStyleNotes, setCustomStyleNotes] = useState('');
  const [isE2ETestMode, setIsE2ETestMode] = useState(false);

  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false); // Privacy policy modal
  const [googleClientId, setGoogleClientId] = useState('');
  const googleButtonRef = useRef<HTMLDivElement>(null);
  const [intakeResponses, setIntakeResponses] = useState<Record<string, string | boolean>>({});

  const checkoutSessionIdRef = useRef<string | null>(null);
  const isBookingModalOpenRef = useRef<boolean>(false);
  const isCheckoutConfirmingRef = useRef<boolean>(false);
  const handleEmbeddedCheckoutCompleteRef = useRef<(overrideSessionId?: string) => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    checkoutSessionIdRef.current = checkoutSessionId;
  }, [checkoutSessionId]);

  useEffect(() => {
    isBookingModalOpenRef.current = isBookingModalOpen;
  }, [isBookingModalOpen]);

  useEffect(() => {
    isCheckoutConfirmingRef.current = isCheckoutConfirming;
  }, [isCheckoutConfirming]);

  // Auth & Data Fetching
  const fetchUser = async () => {
    try {
      const res = await fetch('/api/auth/me');
      if (res.ok) {
        const data = await res.json();
        setUser(data);
      }
    } catch (err) {}
  };

  const fetchMyBookings = async () => {
    try {
      const res = await fetch('/api/my-bookings');
      if (res.ok) {
        const data = await res.json();
        setMyBookings(data);
      }
    } catch (err) {}
  };

  const fetchBookedSlots = async () => {
    try {
      const res = await fetch('/api/booked-slots');
      if (res.ok) {
        const data = await res.json();
        setBookedSlots(data);
      }
    } catch (err) {}
  };

  const fetchServices = async () => {
    try {
      const res = await fetch('/api/services');
      if (res.ok) setServices(await res.json());
    } catch (err) {}
  };

  // FIXED: Added try/catch to fetchGallery and fetchSettings (were crashing on network errors)
  const fetchGallery = async () => {
    try {
      const res = await fetch('/api/gallery');
      if (res.ok) setGallery(await res.json());
    } catch (err) {}
  };

  const fetchSettings = async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) setSettings(await res.json());
    } catch (err) {}
  };

  useEffect(() => {
    // Fetch public config (Google Client ID) from server so it works in production
    fetch('/api/config').then(r => r.json()).then(cfg => {
      if (cfg.googleClientId) setGoogleClientId(cfg.googleClientId);
      if (cfg.stripePublishableKey) setStripePromise(loadStripe(cfg.stripePublishableKey));
      setIsE2ETestMode(Boolean(cfg.e2eTestMode));
    }).catch(err => console.error("Config fetch error:", err));

    Promise.all([fetchUser(), fetchBookedSlots(), fetchServices(), fetchGallery(), fetchSettings()])
      .finally(() => setIsInitialLoading(false)); // ADDED: mark initial load complete
  }, []);

  useEffect(() => {
    if (user) fetchMyBookings();
    if (user?.email) {
      setCustomerEmail((current) => current || user.email);
    }
    if (user?.name) {
      setCustomerName((current) => current || user.name);
    }
  }, [user]);

  useEffect(() => {
    socket.on('booking:updated', () => {
      fetchBookedSlots();
      if (user) fetchMyBookings();
      if (isBookingModalOpenRef.current && checkoutSessionIdRef.current && !isCheckoutConfirmingRef.current) {
        handleEmbeddedCheckoutCompleteRef.current(checkoutSessionIdRef.current);
      }
    });

    socket.on('services:updated', () => {
      fetchServices();
    });

    socket.on('gallery:updated', () => {
      fetchGallery();
    });

    socket.on('settings:updated', () => {
      fetchSettings();
    });

    return () => {
      socket.off('booking:updated');
      socket.off('services:updated');
      socket.off('gallery:updated');
      socket.off('settings:updated');
    };
  }, [user]);

  // FIXED: Check for success URL parameters only ONCE on mount (was running on every user change)
  const [urlChecked, setUrlChecked] = useState(false);
  useEffect(() => {
    if (urlChecked) return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    const booking = params.get('booking');
    const direct = params.get('direct');
    const manageToken = params.get('token');

    if (window.location.pathname === '/manage' && manageToken) {
      setUrlChecked(true);
      fetch(`/api/manage-booking/${encodeURIComponent(manageToken)}`)
        .then(res => res.json())
        .then(data => {
          if (!data.error) {
            setManageBooking(data);
            setIsManageModalOpen(true);
          } else {
            alert(data.error);
          }
        })
        .finally(() => {
          window.history.replaceState({}, '', '/');
        });
      return;
    }

    if (booking === 'requested' || direct === 'true') {
      setSuccessMode('requested');
      setSuccessBooking(null);
      setShowSuccessModal(true);
      fetchBookedSlots();
      fetchMyBookings();
      window.history.replaceState({}, '', window.location.pathname);
      setUrlChecked(true);
    } else if (booking === 'confirmed') {
      setSuccessMode('confirmed');
      setSuccessBooking(null);
      setShowSuccessModal(true);
      fetchBookedSlots();
      fetchMyBookings();
      window.history.replaceState({}, '', window.location.pathname);
      setUrlChecked(true);
    } else if (sessionId) {
      setUrlChecked(true);
      fetch(`/api/booking-confirm?session_id=${encodeURIComponent(sessionId)}`)
        .then(res => res.json())
        .then(data => {
          if (data.success) {
            setSuccessMode('confirmed');
            setSuccessBooking(data.booking || null);
            setShowSuccessModal(true);
            fetchBookedSlots();
            fetchMyBookings();
          } else if (data.message) {
            alert(data.message);
          }
          window.history.replaceState({}, '', window.location.pathname);
        })
        .catch(() => {
          window.history.replaceState({}, '', window.location.pathname);
        });
    } else {
      setUrlChecked(true);
    }
  }, [urlChecked]);

  // Google Login Init
  useEffect(() => {
    const google = (window as any).google;
    const buttonContainer = googleButtonRef.current;

    if (isAuthModalOpen && google && googleClientId && buttonContainer) {
      google.accounts.id.initialize({
        client_id: googleClientId,
        callback: handleGoogleLogin
      });
      buttonContainer.innerHTML = '';
      google.accounts.id.renderButton(buttonContainer, {
        theme: 'outline',
        size: 'large',
        width: String(Math.min(Math.max(buttonContainer.clientWidth, 280), 360)),
      });
    }
  }, [isAuthModalOpen, googleClientId]);

  const handleGoogleLogin = async (response: any) => {
    try {
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: response.credential })
      });
      if (res.ok) {
        const data = await res.json();
        // CHANGED: Trust server-side isAdmin flag
        setUser(data.user);
        setIsAuthModalOpen(false);
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Google login failed");
      }
    } catch (err) {
      alert("Network error. Please try again.");
    }
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsAuthLoading(true);
    setAuthMessage('');
    try {
      const res = await fetch('/api/auth/magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: authEmail })
      });
      if (res.ok) {
        setAuthMessage('Magic link sent! Check your email.');
      } else {
        const data = await res.json();
        setAuthMessage(data.error || 'Failed to send magic link.');
      }
    } catch (err) {
      setAuthMessage('Error connecting to server.');
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    setMyBookings([]);
    setIsDashboardOpen(false);
  };

  const cancelBooking = async (id: number) => {
    if (!confirm("Are you sure you want to cancel this appointment? Note: deposits are non-refundable.")) return;
    try {
      const res = await fetch('/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ bookingId: id })
      });
      if (res.ok) {
        fetchMyBookings();
        fetchBookedSlots();
      } else {
        const data = await res.json().catch(() => ({ error: 'Failed to cancel' }));
        alert(data.error || 'Failed to cancel booking');
      }
    } catch (err) {
      alert('Network error. Please try again.');
    }
  };

  const cancelManagedBooking = async () => {
    if (!manageBooking?.id) return;
    if (!confirm("Cancel this appointment? Deposits are non-refundable under all circumstances.")) return;
    const params = new URLSearchParams(window.location.search);
    const tokenFromUrl = params.get('token');
    const token = tokenFromUrl || manageBooking.manage_token;
    if (!token) return;

    try {
      const res = await fetch(`/api/manage-booking/${encodeURIComponent(token)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancelled from manage booking page' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(data.error || 'Could not cancel appointment');
        return;
      }
      setManageBooking({ ...manageBooking, status: 'cancelled' });
      fetchBookedSlots();
      fetchMyBookings();
    } catch {
      alert('Network error. Please try again.');
    }
  };

  const rescheduleManagedBooking = async () => {
    if (!manageBooking?.id || !manageRescheduleDate || !manageRescheduleTime) {
      setManageRescheduleError('Please choose a new date and time.');
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const tokenFromUrl = params.get('token');
    const token = tokenFromUrl || manageBooking.manage_token;
    if (!token) return;

    const [time, period] = manageRescheduleTime.split(' ');
    const [hours, minutes] = time.split(':');
    let h = parseInt(hours, 10);
    if (period === 'PM' && h < 12) h += 12;
    if (period === 'AM' && h === 12) h = 0;

    const nextDate = new Date(manageRescheduleDate);
    nextDate.setHours(h, parseInt(minutes, 10), 0, 0);

    setIsManageRescheduling(true);
    setManageRescheduleError('');
    try {
      const res = await fetch(`/api/manage-booking/${encodeURIComponent(token)}/reschedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: nextDate.toISOString() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setManageRescheduleError(data.error || 'Could not reschedule appointment.');
        return;
      }
      setManageBooking({
        ...manageBooking,
        booking_date: data.booking_date || nextDate.toISOString(),
        reschedule_count: data.reschedule_count ?? ((manageBooking.reschedule_count || 0) + 1),
      });
      setManageRescheduleDate(null);
      setManageRescheduleTime(null);
      fetchBookedSlots();
      fetchMyBookings();
    } catch {
      setManageRescheduleError('Network error. Please try again.');
    } finally {
      setIsManageRescheduling(false);
    }
  };

  // Body scroll lock
  useEffect(() => {
    if (isBookingModalOpen || isAiModalOpen || isMenuOpen || showSuccessModal || isAuthModalOpen || isDashboardOpen || isManageModalOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isBookingModalOpen, isAiModalOpen, isMenuOpen, showSuccessModal, isAuthModalOpen, isDashboardOpen, isManageModalOpen]); // FIXED: was missing isAuthModalOpen and isDashboardOpen

  // REMOVED: Duplicate service fetch (already fetched in the initial useEffect above)

  const [isBookingLoading, setIsBookingLoading] = useState(false);

  // Price formatter: $200 (no cents if whole dollar) or $200.50
  const formatPrice = (cents: number): string => {
    const dollars = cents / 100;
    return dollars % 1 === 0 ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  };

  // ADDED: Duration formatter — converts raw minutes to human-readable "2h 30m", "3h", "45m"
  const formatDuration = (minutes: number): string => {
    if (minutes < 60) return `${minutes}m`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  };

  const [bookingError, setBookingError] = useState('');
  const lengthColorRef = useRef<HTMLDivElement>(null);

  const resetBookingForm = () => {
    setIsBookingModalOpen(false);
    setCustomerPhone('');
    setBookingError('');
    setSelectedLength(null);
    setAddBoho(false);
    setSelectedColor('1B');
    setMixColorDetails('');
    setSelectedService(null);
    setSelectedTime(null);
    setBookingDate(null);
    setBookingStep(1);
    setIntakeResponses({});
    setCheckoutClientSecret(null);
    setCheckoutSessionId(null);
    setIsCheckoutConfirming(false);
    setDepositPolicyAccepted(false);
    setCustomStyleConfirmed(false);
    setCustomStyleNotes('');
  };

  // Auto-scroll to the length/color options when a service is selected
  useEffect(() => {
    if (selectedService && bookingStep === 1) {
      setTimeout(() => {
        lengthColorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 100);
    }
  }, [selectedService]);

  useEffect(() => {
    setSelectedLength(null);
    setAddBoho(false);
    setIntakeResponses({});
    setDepositPolicyAccepted(false);
    setCustomStyleConfirmed(false);
    setCustomStyleNotes('');
  }, [selectedService?.id]);

  const HAIR_COLORS = [
    { code: '1B', label: '1B – Natural Black' },
    { code: '2',  label: '2 – Dark Brown' },
    { code: '4',  label: '4 – Medium Brown' },
    { code: '27', label: '27 – Dark Blonde' },
    { code: '30', label: '30 – Reddish Brown' },
    { code: '350', label: '350 – Copper Red' },
    { code: '613', label: '613 – Platinum Blonde' },
    { code: '333', label: '333 – Burgundy' },
    { code: 'MIX', label: 'Mix Color' },
  ];

  const effectiveDuration = getEffectiveDurationMinutes(selectedService, selectedLength);
  const effectiveServicePrice = getEffectivePriceCents(selectedService, selectedLength, addBoho);
  const selectedLengthExtraPrice = getHairLengthExtraPriceCents(selectedService, selectedLength);
  const bohoExtraPrice = getBohoExtraPriceCents(selectedService, addBoho);
  const balanceDueCents = calculateBalanceDueCents(effectiveServicePrice);
  const isBohoOptionAvailable = serviceSupportsBohoOption(selectedService);
  const isBohoStyle = (selectedService?.name || '').toLowerCase().includes('boho') || addBoho;
  const selectedServiceIsConsultation = selectedService?.price === 0;
  const selectedServiceIsCustom = isCustomStyleService(selectedService);
  const bufferMinutes = Number(settings.buffer_minutes || 0);
  const now = Date.now();
  const upcomingBookings = useMemo(() => {
    return myBookings
      .filter((booking) => {
        const bookingEnd = new Date(booking.booking_date).getTime() + booking.duration * 60 * 1000;
        return booking.status !== 'cancelled' && booking.status !== 'completed' && bookingEnd >= now;
      })
      .sort((a, b) => new Date(a.booking_date).getTime() - new Date(b.booking_date).getTime());
  }, [myBookings, now]);

  const bookingHistory = useMemo(() => {
    return myBookings
      .filter((booking) => {
        const bookingEnd = new Date(booking.booking_date).getTime() + booking.duration * 60 * 1000;
        return booking.status === 'cancelled' || booking.status === 'completed' || bookingEnd < now;
      })
      .sort((a, b) => new Date(b.booking_date).getTime() - new Date(a.booking_date).getTime());
  }, [myBookings, now]);

  useEffect(() => {
    setSelectedTime(null);
  }, [bookingDate, selectedService?.id, selectedLength, addBoho]);

  useEffect(() => {
    setManageRescheduleDate(null);
    setManageRescheduleTime(null);
    setManageRescheduleError('');
  }, [manageBooking?.id]);

  const handleBooking = async () => {
    setBookingError('');
    setCheckoutClientSecret(null);
    setCheckoutSessionId(null);

    if (!selectedService || !bookingDate || !customerName || !customerEmail || !selectedTime) return;

    // Client-side validation before hitting the server
    const trimmedName = customerName.trim();
    if (trimmedName.length < 2) {
      setBookingError('Please enter your full name (at least 2 characters).');
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(customerEmail)) {
      setBookingError('Please enter a valid email address.');
      return;
    }
    // ADDED: Phone validation
    const trimmedPhone = customerPhone.trim().replace(/\s/g, '');
    if (trimmedPhone.length < 7) {
      setBookingError('Please enter a valid phone number.');
      return;
    }
    const missingQuestion = selectedService.intake_questions?.find((question) => {
      if (!question.required) return false;
      const value = intakeResponses[question.question_key];
      return value === undefined || value === '' || value === false;
    });
    if (missingQuestion) {
      setBookingError(`Please complete: ${missingQuestion.label}`);
      return;
    }
    if (selectedColor === 'MIX' && !mixColorDetails.trim()) {
      setBookingError('Please describe your mix color.');
      return;
    }
    if (!selectedServiceIsConsultation && !depositPolicyAccepted) {
      setBookingError('Please agree to the non-refundable deposit policy before booking.');
      return;
    }
    if (selectedServiceIsCustom && !customStyleConfirmed) {
      setBookingError('Please confirm that you have contacted the studio with photos of your custom style before requesting an appointment.');
      return;
    }
    if (!selectedServiceIsConsultation && !stripePromise && !isE2ETestMode) {
      setBookingError('Stripe checkout is not configured. Please contact the studio.');
      return;
    }

    setIsBookingLoading(true);
    try {
      const [time, period] = selectedTime.split(' ');
      const [hours, minutes] = time.split(':');
      let h = parseInt(hours);
      if (period === 'PM' && h < 12) h += 12;
      if (period === 'AM' && h === 12) h = 0;

      const dateObj = new Date(bookingDate);
      dateObj.setHours(h, parseInt(minutes), 0, 0);
      const isoDate = dateObj.toISOString();

      const response = await fetch('/api/create-checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: selectedService.id,
          customerName: trimmedName,
          customerEmail: customerEmail.trim().toLowerCase(),
          customerPhone: trimmedPhone,
          date: isoDate,
          hairLength: normalizeHairLengthSelection(selectedService, selectedLength) || undefined,
          hairColor: selectedColor === 'MIX'
            ? `Mix Color: ${mixColorDetails.trim()}`
            : selectedColor,
          hasBoho: addBoho,
          intakeResponses,
          depositPolicyAccepted,
          customStyleConfirmed: selectedServiceIsCustom ? customStyleConfirmed : undefined,
          customStyleNotes: selectedServiceIsCustom && customStyleNotes.trim() ? customStyleNotes.trim() : undefined,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        setBookingError(data.error || 'Could not initiate payment. Please try again.');
      } else if (data.clientSecret && data.id) {
        fetch('/api/analytics/event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventName: 'checkout_started',
            customerEmail: customerEmail.trim().toLowerCase(),
            metadata: { serviceId: selectedService.id, serviceName: selectedService.name },
          }),
        }).catch(() => {});
        setCheckoutClientSecret(data.clientSecret);
        setCheckoutSessionId(data.id);
        setBookingStep(4);
      } else if (data.success) {
        fetch('/api/analytics/event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventName: 'booking_request_submitted',
            customerEmail: customerEmail.trim().toLowerCase(),
            metadata: { serviceId: selectedService.id, serviceName: selectedService.name },
          }),
        }).catch(() => {});

        if (data.booking) {
          setSuccessMode('confirmed');
          setSuccessBooking(data.booking);
          setShowSuccessModal(true);
          setIsBookingModalOpen(false);
          fetchBookedSlots();
          fetchMyBookings();
        } else if (data.url) {
          window.location.href = data.url;
        }
      } else {
        setBookingError(data.error || 'Could not initiate payment. Please try again.');
      }
    } catch (err) {
      console.error('Booking error:', err);
      setBookingError('Network error. Please check your connection and try again.');
    } finally {
      setIsBookingLoading(false);
    }
  };

  const handleEmbeddedCheckoutComplete = async (overrideSessionId?: string) => {
    const activeSessionId = overrideSessionId || checkoutSessionIdRef.current || checkoutSessionId;
    if (!activeSessionId || isCheckoutConfirmingRef.current) return;
    setIsCheckoutConfirming(true);
    setBookingError('');

    const maxAttempts = 3;
    const baseDelayMs = 1500;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await fetch(`/api/booking-confirm?session_id=${encodeURIComponent(activeSessionId)}`);

        let data: any = null;
        try {
          data = await response.json();
        } catch (parseErr) {
          // If edge proxy or network returned non-JSON (e.g. 502/504 Bad Gateway during brief restart or mobile network reset)
          if (attempt < maxAttempts) {
            await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
            continue;
          }
          throw parseErr;
        }

        if (data?.success) {
          setSuccessMode('confirmed');
          setSuccessBooking(data.booking || null);
          setShowSuccessModal(true);
          setIsBookingModalOpen(false);
          setCheckoutClientSecret(null);
          setCheckoutSessionId(null);
          fetchBookedSlots();
          fetchMyBookings();
          setIsCheckoutConfirming(false);
          return;
        }

        // If Stripe payment status is still settling/propagating, retry with backoff
        if (data?.message === 'Payment not completed' && attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
          continue;
        }

        // Definite business logic message from server (e.g. slot exception / manual reschedule needed)
        setBookingError(data?.message || data?.error || 'Payment finished, but your booking needs manual review. Please text the studio.');
        setIsCheckoutConfirming(false);
        return;
      } catch (err) {
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
          continue;
        }
        console.error('Checkout confirmation error:', err);
        setBookingError('Payment finished, but we could not confirm the booking in-app. Please tap below to verify your booking status or text the studio.');
      }
    }
    setIsCheckoutConfirming(false);
  };

  useEffect(() => {
    handleEmbeddedCheckoutCompleteRef.current = handleEmbeddedCheckoutComplete;
  });

  const askAi = async () => {
    if (!aiPrompt) return;
    setIsAiLoading(true);
    try {
      const advice = await getStyleAdvice(aiPrompt);
      setAiResponse(advice || 'Sorry, I could not generate advice at this time.');
    } catch (error) {
      setAiResponse('Error connecting to AI assistant.');
    } finally {
      setIsAiLoading(false);
    }
  };

  // Helper: parse a time slot string like "09:00 AM" into a Date on the given date
  const parseSlotToDate = (dateBase: Date, timeStr: string): Date => {
    const [time, period] = timeStr.split(' ');
    const [hStr, mStr] = time.split(':');
    let h = parseInt(hStr, 10);
    const m = parseInt(mStr, 10);
    if (period === 'PM' && h < 12) h += 12;
    if (period === 'AM' && h === 12) h = 0;
    const d = new Date(dateBase);
    d.setHours(h, m, 0, 0);
    return d;
  };

  const timeSlots = useMemo(() => {
    if (!bookingDate || !settings.business_hours) {
      return ['09:00 AM', '10:00 AM', '11:00 AM', '12:00 PM',
        '01:00 PM', '02:00 PM', '03:00 PM', '04:00 PM',
        '05:00 PM', '06:00 PM', '07:00 PM', '08:00 PM'];
    }

    const dayOfWeek = bookingDate.getDay();
    const dayConfig = settings.business_hours[dayOfWeek];
    if (!dayConfig || !dayConfig.active) return [];

    const [startH, startM] = dayConfig.start.split(':').map(Number);
    const [latestStartH, latestStartM] = (dayConfig.latest_start || dayConfig.end).split(':').map(Number);
    const [endH, endM] = dayConfig.end.split(':').map(Number);

    // Build slots anchored to bookingDate (not today's date) to avoid DST/date bugs
    const slotBase = new Date(bookingDate);
    slotBase.setHours(startH, startM, 0, 0);
    const latestBookingStart = new Date(bookingDate);
    latestBookingStart.setHours(latestStartH, latestStartM, 0, 0);
    const slotEnd = new Date(bookingDate);
    slotEnd.setHours(endH, endM, 0, 0);

    const now = new Date();
    const slots: string[] = [];
    const serviceDurationMs = (effectiveDuration + bufferMinutes) * 60 * 1000;

    while (slotBase < slotEnd) {
      const slotFinishTime = slotBase.getTime() + serviceDurationMs;
      const isPast = slotBase <= now;
      const respectsLatestStart = slotBase.getTime() <= latestBookingStart.getTime();
      // FIXED: slot is only valid if the ENTIRE service fits within business hours
      const fitsInHours = slotFinishTime <= slotEnd.getTime();

      if (!isPast && respectsLatestStart && fitsInHours) {
        slots.push(slotBase.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }));
      }
      slotBase.setHours(slotBase.getHours() + 1);
    }
    return slots;
  }, [bookingDate, effectiveDuration, bufferMinutes, settings]);

  const manageTimeSlots = useMemo(() => {
    if (!manageRescheduleDate || !settings.business_hours || !manageBooking?.duration) return [];

    const dayOfWeek = manageRescheduleDate.getDay();
    const dayConfig = settings.business_hours[dayOfWeek];
    if (!dayConfig || !dayConfig.active) return [];

    const [startH, startM] = dayConfig.start.split(':').map(Number);
    const [latestStartH, latestStartM] = (dayConfig.latest_start || dayConfig.end).split(':').map(Number);
    const [endH, endM] = dayConfig.end.split(':').map(Number);
    const slotBase = new Date(manageRescheduleDate);
    slotBase.setHours(startH, startM, 0, 0);
    const latestBookingStart = new Date(manageRescheduleDate);
    latestBookingStart.setHours(latestStartH, latestStartM, 0, 0);
    const slotEnd = new Date(manageRescheduleDate);
    slotEnd.setHours(endH, endM, 0, 0);
    const now = new Date();
    const durationMs = (Number(manageBooking.duration) + bufferMinutes) * 60 * 1000;
    const slots: string[] = [];

    while (slotBase < slotEnd) {
      const slotFinishTime = slotBase.getTime() + durationMs;
      if (slotBase > now && slotBase <= latestBookingStart && slotFinishTime <= slotEnd.getTime()) {
        slots.push(slotBase.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }));
      }
      slotBase.setHours(slotBase.getHours() + 1);
    }

    return slots;
  }, [manageRescheduleDate, manageBooking?.duration, bufferMinutes, settings]);

  // ADDED: Show loading spinner while initial data loads
  if (isInitialLoading) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center">
        <div className="text-center">
          <div className="w-12 h-12 border-[3px] border-[#ff0090] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white/40 text-sm font-medium">Loading Black Diamond Braids...</p>
        </div>
      </div>
    );
  }

  return (
    <div id="top" className="min-h-screen bg-[#0a0a0a] text-white font-sans">
      {/* Navigation */}
      <nav className="sticky top-0 z-50 bg-[#0a0a0a] border-b border-white/5">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-20 items-center">
            <button 
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="flex items-center gap-2 cursor-pointer group hover:scale-[1.02] active:scale-[0.98] transition-all duration-300"
            >
              <div className="w-10 h-10 bg-[#ff0090] rounded-full flex items-center justify-center transition-all group-hover:bg-[#ff33a3] group-hover:scale-110">
                <Scissors className="text-white w-5 h-5" />
              </div>
              <span className="text-xl font-serif font-bold tracking-tight text-white group-hover:text-[#ff0090] transition-colors">Black Diamond</span>
            </button>
            
            <div className="hidden md:flex items-center gap-8">
              <a href="#services" className="text-sm font-medium hover:text-[#ff0090] transition-colors">Services</a>
              <a href="#gallery" className="text-sm font-medium hover:text-[#ff0090] transition-colors">Gallery</a>
              <a href="#about" className="text-sm font-medium hover:text-[#ff0090] transition-colors">About</a>
              <button 
                onClick={() => setIsAiModalOpen(true)}
                className="flex items-center gap-2 px-4 py-2 rounded-full bg-[#ff0090]/10 text-[#ff0090] text-sm font-semibold hover:bg-[#ff0090]/20 hover:scale-[1.02] active:scale-[0.98] transition-all duration-300"
              >
                <MessageSquare size={16} />
                AI Style Guide
              </button>
              
              {user?.isAdmin && (
                <button
                  onClick={() => setIsAdminOpen(true)}
                  data-testid="open-admin"
                  className="hidden lg:flex items-center gap-2 px-4 py-2 rounded-full bg-[#ff0090] text-white text-sm font-bold hover:bg-[#ff33a3] hover:scale-[1.05] active:scale-[0.95] transition-all duration-300 shadow-lg shadow-[#ff0090]/20"
                >
                  <Settings size={16} />
                  Admin
                </button>
              )}
              
              {user ? (
                <button 
                  onClick={() => setIsDashboardOpen(true)}
                  data-testid="open-account"
                  className="flex items-center gap-2 px-4 py-2 rounded-full border border-white/10 text-sm font-semibold hover:border-[#ff0090] hover:bg-[#ff0090]/5 hover:scale-[1.02] active:scale-[0.98] transition-all duration-300"
                >
                  <User size={16} />
                  My Account
                </button>
              ) : (
                <button 
                  onClick={() => setIsAuthModalOpen(true)}
                  className="text-sm font-semibold hover:text-[#ff0090] hover:scale-[1.05] transition-all duration-300"
                >
                  Log In
                </button>
              )}

              <button 
                onClick={() => {
                  setBookingStep(1);
                  setIsBookingModalOpen(true);
                }}
                data-testid="open-booking"
                className="px-6 py-2.5 rounded-full bg-[#ff0090] text-white text-sm font-semibold hover:bg-[#ff1a9b] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 shadow-lg hover:shadow-[#ff0090]/40"
              >
                Book Now
              </button>
            </div>

            <button className="md:hidden p-2 text-white hover:bg-white/10 rounded-full transition-all duration-300 hover:scale-110 active:scale-90" onClick={() => setIsMenuOpen(true)}>
              <Menu size={24} />
            </button>
          </div>
        </div>
      </nav>

      {/* Mobile Menu Overlay - Moved to root level for better stacking */}
      <AnimatePresence>
        {isMenuOpen && (
          <motion.div
            initial={{ opacity: 0, x: '100%' }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: '100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="fixed inset-0 z-[100] bg-[#0a0a0a] flex flex-col p-8 overflow-y-auto scrollbar-hide"
          >
            <div className="flex justify-between items-center mb-12">
              <button 
                onClick={() => {
                  setIsMenuOpen(false);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="flex items-center gap-2 group hover:scale-[1.02] active:scale-[0.98] transition-all duration-300"
              >
                <div className="w-10 h-10 bg-[#ff0090] rounded-full flex items-center justify-center group-hover:bg-[#ff33a3] transition-colors">
                  <Scissors className="text-white w-5 h-5" />
                </div>
                <span className="text-xl font-serif font-bold text-white group-hover:text-[#ff0090] transition-colors">Black Diamond</span>
              </button>
              <button onClick={() => setIsMenuOpen(false)} className="p-2 text-white hover:bg-white/10 rounded-full transition-all duration-300 hover:scale-110 active:scale-90">
                <X size={24} />
              </button>
            </div>

            <div className="flex flex-col gap-8">
              <a 
                href="#services" 
                onClick={() => setIsMenuOpen(false)}
                className="text-3xl font-serif font-medium hover:text-[#ff0090] transition-colors"
              >
                Services
              </a>
              <a 
                href="#gallery" 
                onClick={() => setIsMenuOpen(false)}
                className="text-3xl font-serif font-medium hover:text-[#ff0090] transition-colors"
              >
                Gallery
              </a>
              <a 
                href="#about" 
                onClick={() => setIsMenuOpen(false)}
                className="text-3xl font-serif font-medium hover:text-[#ff0090] transition-colors"
              >
                About
              </a>
              <button 
                onClick={() => {
                  setIsMenuOpen(false);
                  setIsAiModalOpen(true);
                }}
                className="flex items-center gap-3 text-2xl font-medium text-[#ff0090] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300"
              >
                <MessageSquare size={24} />
                AI Style Guide
              </button>
            </div>

            <div className="mt-auto pt-12 space-y-4">
              {user?.isAdmin && (
                <button
                  onClick={() => {
                    setIsMenuOpen(false);
                    setIsAdminOpen(true);
                  }}
                  data-testid="open-admin-mobile"
                  className="w-full py-4 rounded-2xl bg-[#ff0090] text-white text-xl font-bold flex items-center justify-center gap-3 hover:bg-[#ff33a3] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 shadow-xl shadow-[#ff0090]/20"
                >
                  <Settings size={24} />
                  Admin Dashboard
                </button>
              )}

              {user ? (
                <button 
                  onClick={() => {
                    setIsMenuOpen(false);
                    setIsDashboardOpen(true);
                  }}
                  data-testid="open-account-mobile"
                  className="w-full py-5 rounded-2xl border border-white/10 text-white text-xl font-bold hover:border-[#ff0090] hover:bg-[#ff0090]/5 hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 flex items-center justify-center gap-3"
                >
                  <User size={24} />
                  My Account
                </button>
              ) : (
                <button 
                  onClick={() => {
                    setIsMenuOpen(false);
                    setIsAuthModalOpen(true);
                  }}
                  className="w-full py-5 rounded-2xl border border-white/10 text-white text-xl font-bold hover:border-[#ff0090] hover:bg-[#ff0090]/5 hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 flex items-center justify-center gap-3"
                >
                  <LogOut size={24} className="rotate-180" />
                  Log In / Sign Up
                </button>
              )}
              <button 
                onClick={() => {
                  setIsMenuOpen(false);
                  setBookingStep(1);
                  setIsBookingModalOpen(true);
                }}
                data-testid="open-booking-mobile"
                className="w-full py-5 rounded-2xl bg-[#ff0090] text-white text-xl font-bold hover:bg-[#ff1a9b] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 shadow-xl shadow-[#ff0090]/20 hover:shadow-[#ff0090]/40"
              >
                Book Now
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hero Section */}
      <section className="relative overflow-hidden pt-12 pb-20 lg:pt-32 lg:pb-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="grid lg:grid-cols-2 gap-12 items-center">
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
              className="text-center lg:text-left"
            >
              <span className="inline-block px-4 py-1.5 rounded-full bg-[#ff0090]/10 text-[#ff0090] text-[10px] sm:text-xs font-bold uppercase tracking-widest mb-6">
                Private Home-Based Braider
              </span>
              <h1 className="text-5xl sm:text-6xl lg:text-8xl font-serif font-medium leading-[1] sm:leading-[0.9] tracking-tighter mb-8">
                Black Diamond <br />
                <span className="italic text-[#ff0090]">Braids & Weaves.</span>
              </h1>
              <p className="text-base sm:text-lg text-white/70 max-w-lg mx-auto lg:mx-0 mb-10 leading-relaxed">
                Experience the artistry of professional hair braiding in our private, home-based studio. From classic knotless to intricate cornrows, we celebrate your natural beauty with every stitch.
              </p>
              <div className="flex flex-col sm:flex-row justify-center lg:justify-start gap-4">
                <button 
                  onClick={() => setIsBookingModalOpen(true)}
                  className="px-8 py-4 rounded-full bg-[#ff0090] text-white font-semibold hover:bg-[#ff1a9b] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 shadow-xl shadow-[#ff0090]/20 hover:shadow-[#ff0090]/40"
                >
                  Schedule Appointment
                </button>
                <button 
                  onClick={() => setIsAiModalOpen(true)}
                  className="px-8 py-4 rounded-full border border-white/20 font-semibold hover:border-[#ff0090] hover:bg-[#ff0090]/5 hover:scale-[1.02] active:scale-[0.98] transition-all duration-300"
                >
                  Consult with AI
                </button>
              </div>
            </motion.div>

            <motion.div 
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8, delay: 0.2 }}
              className="relative"
            >
              <div className="aspect-[4/5] rounded-[40px] overflow-hidden shadow-2xl border border-white/10">
                <img 
                  src="https://i.postimg.cc/tRZcGwcz/Image.png" 
                  alt="Braiding Art" 
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="absolute -bottom-6 -left-6 bg-[#151515] p-6 rounded-3xl shadow-xl flex items-center gap-4 border border-white/10">
                <div className="flex -space-x-3">
                  {[1,2,3].map(i => (
                    <img 
                      key={i}
                      src={`https://picsum.photos/seed/user${i}/100/100`} 
                      className="w-10 h-10 rounded-full border-2 border-[#151515] object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ))}
                </div>
                <div>
                  <div className="flex text-[#ff0090] mb-0.5">
                    {[1,2,3,4,5].map(i => <Star key={i} size={12} fill="currentColor" />)}
                  </div>
                  <p className="text-xs font-bold text-white">Happy Clients</p>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
        
        {/* Background Elements */}
        <div className="absolute top-1/2 right-0 -translate-y-1/2 w-96 h-96 bg-[#ff0090]/5 blur-[120px] rounded-full" />
        <div className="absolute bottom-0 left-1/4 w-64 h-64 bg-[#ff0090]/5 blur-[100px] rounded-full" />
      </section>

      {/* Services Section */}
      <section id="services" className="py-24 bg-[#050505]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-16">
            <h2 className="text-4xl font-serif font-medium mb-4">Our Signature Styles</h2>
            <p className="text-white/60">Expertly crafted, long-lasting, and protective.</p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
            {services.map((service) => (
              <motion.div 
                key={service.id}
                whileHover={{ y: -8 }}
                role="button"
                className="group p-8 rounded-[32px] bg-[#151515] border border-white/5 hover:border-[#ff0090]/20 transition-all cursor-pointer"
                onClick={() => {
                  setSelectedService(service);
                  fetch('/api/analytics/event', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ eventName: 'service_card_clicked', metadata: { serviceId: service.id, serviceName: service.name } }),
                  }).catch(() => {});
                  setBookingStep(1);
                  setIsBookingModalOpen(true);
                }}
              >
                <div className="flex justify-between items-start mb-6">
                  <div className="w-12 h-12 rounded-2xl bg-[#ff0090]/10 flex items-center justify-center text-[#ff0090]">
                    <Scissors size={24} />
                  </div>
                  <span className="text-xl font-bold font-serif text-[#ff0090]">
                    {service.price === 0 ? "TBD" : formatPrice(service.price)}
                  </span>
                </div>
                <h3 className="text-xl font-bold mb-2 text-white">{service.name}</h3>
                <p className="text-sm text-white/60 mb-6 line-clamp-2">{service.description}</p>
                <div className="flex items-center gap-4 text-xs font-semibold text-white/40">
                  <span className="flex items-center gap-1.5">
                    <Clock size={14} />
                    {/* FIXED: display hours/minutes instead of raw minutes */}
                    {formatDuration(service.duration)}
                  </span>
                  <span className="px-2 py-1 rounded-md bg-white/5 uppercase tracking-wider">
                    {service.category}
                  </span>
                  {service.hair_included === false && (
                    <span className="px-2 py-1 rounded-md bg-amber-500/10 text-amber-300 uppercase tracking-wider">
                      Bring Hair
                    </span>
                  )}
                  {isCustomStyleService(service) && (
                    <span className="px-2 py-1 rounded-md bg-[#ff0090]/15 text-[#ff0090] border border-[#ff0090]/30 uppercase tracking-wider text-[10px] font-bold">
                      Pre-Approval Required
                    </span>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Booking Modal */}
      <AnimatePresence>
        {isBookingModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={resetBookingForm}
              role="button"
              className="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-pointer"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              data-testid="booking-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Book your session"
              className="relative w-full max-w-2xl bg-[#151515] rounded-[32px] sm:rounded-[40px] shadow-2xl overflow-hidden border border-white/10 max-h-[90vh] flex flex-col"
            >
              <div className="flex flex-col md:flex-row h-full overflow-hidden">
                {/* Sidebar */}
                <div className="hidden md:flex w-1/3 bg-black p-8 flex-col justify-between text-white border-r border-white/5 shrink-0">
                  <div>
                    <h3 className="text-2xl font-serif font-medium mb-8">Book Your Session</h3>
                    <div className="space-y-6">
                      <div className={cn("flex items-center gap-3 transition-opacity", bookingStep >= 1 ? "opacity-100" : "opacity-40")}>
                        <div className="w-8 h-8 rounded-full border border-[#ff0090] flex items-center justify-center text-xs font-bold text-[#ff0090]">1</div>
                        <span className="text-sm font-medium">Select Service</span>
                      </div>
                      <div className={cn("flex items-center gap-3 transition-opacity", bookingStep >= 2 ? "opacity-100" : "opacity-40")}>
                        <div className="w-8 h-8 rounded-full border border-[#ff0090] flex items-center justify-center text-xs font-bold text-[#ff0090]">2</div>
                        <span className="text-sm font-medium">Date & Time</span>
                      </div>
                      <div className={cn("flex items-center gap-3 transition-opacity", bookingStep >= 3 ? "opacity-100" : "opacity-40")}>
                        <div className="w-8 h-8 rounded-full border border-[#ff0090] flex items-center justify-center text-xs font-bold text-[#ff0090]">3</div>
                        <span className="text-sm font-medium">Details</span>
                      </div>
                      {!selectedServiceIsConsultation && (
                        <div className={cn("flex items-center gap-3 transition-opacity", bookingStep >= 4 ? "opacity-100" : "opacity-40")}>
                          <div className="w-8 h-8 rounded-full border border-[#ff0090] flex items-center justify-center text-xs font-bold text-[#ff0090]">4</div>
                          <span className="text-sm font-medium">Secure Payment</span>
                        </div>
                      )}
                    </div>
                  </div>
                  {/* UPDATED: $30 flat deposit + non-refundable notice */}
                  <div className="text-xs text-white/40 leading-relaxed space-y-1">
                    <p>A <strong className="text-white">{DEPOSIT_DISPLAY}</strong> charge is required to secure paid bookings: {DEPOSIT_POLICY_LABEL}. The remaining balance is due at your appointment and may be paid by {BALANCE_PAYMENT_METHODS}.</p>
                    <p className="text-amber-400/60 font-semibold">Deposits are non-refundable under all circumstances.</p>
                  </div>
                </div>

                {/* Content */}
                <div className="flex-1 p-6 sm:p-8 overflow-y-auto bg-[#151515] scrollbar-hide">
                    <button
                    onClick={resetBookingForm}
                    className="absolute top-4 right-4 sm:top-6 sm:right-6 p-2 hover:bg-white/10 rounded-full transition-all duration-300 text-white z-10 hover:rotate-90 hover:scale-110 active:scale-90"
                    aria-label="Close booking modal"
                  >
                    <X size={20} />
                  </button>

                  {bookingStep === 1 && (
                    <div className="space-y-6">
                      <h4 className="text-xl font-bold text-white">Choose a service</h4>
                      <div className="grid gap-3">
                        {services.map(s => (
                          <button
                            key={s.id}
                            onClick={() => {
                              setSelectedService(s);
                              fetch('/api/analytics/event', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ eventName: 'booking_service_selected', metadata: { serviceId: s.id, serviceName: s.name } }),
                              }).catch(() => {});
                            }}
                            data-testid={`booking-service-${s.id}`}
                            className={cn(
                              "w-full p-4 rounded-2xl border text-left transition-all duration-300 hover:scale-[1.01] active:scale-[0.99]",
                              selectedService?.id === s.id
                                ? "border-[#ff0090] bg-[#ff0090]/5 shadow-[0_0_20px_rgba(255,0,144,0.1)]"
                                : "border-white/10 hover:border-[#ff0090]/40 hover:bg-white/5 text-white"
                            )}
                          >
                            <div className="flex justify-between items-center">
                              <span className="font-bold">{s.name}</span>
                              <span className="text-sm font-serif text-[#ff0090]">
                                {s.price === 0 ? "TBD" : formatPrice(s.price)}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-white/50">
                              <span>~{formatDuration(s.duration)}</span>
                              {s.hair_included === false && <span className="text-amber-300">Bring hair</span>}
                              {isCustomStyleService(s) && (
                                <span className="text-amber-400 font-semibold">Message first</span>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>

                      {/* Length + Color options shown once a service is selected */}
                      {selectedService && (
                        <div ref={lengthColorRef} className="space-y-5 pt-2 border-t border-white/10 animate-in fade-in slide-in-from-top-2 duration-300">

                          {/* Pre-approval banner for custom/consultation styles */}
                          {selectedServiceIsCustom && (
                            <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 space-y-3 animate-in fade-in slide-in-from-top-2 duration-300">
                              <div className="flex items-center gap-2">
                                <MessageSquare size={18} className="text-amber-400 shrink-0" />
                                <h5 className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                                  Style Confirmation Required Before Booking
                                </h5>
                              </div>
                              <p className="text-xs text-white/80 leading-relaxed">
                                Custom and unlisted styles must be discussed and approved with the studio prior to requesting an appointment slot. Please text or call us with reference photos so we can verify if your desired look is doable and confirm the estimated time and price.
                              </p>
                              <div className="flex flex-wrap gap-2 pt-1">
                                <a
                                  href="sms:5550100000?body=Hi!%20I'd%20like%20to%20check%20if%20this%20custom%20style%20is%20doable:%20"
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#ff0090] text-white text-xs font-bold hover:bg-[#ff1a9b] transition-all shadow-md"
                                >
                                  <MessageSquare size={14} />
                                  Text Reference Photos
                                </a>
                                <a
                                  href="tel:5550100000"
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 text-white text-xs font-bold hover:bg-white/15 border border-white/10 transition-all"
                                >
                                  <Phone size={14} />
                                  Call (555) 010-0000
                                </a>
                              </div>
                            </div>
                          )}

                          {/* Hair Length — only for applicable styles */}
                          {serviceSupportsHairLength(selectedService) && (
                            <div>
                              <p className="text-xs font-bold uppercase tracking-widest text-white/40 mb-3">Hair Length</p>
                              <div className="grid grid-cols-3 gap-2">
                                {HAIR_LENGTH_OPTIONS.map(len => {
                                  const extraPrice = getHairLengthExtraPriceCents(selectedService, len);
                                  const extraTime = getEffectiveDurationMinutes(selectedService, len) - Number(selectedService?.duration || 0);
                                  return (
                                  <button
                                    key={len}
                                    onClick={() => setSelectedLength(len)}
                                    data-testid={`booking-length-${len.toLowerCase().replace(/\s+/g, '-')}`}
                                    className={cn(
                                      "py-3 px-2 rounded-2xl border text-xs font-bold transition-all duration-200 text-center",
                                      selectedLength === len
                                        ? "bg-[#ff0090] border-[#ff0090] text-white shadow-lg"
                                        : "border-white/10 bg-white/5 text-white/60 hover:border-[#ff0090]/40"
                                    )}
                                  >
                                    {len}
                                    <span className="block text-[10px] opacity-70 mt-0.5">
                                      {len === 'Mid Back'
                                        ? 'Starting price'
                                        : `+${formatPrice(extraPrice)} • +${formatDuration(extraTime)}`}
                                    </span>
                                  </button>
                                  );
                                })}
                              </div>
                              <p className="text-[10px] text-white/30 mt-2 pl-1">
                                {selectedLength
                                  ? `Estimated total: ${formatPrice(effectiveServicePrice)} • Estimated time: ~${formatDuration(effectiveDuration)}`
                                  : 'Choose a hair length to see your exact total and appointment time.'}
                              </p>
                            </div>
                          )}

                          {/* Boho Add-on option for Small/Medium Knotless Braids */}
                          {isBohoOptionAvailable && selectedLength && (
                            <div className="p-4 rounded-2xl border border-[#ff0090]/30 bg-[#ff0090]/5 animate-in fade-in slide-in-from-top-2 duration-300">
                              <div className="flex items-center justify-between gap-3">
                                <div className="flex-1">
                                  <div className="flex items-center gap-2">
                                    <Sparkles size={16} className="text-[#ff0090]" />
                                    <p className="text-xs font-bold text-white uppercase tracking-wider">
                                      Add Boho Curls?
                                    </p>
                                    <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[#ff0090]/20 text-[#ff0090] border border-[#ff0090]/30">
                                      +$20
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-white/60 mt-1 leading-relaxed">
                                    Add curly boho curls to your braids for a goddess boho style. (Braiding hair is provided; please bring your preferred curly hair).
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setAddBoho(!addBoho)}
                                  data-testid="booking-addon-boho"
                                  className={cn(
                                    "px-4 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 shrink-0 flex items-center gap-1.5",
                                    addBoho
                                      ? "bg-[#ff0090] text-white shadow-md shadow-[#ff0090]/30"
                                      : "bg-white/10 hover:bg-white/15 text-white/80 border border-white/10 hover:border-[#ff0090]/40"
                                  )}
                                >
                                  {addBoho ? (
                                    <>
                                      <Check size={14} />
                                      Added (+$20)
                                    </>
                                  ) : (
                                    "+ Add (+$20)"
                                  )}
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Hair Color */}
                          <div>
                            <p className="text-xs font-bold uppercase tracking-widest text-white/40 mb-3">Braiding Hair Color</p>
                            <div className="relative">
                              <select
                                value={selectedColor}
                                onChange={e => {
                                  const nextColor = e.target.value;
                                  setSelectedColor(nextColor);
                                  if (nextColor !== 'MIX') setMixColorDetails('');
                                }}
                                className="w-full p-4 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none text-white appearance-none cursor-pointer pr-10"
                              >
                                {HAIR_COLORS.map(c => (
                                  <option key={c.code} value={c.code}>{c.label}</option>
                                ))}
                              </select>
                              <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-white/40">▼</div>
                            </div>
                            {selectedColor === 'MIX' && (
                              <div className="mt-3">
                                <label className="block text-[10px] font-bold uppercase tracking-widest text-white/40 mb-2">
                                  Mix Color Details
                                </label>
                                <textarea
                                  value={mixColorDetails}
                                  onChange={(e) => setMixColorDetails(e.target.value)}
                                  placeholder="Type the exact mix color you want, for example: 1B with 30 highlights"
                                  className="w-full min-h-[96px] p-4 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none text-white resize-none"
                                />
                                <p className="text-[10px] text-white/30 mt-2 pl-1">
                                  Tell us the exact blend so we can match your look.
                                </p>
                              </div>
                            )}
                          </div>

                          <button
                            onClick={() => setBookingStep(2)}
                            data-testid="booking-continue-service"
                            disabled={serviceSupportsHairLength(selectedService) && !selectedLength}
                            className="w-full py-4 rounded-2xl bg-[#ff0090] text-white font-bold hover:bg-[#ff1a9b] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 flex items-center justify-center gap-2 shadow-lg disabled:opacity-50 disabled:hover:scale-100"
                          >
                            Continue to Date & Time
                            <ArrowLeft size={18} className="rotate-180" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {bookingStep === 2 && (
                    <div className="space-y-6">
                      <div className="flex items-center gap-3">
                        <button 
                          onClick={() => setBookingStep(1)}
                          data-testid="booking-back-to-service"
                          className="p-2 hover:bg-white/10 rounded-full transition-all duration-300 text-white hover:scale-110 active:scale-90"
                        >
                          <ArrowLeft size={20} />
                        </button>
                        <h4 className="text-xl font-bold text-white">Select Date & Time</h4>
                      </div>
                      <div className="flex flex-col gap-6">
                        <div className="w-full">
                          <DatePicker
                            selected={bookingDate}
                            onChange={(date) => setBookingDate(date)}
                            inline
                            renderDayContents={(day, date) => (
                              <span data-testid={date ? `booking-day-${format(date, 'yyyy-MM-dd')}` : undefined}>{day}</span>
                            )}
                            minDate={new Date()}
                            dateFormat="MMMM d, yyyy"
                            showMonthDropdown={false}
                            showYearDropdown={false}
                            dropdownMode="select"
                            filterDate={(date) => {
                              const day = date.getDay();
                              const dayConfig = settings?.business_hours?.[day];
                              return dayConfig ? dayConfig.active : true;
                            }}
                            calendarClassName="w-full"
                          />
                        </div>
                        
                        {bookingDate && (
                          <div className="space-y-4 animate-in fade-in slide-in-from-top-2 duration-300">
                            <p className="text-xs font-bold text-white/40 uppercase tracking-widest">Available Times</p>
                            <div className="rounded-2xl border border-white/5 bg-black/20 px-4 py-3 text-xs text-white/50">
                              Times must fit the full <span className="font-semibold text-white">~{formatDuration(effectiveDuration)}</span> appointment plus studio buffer.
                              If a later booking or blocked slot starts before that window ends, that earlier start time will also be unavailable.
                            </div>
                            <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                              {timeSlots.map(time => {
                                // Use parseSlotToDate helper — avoids locale-dependent string parsing
                                const slotStart = parseSlotToDate(bookingDate, time).getTime();
                                const slotEnd = slotStart + (effectiveDuration + bufferMinutes) * 60 * 1000;

                                const isBooked = bookedSlots.some(bs => {
                                  const bsStart = new Date(bs.booking_date).getTime();
                                  const bsEnd = bsStart + (Number(bs.duration) + bufferMinutes) * 60 * 1000;
                                  return (
                                    (slotStart < bsEnd && slotEnd > bsStart)
                                  );
                                });

                                return (
                                  <button
                                    key={time}
                                    disabled={isBooked}
                                    onClick={() => setSelectedTime(time)}
                                    data-testid={`booking-time-${format(parseSlotToDate(bookingDate, time), 'HH-mm')}`}
                                    className={cn(
                                      "py-3 px-2 rounded-2xl border text-[10px] sm:text-xs font-bold transition-all duration-300 hover:scale-[1.05] active:scale-[0.95]",
                                      selectedTime === time
                                        ? "bg-[#ff0090] border-[#ff0090] text-white shadow-lg shadow-[#ff0090]/20 scale-105"
                                        : isBooked 
                                          ? "border-white/5 bg-white/5 text-white/10 cursor-not-allowed"
                                          : "border-white/5 bg-white/5 text-white/60 hover:border-[#ff0090]/40 hover:bg-white/10"
                                    )}
                                  >
                                    {time}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                      <button 
                        disabled={!bookingDate || !selectedTime}
                        onClick={() => setBookingStep(3)}
                        data-testid="booking-continue-date"
                        className="w-full py-4 rounded-2xl bg-[#ff0090] text-white font-bold hover:bg-[#ff1a9b] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 disabled:opacity-50 mt-4 shadow-lg shadow-[#ff0090]/20 hover:shadow-[#ff0090]/40"
                      >
                        Continue
                      </button>
                    </div>
                  )}

                  {bookingStep === 3 && (
                    <div className="space-y-6">
                      <div className="flex items-center gap-3">
                        <button 
                          onClick={() => setBookingStep(2)}
                          data-testid="booking-back-to-date"
                          className="p-2 hover:bg-white/10 rounded-full transition-all duration-300 text-white hover:scale-110 active:scale-90"
                        >
                          <ArrowLeft size={20} />
                        </button>
                        <h4 className="text-xl font-bold text-white">Your Details</h4>
                      </div>
                      <div className="space-y-4">
                        <div>
                          <label className="text-xs font-bold uppercase tracking-wider text-white/40 mb-1.5 block">Full Name</label>
                          <input
                            type="text"
                            value={customerName}
                            onChange={(e) => setCustomerName(e.target.value)}
                            data-testid="booking-name"
                            className="w-full p-4 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none transition-all text-white"
                            placeholder="Jane Doe"
                            autoComplete="name"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-bold uppercase tracking-wider text-white/40 mb-1.5 block">Email Address</label>
                          <input
                            type="email"
                            value={customerEmail}
                            onChange={(e) => setCustomerEmail(e.target.value)}
                            data-testid="booking-email"
                            className="w-full p-4 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none transition-all text-white"
                            placeholder="jane@example.com"
                            autoComplete="email"
                          />
                        </div>
                        {/* ADDED: Phone number field */}
                        <div>
                          <label className="text-xs font-bold uppercase tracking-wider text-white/40 mb-1.5 block">Phone Number</label>
                          <input
                            type="tel"
                            value={customerPhone}
                            onChange={(e) => setCustomerPhone(e.target.value)}
                            data-testid="booking-phone"
                            className="w-full p-4 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none transition-all text-white"
                            placeholder="(404) 555-0123"
                            autoComplete="tel"
                          />
                          <p className="text-[10px] text-white/30 mt-1 pl-1">We may text you for appointment details or confirmation.</p>
                        </div>
                      </div>

                      {(selectedService?.prep_instructions || selectedService?.hair_included === false || isBohoStyle) && (
                        <div className="p-4 rounded-2xl bg-[#ff0090]/8 border border-[#ff0090]/20 space-y-1.5">
                          <p className="text-xs font-bold text-[#ff0090] uppercase tracking-widest">Service Prep</p>
                          <p className="text-sm text-white/75 leading-relaxed">
                            {selectedService?.prep_instructions || (
                              <>
                                We provide the braiding hair only. <span className="font-semibold text-white">Boho curly hair is not provided</span>,
                                so please bring your preferred boho hair to your appointment.
                              </>
                            )}
                          </p>
                        </div>
                      )}

                      <div className="p-4 rounded-2xl bg-amber-500/5 border border-amber-500/20 space-y-2">
                        <p className="text-xs font-bold text-amber-400 uppercase tracking-widest">Before You Arrive</p>
                        <ul className="text-xs text-white/60 space-y-1.5 list-none">
                          <li className="flex items-start gap-2">
                            <span className="text-amber-400 shrink-0">⏱</span>
                            <span><strong className="text-white">15-min grace period:</strong> After 15 minutes late, your appointment may be cancelled and your deposit forfeited.</span>
                          </li>
                        </ul>
                      </div>
                      
                      <div className="p-6 rounded-3xl bg-[#ff0090]/5 border border-[#ff0090]/10 space-y-4">
                        <div className="flex items-start gap-3 text-xs text-white/70">
                          <div className="w-5 h-5 rounded-full bg-[#ff0090]/20 flex items-center justify-center shrink-0 mt-0.5">
                            <MapPin size={12} className="text-[#ff0090]" />
                          </div>
                          <p>
                            <span className="font-bold text-white">Location Note:</span> This is a private, home-based studio. The full address and arrival instructions will be sent in your confirmation email.
                          </p>
                        </div>
                        <div className="pt-2 border-t border-white/5">
                          {!selectedServiceIsConsultation ? (
                            <>
                              <div className="flex justify-between items-center mb-2">
                                <span className="text-sm font-medium text-white">Total Service Price</span>
                                <span className="font-bold text-white text-base">{formatPrice(effectiveServicePrice)}</span>
                              </div>
                              {serviceSupportsHairLength(selectedService) && (
                                <div className="flex justify-between items-center text-xs text-white/55 mb-1.5">
                                  <span>Length: {selectedLength}</span>
                                  <span>
                                    {selectedLengthExtraPrice > 0
                                      ? `+${formatPrice(selectedLengthExtraPrice)}`
                                      : 'Included'}
                                  </span>
                                </div>
                              )}
                              {bohoExtraPrice > 0 && (
                                <div className="flex justify-between items-center text-xs text-pink-300 mb-1.5 font-medium">
                                  <span className="flex items-center gap-1.5">
                                    <Sparkles size={12} className="text-[#ff0090]" />
                                    Boho Curls Add-on
                                  </span>
                                  <span>+{formatPrice(bohoExtraPrice)}</span>
                                </div>
                              )}
                              <div className="flex justify-between items-center text-[#ff0090] pt-2 border-t border-white/5 mt-2">
                                <span className="text-sm font-bold">Deposit Due Today</span>
                                <span className="font-bold text-lg">{DEPOSIT_DISPLAY}</span>
                              </div>
                              <p className="text-[10px] text-white/40 mt-0.5">{DEPOSIT_POLICY_LABEL} (non-refundable)</p>
                              
                              <div className="flex justify-between items-center text-xs text-white/80 pt-2 border-t border-white/5 mt-2">
                                <span className="font-semibold">Remaining Balance Due at Service</span>
                                <span className="font-bold text-emerald-400 text-sm">{formatPrice(balanceDueCents)}</span>
                              </div>
                              <p className="text-[10px] text-white/40 mt-0.5">Payable upon arrival via {BALANCE_PAYMENT_METHODS}.</p>
                            </>
                          ) : (
                            <div className="flex justify-between items-center py-1">
                              <span className="text-sm font-bold text-[#ff0090]">Custom Style</span>
                              <span className="text-xs text-amber-300 font-semibold uppercase tracking-wider">Price TBD / Consultation</span>
                            </div>
                          )}
                        </div>

                        {/* Custom Style Pre-Approval & Mandatory Confirmation */}
                        {selectedServiceIsCustom && (
                          <div className="space-y-3 pt-2 border-t border-white/10">
                            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                              <div className="flex items-center gap-2 text-amber-300 font-bold text-xs uppercase tracking-wider">
                                <AlertTriangle size={15} className="shrink-0" />
                                <span>Must Confirm With Studio First</span>
                              </div>
                              <p className="text-xs text-white/80 leading-relaxed">
                                Before booking a custom style, you must text or call the studio at <a href="tel:5550100000" className="text-amber-300 underline font-semibold">(555) 010-0000</a> with photos of what you're looking to get so we can confirm it is doable and quote your style.
                              </p>
                            </div>

                            <div>
                              <label className="text-xs font-bold uppercase tracking-wider text-white/50 mb-1.5 block">
                                Style Description / Reference Details <span className="text-white/30 text-[10px] lowercase font-normal">(optional)</span>
                              </label>
                              <textarea
                                value={customStyleNotes}
                                onChange={(e) => setCustomStyleNotes(e.target.value)}
                                data-testid="booking-custom-style-notes"
                                rows={2}
                                className="w-full p-3 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none transition-all text-xs text-white resize-none placeholder:text-white/30"
                                placeholder="e.g. 4 stitch braids with zigzag design, sent photos via text"
                              />
                            </div>

                            <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-black/40 border border-amber-500/30 hover:border-amber-500/50 cursor-pointer transition-colors">
                              <input
                                type="checkbox"
                                checked={customStyleConfirmed}
                                onChange={(e) => setCustomStyleConfirmed(e.target.checked)}
                                data-testid="booking-custom-style-confirmed"
                                className="mt-0.5 h-4 w-4 rounded border-amber-500/40 bg-black accent-[#ff0090] shrink-0"
                              />
                              <span className="text-xs text-white/85 leading-relaxed">
                                I confirm that I have messaged or contacted Black Diamond Braids at <strong className="text-amber-300">(555) 010-0000</strong> with photos of what I want to get, and confirmed that this style is doable.
                              </span>
                            </label>
                          </div>
                        )}
                      </div>
                      {/* ADDED: Non-refundable deposit disclaimer — clearly shown before payment */}
                      {!selectedServiceIsConsultation && (
                        <>
                          <div className="flex items-start gap-2 pt-2 border-t border-white/5">
                            <Shield size={14} className="text-amber-400 shrink-0 mt-0.5" />
                            <p className="text-[11px] text-amber-400/80 leading-relaxed">
                              <span className="font-bold text-amber-400">Deposit Policy:</span> The {DEPOSIT_POLICY_LABEL} ({DEPOSIT_DISPLAY} charged today) is{' '}
                              <span className="font-bold">non-refundable under all circumstances</span>. By proceeding, you acknowledge and agree
                              to this policy. Please ensure your selected date and time are correct before booking.
                              The remaining balance is due at your appointment and may be paid by {BALANCE_PAYMENT_METHODS}.
                            </p>
                          </div>
                          <label className="flex items-start gap-3 p-3 rounded-2xl bg-black/40 border border-white/10 cursor-pointer hover:border-[#ff0090]/40 transition-colors">
                            <input
                              type="checkbox"
                              checked={depositPolicyAccepted}
                              onChange={(e) => setDepositPolicyAccepted(e.target.checked)}
                              data-testid="booking-deposit-policy"
                              className="mt-0.5 h-4 w-4 rounded border-white/20 bg-black accent-[#ff0090] shrink-0"
                            />
                            <span className="text-xs text-white/75 leading-relaxed">
                              I have read and agree to the non-refundable deposit policy.
                            </span>
                          </label>
                        </>
                      )}

                      {/* ADDED: Inline booking error display */}
                    {bookingError && (
                      <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm font-medium">
                        {bookingError}
                      </div>
                    )}

                    <button
                      onClick={handleBooking}
                      disabled={
                        isBookingLoading ||
                        !customerName.trim() ||
                        !customerEmail.trim() ||
                        !customerPhone.trim() ||
                        (!selectedServiceIsConsultation && !depositPolicyAccepted) ||
                        (selectedServiceIsCustom && !customStyleConfirmed)
                      }
                      data-testid="booking-submit"
                        className="w-full py-4 rounded-2xl bg-[#ff0090] text-white font-bold hover:bg-[#ff1a9b] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg hover:shadow-[#ff0090]/40"
                      >
                        {isBookingLoading ? (
                          <>
                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            Processing...
                          </>
                        ) : (
                          selectedServiceIsConsultation ? 'Request Consultation' : 'Pay Deposit & Book'
                        )}
                      </button>
                    </div>
                  )}

                  {bookingStep === 4 && checkoutClientSecret && checkoutSessionId && (
                    <div className="space-y-5">
                      <div className="flex items-center gap-3">
                        <button
                          onClick={() => {
                            setCheckoutClientSecret(null);
                            setCheckoutSessionId(null);
                            setBookingStep(3);
                          }}
                          data-testid="booking-back-to-details"
                          className="p-2 hover:bg-white/10 rounded-full transition-all duration-300 text-white hover:scale-110 active:scale-90"
                          disabled={isCheckoutConfirming}
                        >
                          <ArrowLeft size={20} />
                        </button>
                        <div>
                          <h4 className="text-xl font-bold text-white">Secure Payment</h4>
                          <p className="text-xs text-white/45 mt-1">Pay your deposit without leaving Black Diamond Braids.</p>
                        </div>
                      </div>

                      <div className="rounded-2xl border border-white/10 bg-black/25 p-4 text-xs text-white/55">
                        Stripe securely handles your card details. We never store payment card information on our servers.
                      </div>

                      {bookingError && (
                        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm font-medium space-y-3">
                          <p>{bookingError}</p>
                          {checkoutSessionId && (
                            <button
                              type="button"
                              onClick={() => handleEmbeddedCheckoutComplete()}
                              disabled={isCheckoutConfirming}
                              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-pink-500 to-rose-500 text-white font-semibold text-xs tracking-wider uppercase hover:opacity-95 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-pink-500/20"
                            >
                              {isCheckoutConfirming ? (
                                <>
                                  <div className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                                  Verifying Booking Status...
                                </>
                              ) : (
                                'Verify Booking Status'
                              )}
                            </button>
                          )}
                        </div>
                      )}

                      {stripePromise ? (
                        <div className="rounded-2xl bg-white p-2 sm:p-4">
                          <EmbeddedCheckoutProvider
                            stripe={stripePromise}
                            options={{
                              clientSecret: checkoutClientSecret,
                              onComplete: handleEmbeddedCheckoutComplete,
                            }}
                          >
                            <EmbeddedCheckout />
                          </EmbeddedCheckoutProvider>
                        </div>
                      ) : (
                        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm font-medium">
                          Stripe checkout is not configured. Please contact the studio.
                        </div>
                      )}

                      {isCheckoutConfirming && (
                        <div className="flex items-center justify-center gap-2 text-sm text-white/60">
                          <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                          Confirming your booking...
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* AI Modal */}
      <AnimatePresence>
        {isAiModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsAiModalOpen(false)}
              role="button"
              className="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-pointer"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-xl bg-[#151515] rounded-[40px] shadow-2xl overflow-hidden p-8 border border-white/10 max-h-[90vh] overflow-y-auto scrollbar-hide"
            >
              <button 
                onClick={() => setIsAiModalOpen(false)}
                className="absolute top-6 right-6 p-2 hover:bg-white/10 rounded-full transition-all duration-300 text-white z-10 hover:rotate-90 hover:scale-110 active:scale-90"
              >
                <X size={20} />
              </button>

              <div className="flex items-center gap-3 mb-8">
                <div className="w-12 h-12 rounded-2xl bg-[#ff0090] flex items-center justify-center text-white">
                  <MessageSquare size={24} />
                </div>
                <div>
                  <h3 className="text-xl font-bold text-white">AI Style Consultant</h3>
                  <p className="text-xs text-white/50">Ask anything about styles or maintenance</p>
                </div>
              </div>

              <div className="space-y-6">
                <div className="max-h-[300px] overflow-y-auto space-y-4 mb-6">
                  {aiResponse ? (
                    <div className="p-6 rounded-3xl bg-black border border-white/5 prose prose-invert prose-sm max-w-none">
                      <Markdown>{aiResponse}</Markdown>
                    </div>
                  ) : (
                    <p className="text-center text-white/40 py-12 italic">
                      "I'm looking for a style that lasts 6 weeks and is good for the gym..."
                    </p>
                  )}
                </div>

                <div className="relative">
                  <textarea 
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="Describe your hair type or the look you want..."
                    className="w-full p-4 pr-16 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none transition-all resize-none h-24 text-white"
                  />
                  <button 
                    onClick={askAi}
                    disabled={isAiLoading || !aiPrompt}
                    className="absolute bottom-4 right-4 p-3 rounded-xl bg-[#ff0090] text-white hover:bg-[#ff1a9b] hover:scale-[1.05] active:scale-[0.95] transition-all duration-300 disabled:opacity-50 shadow-lg hover:shadow-[#ff0090]/40"
                  >
                    {isAiLoading ? (
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <ChevronRight size={20} />
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Testimonials Section */}
      <section className="py-24 bg-[#050505] border-y border-white/5">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6 mb-14">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#ff0090]/10 text-[#ff0090] text-[10px] sm:text-xs font-bold uppercase tracking-widest mb-5">
                What Clients Say
              </span>
              <h2 className="text-4xl sm:text-5xl font-serif font-medium mb-4">Real Words From Real Clients</h2>
              <p className="text-white/60 leading-relaxed">
                A few kind words from clients we’re proud to serve.
              </p>
            </div>
            <a
              href="https://share.google/pAb7PmMZubbsdE29Q"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-full border border-[#ff0090]/30 text-[#ff0090] font-bold hover:bg-[#ff0090]/10 transition-all duration-300"
            >
              Open Google Reviews
              <ArrowRight size={16} />
            </a>
          </div>

          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
            {[
              {
                name: 'Tanya M.',
                rating: 5,
                text: 'My braids came out neat, full, and exactly how I wanted them. The whole experience felt professional and comfortable.',
                label: 'Quick turnaround',
              },
              {
                name: 'Jasmine R.',
                rating: 5,
                text: 'I appreciated the attention to detail and the communication before my appointment. I left feeling beautiful and confident.',
                label: 'Great communication',
              },
              {
                name: 'Monique S.',
                rating: 5,
                text: 'The style lasted and the service was amazing. I will definitely be booking again and recommending her to friends.',
                label: 'Long-lasting results',
              },
            ].map((review, index) => (
              <motion.article
                key={review.name}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ delay: index * 0.08 }}
                className="p-6 rounded-[28px] bg-[#151515] border border-white/5 flex flex-col gap-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="font-bold text-white">{review.name}</h3>
                    <p className="text-xs text-white/35">{review.label}</p>
                  </div>
                  <div className="flex text-[#ff0090] shrink-0">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Star key={i} size={14} fill={i <= review.rating ? 'currentColor' : 'none'} />
                    ))}
                  </div>
                </div>
                <p className="text-sm leading-relaxed text-white/70">
                  {review.text}
                </p>
              </motion.article>
            ))}
          </div>
        </div>
      </section>

      {/* Gallery Section */}
      <section id="gallery" className="py-24 bg-[#0a0a0a]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row justify-between items-end mb-16 gap-6">
              <div className="max-w-xl">
                <h2 className="text-4xl sm:text-5xl font-serif font-medium mb-6">Our Portfolio</h2>
                <p className="text-white/60 leading-relaxed">
                  Take a look at some of our recent transformations. Each style is customized to our client's unique features and hair health.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-4 sm:gap-8">
                <a 
                  href="https://www.instagram.com/blackdiamondbraidss/" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-[#ff0090] font-bold hover:underline"
                >
                  <Instagram size={20} />
                  Instagram
                </a>
                <a 
                  href="https://tiktok.com/@blackdiamondbraids" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-[#ff0090] font-bold hover:underline"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
                    <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
                  </svg>
                  TikTok
                </a>
              </div>
            </div>

          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
            {gallery.map((item, i) => (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="group relative aspect-[3/4] rounded-3xl overflow-hidden border border-white/10"
              >
                <img 
                  src={item.image_url} 
                  alt={item.title}
                  className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                  referrerPolicy="no-referrer"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-end p-6">
                  <p className="text-white font-bold text-sm">{item.title}</p>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* About Section */}
      <section id="about" className="py-24 bg-[#050505] overflow-hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid lg:grid-cols-2 gap-16 items-center">
            {/* Badge uses pb-10 pr-10 on the wrapper to reserve space for the absolutely-positioned badge on desktop,
                and switches to a stacked layout on mobile to avoid viewport overflow */}
            <div className="relative pb-10 pr-10 lg:pb-10 lg:pr-10 max-sm:pb-0 max-sm:pr-0">
              <div className="aspect-square rounded-[40px] overflow-hidden border border-white/10">
                <img
                  src="https://i.postimg.cc/m26WyC0D/In_her_Creative_Director_Bag_New_work_on_(1).jpg"
                  alt="About Black Diamond"
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              {/* Desktop: absolute badge; Mobile: inline block below image */}
              <div className="hidden sm:flex absolute bottom-0 right-0 w-40 h-40 bg-[#ff0090] rounded-[32px] p-6 flex-col justify-center text-white shadow-2xl">
                <span className="text-4xl font-serif font-bold mb-1">9+</span>
                <span className="text-xs font-bold uppercase tracking-widest opacity-80">Years of Experience</span>
              </div>
              <div className="sm:hidden mt-4 inline-flex items-center gap-3 bg-[#ff0090] rounded-2xl px-5 py-3 text-white shadow-xl">
                <span className="text-2xl font-serif font-bold">9+</span>
                <span className="text-xs font-bold uppercase tracking-widest opacity-90">Years Experience</span>
              </div>
            </div>

            <div>
              <span className="text-[#ff0090] font-bold uppercase tracking-widest text-xs mb-6 block">Our Story</span>
              <h2 className="text-4xl sm:text-5xl font-serif font-medium mb-8 leading-tight">
                Crafting Beauty with <br />
                <span className="italic">Precision & Passion.</span>
              </h2>
              <div className="space-y-6 text-white/70 leading-relaxed">
                <p>
                  At Black Diamond Braids & Weaves, we believe that your hair is your crown. Founded with a vision to provide premium, professional hair services to the Marietta community, we specialize in protective styles that don't just look amazing but also promote healthy hair growth.
                </p>
                <p>
                  Our private, home-based studio offers a comfortable and intimate setting where artistry meets excellence. This personalized environment allows for a focused, one-on-one experience, ensuring that every braid, every stitch, and every weave is executed with meticulous attention to detail.
                </p>
                <div className="grid grid-cols-2 gap-8 pt-6">
                  <div>
                    <h4 className="text-white font-bold mb-2">Quality First</h4>
                    <p className="text-sm">We use only the finest products and techniques to ensure longevity and hair health.</p>
                  </div>
                  <div>
                    <h4 className="text-white font-bold mb-2">Expert Stylists</h4>
                    <p className="text-sm">Our team is continuously trained in the latest trends and traditional techniques.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-black text-white py-20 border-t border-white/5">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid gap-12 mb-16 md:grid-cols-2 lg:grid-cols-[minmax(0,1.7fr)_minmax(220px,1fr)_minmax(170px,0.8fr)]">
            <div className="md:col-span-2 lg:col-span-1">
              <button 
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                className="flex items-center gap-2 mb-6 cursor-pointer group hover:scale-[1.02] active:scale-[0.98] transition-all duration-300"
              >
                <div className="w-10 h-10 bg-[#ff0090] rounded-full flex items-center justify-center transition-transform group-hover:scale-110">
                  <Scissors className="text-white w-5 h-5" />
                </div>
                <span className="text-2xl font-serif font-bold text-white">Black Diamond</span>
              </button>
              <p className="text-white/60 max-w-md leading-relaxed">
                Premium hair braiding and weaves in Marietta, GA. Dedicated to providing high-quality, professional services that protect your hair and enhance your natural beauty.
              </p>
            </div>
            <div>
              <h4 className="font-bold mb-6 text-[#ff0090]">Contact</h4>
              <ul className="space-y-4 text-sm text-white/60">
                <li>
                  <a href="tel:5550100000" className="flex items-center gap-3 hover:text-white transition-colors">
                    <Phone size={16} />
                    (555) 010-0000
                  </a>
                </li>
                <li>
                  <a 
                    href="https://www.google.com/maps/search/?api=1&query=123+Example+St+Marietta+GA+30067" 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="flex items-start gap-3 hover:text-white transition-colors"
                  >
                    <MapPin size={16} className="mt-1 shrink-0" />
                    <span>
                      123 Example St, Marietta, GA 30067<br />
                      <span className="text-[10px] text-[#ff0090] font-bold uppercase">Private Home-Based Studio</span>
                    </span>
                  </a>
                </li>
                <li>
                  <a 
                    href="https://www.instagram.com/blackdiamondbraidss" 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="flex items-center gap-3 hover:text-white transition-colors"
                  >
                    <Instagram size={16} />
                    @blackdiamondbraidss
                  </a>
                </li>
                <li>
                  <a 
                    href="https://www.tiktok.com/@blackdiamondbraids" 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="flex items-center gap-3 hover:text-white transition-colors"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
                      <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
                    </svg>
                    @blackdiamondbraids
                  </a>
                </li>
              </ul>
            </div>
            <div>
              <h4 className="font-bold mb-6 text-[#ff0090]">Hours</h4>
              {/* Dynamic hours from admin settings */}
              <ul className="space-y-2 text-sm text-white/60 max-w-[190px]">
                {settings.business_hours ? (
                  ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((day, idx) => {
                    const cfg = settings.business_hours[idx];
                    if (!cfg) return null;
                    const fmt = (t: string) => {
                      const [h, m] = t.split(':').map(Number);
                      const period = h >= 12 ? 'pm' : 'am';
                      const h12 = h % 12 || 12;
                      return m === 0 ? `${h12}${period}` : `${h12}:${String(m).padStart(2,'0')}${period}`;
                    };
                    return (
                      <li key={day} className="grid grid-cols-[2.75rem_1fr] items-center gap-3">
                        <span className={cn("font-medium", cfg.active ? "text-white/70" : "text-white/20")}>{day}</span>
                        <span className={cn("text-right whitespace-nowrap", cfg.active ? "" : "italic text-white/20")}>
                          {cfg.active ? `${fmt(cfg.start)} – ${fmt(cfg.end)}` : 'Closed'}
                        </span>
                      </li>
                    );
                  })
                ) : (
                  <li>Mon – Sat: 9am – 8pm</li>
                )}
              </ul>
            </div>
          </div>
          <div className="pt-8 border-t border-white/10 flex flex-col md:flex-row justify-between items-center gap-4 text-xs text-white/40">
            <p>© 2026 Black Diamond Braids & Weaves. All rights reserved.</p>
            <div className="flex gap-8">
              <button
                onClick={() => setIsPrivacyModalOpen(true)}
                className="hover:text-white transition-colors"
              >
                Privacy Policy
              </button>
            </div>
          </div>
        </div>
      </footer>
      {/* Auth Modal */}
      <AnimatePresence>
        {isAuthModalOpen && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsAuthModalOpen(false)}
              role="button"
              className="absolute inset-0 bg-black/80 backdrop-blur-md cursor-pointer"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-md bg-[#151515] rounded-[40px] p-10 border border-white/10 shadow-2xl"
            >
              <button 
                onClick={() => setIsAuthModalOpen(false)}
                className="absolute top-6 right-6 p-2 hover:bg-white/10 rounded-full transition-all duration-300 text-white z-10 hover:rotate-90 hover:scale-110 active:scale-90"
              >
                <X size={20} />
              </button>

              <div className="text-center mb-10">
                <div className="w-16 h-16 bg-[#ff0090]/10 rounded-2xl flex items-center justify-center mx-auto mb-6">
                  <User size={32} className="text-[#ff0090]" />
                </div>
                <h3 className="text-2xl font-serif font-medium mb-2">Welcome Back</h3>
                <p className="text-white/40 text-sm">Log in to manage your appointments</p>
              </div>

              <div className="space-y-6">
                <div className="flex justify-center">
                  <div
                    id="google-login-btn"
                    ref={googleButtonRef}
                    className="w-full max-w-[360px] min-h-[44px] flex justify-center"
                  />
                </div>
                
                <div className="relative">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-white/5"></div>
                  </div>
                  <div className="relative flex justify-center text-xs uppercase tracking-widest">
                    <span className="bg-[#151515] px-4 text-white/20">or magic link</span>
                  </div>
                </div>

                <form onSubmit={handleMagicLink} className="space-y-4">
                  <div className="relative">
                    <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-white/20" size={18} />
                    <input 
                      type="email" 
                      required
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      placeholder="Enter your email"
                      autoComplete="email"
                      className="w-full p-4 pl-12 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none transition-all text-white"
                    />
                  </div>
                  <button 
                    type="submit"
                    disabled={isAuthLoading}
                    className="w-full py-4 rounded-2xl bg-[#ff0090] text-white font-bold hover:bg-[#ff1a9b] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg hover:shadow-[#ff0090]/40"
                  >
                    {isAuthLoading ? (
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        Send Magic Link
                        <ArrowRight size={18} />
                      </>
                    )}
                  </button>
                  {authMessage && (
                    <p className={cn(
                      "text-center text-xs font-medium animate-in fade-in slide-in-from-top-1 px-4 py-2.5 rounded-xl",
                      authMessage.toLowerCase().includes('sent') || authMessage.toLowerCase().includes('check')
                        ? "bg-emerald-500/10 text-emerald-400"
                        : "bg-red-500/10 text-red-400"
                    )}>
                      {authMessage}
                    </p>
                  )}
                </form>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Dashboard Modal */}
      <AnimatePresence>
        {isDashboardOpen && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsDashboardOpen(false)}
              role="button"
              className="absolute inset-0 bg-black/80 backdrop-blur-md cursor-pointer"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              data-testid="account-modal"
              className="relative w-full max-w-4xl bg-[#151515] rounded-[40px] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            >
              <div className="p-8 border-b border-white/5 flex justify-between items-center bg-black/20">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-[#ff0090]/10 flex items-center justify-center">
                    <User className="text-[#ff0090]" size={24} />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-white">{user?.name || user?.email}</h3>
                    <p className="text-xs text-white/40">Manage your appointments</p>
                    {user?.isAdmin && (
                      <button 
                        onClick={() => {
                          setIsDashboardOpen(false);
                          setIsAdminOpen(true);
                        }}
                        className="mt-2 text-[#ff0090] text-[10px] font-bold uppercase tracking-widest hover:underline flex items-center gap-1"
                      >
                        <Settings size={10} />
                        Admin Dashboard
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <button 
                    onClick={handleLogout}
                    className="flex items-center gap-2 px-4 py-2 rounded-full border border-white/10 text-xs font-bold hover:bg-red-500/10 hover:text-red-500 hover:border-red-500/20 hover:scale-[1.05] active:scale-[0.95] transition-all duration-300"
                  >
                    <LogOut size={14} />
                    Logout
                  </button>
                  <button 
                    onClick={() => setIsDashboardOpen(false)}
                    className="p-2 hover:bg-white/10 rounded-full transition-all duration-300 text-white hover:rotate-90 hover:scale-110 active:scale-90"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-8 scrollbar-hide">
                <h4 className="text-lg font-bold mb-6 flex items-center gap-2">
                  <Calendar size={20} className="text-[#ff0090]" />
                  Upcoming Appointments
                </h4>

                {upcomingBookings.length > 0 ? (
                  <div className="grid gap-4">
                    {upcomingBookings.map(booking => (
                      <div 
                        key={booking.id}
                        data-testid="account-booking-card"
                        className="p-6 rounded-3xl bg-black/40 border border-white/5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6"
                      >
                        <div className="flex items-center gap-6">
                          <div className="w-14 h-14 rounded-2xl bg-[#ff0090]/5 flex items-center justify-center text-[#ff0090] shrink-0">
                            <Scissors size={28} />
                          </div>
                          <div>
                            <h5 className="font-bold text-white text-lg">{booking.service_name}</h5>
                            <div className="flex flex-wrap gap-4 mt-1">
                              <span className="flex items-center gap-1.5 text-xs text-white/40">
                                <Calendar size={12} />
                                {new Date(booking.booking_date).toLocaleString('en-US', { 
                                  month: 'short', 
                                  day: 'numeric', 
                                  hour: 'numeric', 
                                  minute: '2-digit' 
                                })}
                              </span>
                              <span className="flex items-center gap-1.5 text-xs text-white/40">
                                <Clock size={12} />
                                {/* FIXED: human-readable duration in user dashboard */}
                                {(() => {
                                  const h = Math.floor(booking.duration / 60);
                                  const m = booking.duration % 60;
                                  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
                                })()}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-4 w-full sm:w-auto">
                          <span className={cn(
                            "px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest",
                            booking.status === 'confirmed' ? "bg-emerald-500/10 text-emerald-500" :
                            booking.status === 'cancelled' ? "bg-red-500/10 text-red-500" :
                            "bg-amber-500/10 text-amber-500"
                          )} data-testid="account-booking-status">
                            {booking.status}
                          </span>
                          {(booking.status === 'confirmed' || booking.status === 'pending') && (
                            <>
                              {booking.manage_url && (
                                <a
                                  href={booking.manage_url}
                                  className="px-4 py-2 rounded-xl border border-[#ff0090]/30 text-xs font-bold text-[#ff0090] hover:bg-[#ff0090]/10 transition-all duration-300"
                                >
                                  Manage
                                </a>
                              )}
                              <button 
                                onClick={() => cancelBooking(booking.id)}
                                className="px-4 py-2 rounded-xl border border-white/10 text-xs font-bold hover:bg-red-500/10 hover:text-red-500 hover:border-red-500/20 hover:scale-[1.05] active:scale-[0.95] transition-all duration-300 ml-auto sm:ml-0"
                              >
                                Cancel
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-20 border-2 border-dashed border-white/5 rounded-[40px]">
                    <div className="w-16 h-16 bg-white/5 rounded-full flex items-center justify-center mx-auto mb-6">
                      <Calendar size={32} className="text-white/20" />
                    </div>
                    <p className="text-white/40 font-medium">No upcoming appointments</p>
                    <button 
                      onClick={() => {
                        setIsDashboardOpen(false);
                        setIsBookingModalOpen(true);
                      }}
                      className="mt-6 text-[#ff0090] font-bold hover:underline hover:scale-[1.05] active:scale-[0.95] transition-all duration-300 inline-block"
                    >
                      Book your first session
                    </button>
                  </div>
                )}

                {bookingHistory.length > 0 && (
                  <div className="mt-10">
                    <h4 className="text-lg font-bold mb-6 flex items-center gap-2">
                      <Clock size={20} className="text-white/40" />
                      Past & Closed Appointments
                    </h4>
                    <div className="grid gap-4">
                      {bookingHistory.map(booking => (
                        <div
                          key={booking.id}
                          data-testid="account-booking-history-card"
                          className="p-6 rounded-3xl bg-black/20 border border-white/5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6"
                        >
                          <div className="flex items-center gap-6">
                            <div className="w-14 h-14 rounded-2xl bg-white/5 flex items-center justify-center text-white/30 shrink-0">
                              <Scissors size={28} />
                            </div>
                            <div>
                              <h5 className="font-bold text-white text-lg">{booking.service_name}</h5>
                              <div className="flex flex-wrap gap-4 mt-1">
                                <span className="flex items-center gap-1.5 text-xs text-white/40">
                                  <Calendar size={12} />
                                  {new Date(booking.booking_date).toLocaleString('en-US', {
                                    month: 'short',
                                    day: 'numeric',
                                    year: 'numeric',
                                    hour: 'numeric',
                                    minute: '2-digit'
                                  })}
                                </span>
                                <span className="flex items-center gap-1.5 text-xs text-white/40">
                                  <Clock size={12} />
                                  {(() => {
                                    const h = Math.floor(booking.duration / 60);
                                    const m = booking.duration % 60;
                                    return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
                                  })()}
                                </span>
                              </div>
                            </div>
                          </div>
                          <span className={cn(
                            "px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest",
                            booking.status === 'completed'
                              ? "bg-white/10 text-white/60"
                              : booking.status === 'cancelled'
                                ? "bg-red-500/10 text-red-500"
                                : "bg-white/10 text-white/50"
                          )} data-testid="account-booking-history-status">
                            {booking.status === 'confirmed' || booking.status === 'pending' ? 'past' : booking.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isAdminOpen && (
          <AdminPanel 
            isOpen={isAdminOpen} 
            onClose={() => setIsAdminOpen(false)} 
            onRefreshData={() => {
              fetchServices();
              fetchGallery();
              fetchSettings();
            }}
          />
        )}
      </AnimatePresence>

      {/* Privacy Policy Modal */}
      <AnimatePresence>
        {isPrivacyModalOpen && (
          <div className="fixed inset-0 z-[130] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsPrivacyModalOpen(false)}
              className="absolute inset-0 bg-black/80 backdrop-blur-md cursor-pointer"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-lg bg-[#151515] rounded-[32px] border border-white/10 shadow-2xl overflow-hidden max-h-[85vh] flex flex-col"
            >
              <div className="p-8 border-b border-white/5 flex justify-between items-center">
                <div className="flex items-center gap-3">
                  <Shield size={20} className="text-[#ff0090]" />
                  <h3 className="text-xl font-bold text-white">Privacy Policy</h3>
                </div>
                <button
                  onClick={() => setIsPrivacyModalOpen(false)}
                  className="p-2 hover:bg-white/10 rounded-full transition-all text-white hover:rotate-90 hover:scale-110 active:scale-90"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="p-8 overflow-y-auto space-y-5 text-sm text-white/60 leading-relaxed scrollbar-hide">
                <p>
                  At <strong className="text-white">Black Diamond Braids & Weaves</strong>, your privacy is important to us. This policy explains what information we collect and how we use it.
                </p>
                <div>
                  <h4 className="text-white font-bold mb-2">Information We Collect</h4>
                  <ul className="space-y-1 list-disc list-inside">
                    <li>Name and email address (for booking appointments)</li>
                    <li>Payment information (processed securely by Stripe — we never store your card details)</li>
                    <li>Appointment history (to manage your bookings)</li>
                  </ul>
                </div>
                <div>
                  <h4 className="text-white font-bold mb-2">How We Use Your Information</h4>
                  <ul className="space-y-1 list-disc list-inside">
                    <li>To confirm and manage your appointments</li>
                    <li>To send booking confirmations and reminders by email</li>
                    <li>To process deposits securely via Stripe</li>
                  </ul>
                </div>
                <div>
                  <h4 className="text-white font-bold mb-2">We Do Not</h4>
                  <ul className="space-y-1 list-disc list-inside">
                    <li>Sell or share your data with third parties</li>
                    <li>Store payment card details on our servers</li>
                    <li>Send unsolicited marketing emails</li>
                  </ul>
                </div>
                <div>
                  <h4 className="text-white font-bold mb-2">Contact</h4>
                  <p>For privacy questions, call us at <strong className="text-white">(555) 010-0000</strong> or visit our studio at 123 Example St, Marietta, GA 30067.</p>
                </div>
                <p className="text-white/30 text-xs">Last updated: March 2026</p>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Manage Booking Modal */}
      <AnimatePresence>
        {isManageModalOpen && manageBooking && (
          <div className="fixed inset-0 z-[115] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsManageModalOpen(false)}
              className="absolute inset-0 bg-black/80 backdrop-blur-md cursor-pointer"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              role="dialog"
              aria-modal="true"
              aria-label="Manage appointment"
              className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#151515] rounded-[32px] border border-white/10 shadow-2xl"
            >
              <div className="p-8 border-b border-white/5 flex justify-between items-start">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-[#ff0090] mb-2">Manage Appointment</p>
                  <h3 className="text-2xl font-serif font-medium text-white">{manageBooking.service_name}</h3>
                </div>
                <button
                  onClick={() => setIsManageModalOpen(false)}
                  className="p-2 hover:bg-white/10 rounded-full transition-all text-white"
                  aria-label="Close manage appointment modal"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="p-8 space-y-5">
                <div className="rounded-2xl bg-black/30 border border-white/10 p-4 space-y-2 text-sm text-white/70">
                  <p><span className="text-white font-bold">Date:</span> {new Date(manageBooking.booking_date).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET</p>
                  <p><span className="text-white font-bold">Status:</span> {manageBooking.status}</p>
                  {manageBooking.hair_length && <p><span className="text-white font-bold">Length:</span> {manageBooking.hair_length}</p>}
                  {manageBooking.hair_color && <p><span className="text-white font-bold">Color:</span> {manageBooking.hair_color}</p>}
                  <p><span className="text-white font-bold">Deposit:</span> {manageBooking.deposit_policy}</p>
                  {manageBooking.balance_due_cents > 0 && <p><span className="text-white font-bold">Estimated balance:</span> {formatPrice(manageBooking.balance_due_cents)} due at appointment via {BALANCE_PAYMENT_METHODS}</p>}
                </div>
                {manageBooking.prep_instructions_snapshot && (
                  <div className="rounded-2xl bg-amber-500/5 border border-amber-500/20 p-4 text-sm text-white/70">
                    <p className="text-xs font-bold uppercase tracking-widest text-amber-400 mb-2">Prep</p>
                    <p>
                      {manageBooking.prep_instructions_snapshot
                        .replace(/\s*Arrive washed, detangled, and stretched\.?/gi, '')
                        .trim()}
                    </p>
                  </div>
                )}
                <div className="grid gap-3">
                  <a
                    href={`https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(manageBooking.service_name)}&dates=${encodeURIComponent(format(new Date(manageBooking.booking_date), "yyyyMMdd'T'HHmmss"))}/${encodeURIComponent(format(new Date(new Date(manageBooking.booking_date).getTime() + manageBooking.duration * 60000), "yyyyMMdd'T'HHmmss"))}`}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full py-3 rounded-2xl bg-[#ff0090] text-white text-center font-bold hover:bg-[#ff1a9b] transition-all"
                  >
                    Add to Calendar
                  </a>
                  {manageBooking.status !== 'cancelled' && manageBooking.status !== 'completed' && manageBooking.booking_type === 'appointment' && (
                    <div className="rounded-2xl border border-white/10 bg-black/20 p-4 space-y-3">
                      <div>
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-bold uppercase tracking-widest text-white/40">Reschedule Appointment</p>
                          {(manageBooking.reschedule_count || 0) > 0 && (
                            <span className="text-[10px] font-bold text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-full">
                              Rescheduled (1 of 1 used)
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-white/50 mt-1">
                          Clients are permitted <strong>one courtesy reschedule</strong> up to <strong>48 hours</strong> before the appointment. If you have already used your grace reschedule, you must forfeit your deposit and book a new appointment.
                        </p>
                      </div>

                      {(manageBooking.reschedule_count || 0) >= 1 ? (
                        <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-3.5 space-y-2 text-xs text-amber-300">
                          <p className="font-semibold text-amber-200">Grace Reschedule Used</p>
                          <p className="text-white/70">
                            This appointment has already been rescheduled once. Per salon policy, clients are allowed one grace reschedule per deposit. Further changes require forfeiting the deposit and booking a new appointment.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setIsManageModalOpen(false);
                              setIsBookingModalOpen(true);
                            }}
                            className="w-full mt-2 py-2.5 rounded-xl bg-[#ff0090] text-white font-bold hover:bg-[#ff1a9b] transition-all text-xs"
                          >
                            Book New Appointment
                          </button>
                        </div>
                      ) : (
                        <>
                          <DatePicker
                            selected={manageRescheduleDate}
                            onChange={(date) => {
                              setManageRescheduleDate(date);
                              setManageRescheduleTime(null);
                              setManageRescheduleError('');
                            }}
                            minDate={new Date()}
                            dateFormat="MMMM d, yyyy"
                            placeholderText="Choose a new date"
                            filterDate={(date) => {
                              const dayConfig = settings?.business_hours?.[date.getDay()];
                              return dayConfig ? dayConfig.active : true;
                            }}
                            className="w-full rounded-xl bg-black border border-white/10 px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090]"
                          />
                          {manageRescheduleDate && (
                            <div className="grid grid-cols-3 gap-2">
                              {manageTimeSlots.map((time) => {
                                const slotStart = parseSlotToDate(manageRescheduleDate, time).getTime();
                                const slotEnd = slotStart + (Number(manageBooking.duration) + bufferMinutes) * 60 * 1000;
                                const isBooked = bookedSlots.some((slot) => {
                                  if (Number(slot.id) === Number(manageBooking.id)) return false;
                                  const existingStart = new Date(slot.booking_date).getTime();
                                  const existingEnd = existingStart + (Number(slot.duration) + bufferMinutes) * 60 * 1000;
                                  return slotStart < existingEnd && slotEnd > existingStart;
                                });

                                return (
                                  <button
                                    key={time}
                                    type="button"
                                    disabled={isBooked}
                                    onClick={() => {
                                      setManageRescheduleTime(time);
                                      setManageRescheduleError('');
                                    }}
                                    className={cn(
                                      "py-2 px-2 rounded-xl border text-[11px] font-bold transition-all",
                                      manageRescheduleTime === time
                                        ? "bg-[#ff0090] border-[#ff0090] text-white"
                                        : isBooked
                                          ? "border-white/5 bg-white/5 text-white/20 cursor-not-allowed"
                                          : "border-white/10 bg-white/5 text-white/70 hover:border-[#ff0090]/50"
                                    )}
                                  >
                                    {time}
                                  </button>
                                );
                              })}
                              {manageTimeSlots.length === 0 && (
                                <p className="col-span-3 rounded-xl bg-white/5 p-3 text-xs text-white/50">No available online times for this date.</p>
                              )}
                            </div>
                          )}
                          {manageRescheduleError && (
                            <p className="rounded-xl bg-red-500/10 border border-red-500/20 px-3 py-2 text-xs text-red-300">{manageRescheduleError}</p>
                          )}
                          <button
                            type="button"
                            onClick={rescheduleManagedBooking}
                            disabled={isManageRescheduling || !manageRescheduleDate || !manageRescheduleTime}
                            className="w-full py-3 rounded-2xl border border-[#ff0090]/40 text-[#ff0090] font-bold hover:bg-[#ff0090]/10 transition-all disabled:opacity-40"
                          >
                            {isManageRescheduling ? 'Rescheduling...' : 'Reschedule Appointment'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {manageBooking.status !== 'cancelled' && manageBooking.status !== 'completed' && (
                    <button
                      onClick={cancelManagedBooking}
                      className="w-full py-3 rounded-2xl border border-red-500/30 text-red-400 font-bold hover:bg-red-500/10 transition-all"
                    >
                      Cancel Appointment
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Success Modal */}
      <AnimatePresence>
        {showSuccessModal && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowSuccessModal(false)}
              role="button"
              className="absolute inset-0 bg-black/80 backdrop-blur-md cursor-pointer"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              data-testid="booking-success-modal"
              className="relative w-full max-w-md bg-[#151515] rounded-[40px] p-10 text-center border border-white/10 shadow-2xl"
            >
              <div className="w-20 h-20 bg-emerald-500/20 rounded-full flex items-center justify-center mx-auto mb-8">
                <CheckCircle2 size={40} className="text-emerald-500" />
              </div>
              <h3 className="text-3xl font-serif font-medium mb-4">
                {successMode === 'requested' ? 'Request Received!' : 'Booking Confirmed!'}
              </h3>
              <p className="text-white/60 mb-8 leading-relaxed">
                {successMode === 'requested'
                  ? "We've received your consultation request! If you haven't already messaged photos of your desired style to (555) 010-0000, please do so now so we can verify feasibility and confirm your slot."
                  : `Your deposit was received: ${DEPOSIT_POLICY_LABEL} (${DEPOSIT_DISPLAY} charged today). Your appointment is confirmed, deposits are non-refundable, and the remaining balance may be paid by ${BALANCE_PAYMENT_METHODS}.`}
              </p>
              {successBooking && (
                <div className="mb-6 rounded-2xl bg-black/30 border border-white/10 p-4 text-left text-sm text-white/70 space-y-2">
                  <p><span className="text-white font-bold">Service:</span> {successBooking.serviceName}</p>
                  <p><span className="text-white font-bold">Time:</span> {new Date(successBooking.date).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET</p>
                  {successBooking.hasBoho && (
                    <p className="text-pink-300"><span className="text-white font-bold">Add-on:</span> Boho Curls (+$20.00)</p>
                  )}
                  {typeof successBooking.balanceDueCents === 'number' && successBooking.balanceDueCents > 0 ? (
                    <p>
                      <span className="text-white font-bold">Remaining balance:</span>{' '}
                      <span className="text-[#ff0090] font-bold">{formatCurrencyCents(successBooking.balanceDueCents)}</span> (due at appointment via {BALANCE_PAYMENT_METHODS})
                    </p>
                  ) : (
                    <p><span className="text-white font-bold">Remaining balance:</span> Due at appointment via {BALANCE_PAYMENT_METHODS}.</p>
                  )}
                  <p><span className="text-white font-bold">Arrival:</span> Please arrive on time and ready for your appointment.</p>
                </div>
              )}
              {successBooking?.manageToken && (
                <a
                  href={`/manage?token=${successBooking.manageToken}`}
                  className="block w-full py-4 rounded-2xl border border-[#ff0090]/40 text-[#ff0090] font-bold hover:bg-[#ff0090]/10 transition-all duration-300 mb-3"
                >
                  Manage Appointment
                </a>
              )}
              <button 
                onClick={() => setShowSuccessModal(false)}
                className="w-full py-4 rounded-2xl bg-[#ff0090] text-white font-bold hover:bg-[#ff1a9b] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 shadow-lg shadow-[#ff0090]/20 hover:shadow-[#ff0090]/40"
              >
                Great, thanks!
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
