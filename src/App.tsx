import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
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
  Camera, 
  CheckCircle2,
  Menu,
  Instagram,
  Phone,
  MapPin,
  User,
  LogOut,
  Mail,
  ArrowRight,
  ArrowLeft,
  Settings
} from 'lucide-react';
import DatePicker from 'react-datepicker';
import "react-datepicker/dist/react-datepicker.css";
import { format } from 'date-fns';
import { getStyleAdvice } from './services/geminiService';
import Markdown from 'react-markdown';
import { io } from 'socket.io-client';

const socket = io();

interface Service {
  id: number;
  name: string;
  description: string;
  price: number;
  duration: number;
  category: string;
}

export default function App() {
  const [services, setServices] = useState<Service[]>([]);
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [bookingDate, setBookingDate] = useState<Date | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [bookingStep, setBookingStep] = useState(1);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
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

  // Auth & Data Fetching
  const fetchUser = async () => {
    try {
      const res = await fetch('/api/auth/me');
      if (res.ok) {
        const data = await res.json();
        const isAdmin = data.isAdmin || (data.email && data.email.toLowerCase() === 'owner@example.com');
        setUser({ ...data, isAdmin });
        console.log('User fetched:', { ...data, isAdmin });
      }
    } catch (err) {
      console.error('Error fetching user:', err);
    }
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

  const fetchGallery = async () => {
    const res = await fetch('/api/gallery');
    if (res.ok) setGallery(await res.json());
  };

  const fetchSettings = async () => {
    const res = await fetch('/api/settings');
    if (res.ok) setSettings(await res.json());
  };

  useEffect(() => {
    fetchUser();
    fetchBookedSlots();
    fetchServices();
    fetchGallery();
    fetchSettings();
  }, []);

  useEffect(() => {
    if (user) fetchMyBookings();
  }, [user]);

  useEffect(() => {
    socket.on('booking:updated', () => {
      fetchBookedSlots();
      if (user) fetchMyBookings();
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

  // Check for success URL parameters
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    const direct = params.get('direct');
    const token = params.get('token');

    if (token) {
      // Magic link verification handled by backend redirect, but we can check if we're logged in now
      fetchUser();
      window.history.replaceState({}, '', window.location.pathname);
    }

    if (direct === 'true') {
      setShowSuccessModal(true);
      window.history.replaceState({}, '', window.location.pathname);
    } else if (sessionId) {
      fetch(`/api/booking-confirm?session_id=${sessionId}`)
        .then(res => res.json())
        .then(data => {
          if (data.success) {
            setShowSuccessModal(true);
            fetchBookedSlots();
            if (user) fetchMyBookings();
          }
          window.history.replaceState({}, '', window.location.pathname);
        });
    }
  }, [user]);

  // Google Login Init
  useEffect(() => {
    if (isAuthModalOpen && (window as any).google) {
      (window as any).google.accounts.id.initialize({
        client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID,
        callback: handleGoogleLogin
      });
      (window as any).google.accounts.id.renderButton(
        document.getElementById("google-login-btn"),
        { theme: "outline", size: "large", width: "100%" }
      );
    }
  }, [isAuthModalOpen]);

  const handleGoogleLogin = async (response: any) => {
    try {
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: response.credential })
      });
      if (res.ok) {
        const data = await res.json();
        const isAdmin = data.user.isAdmin || (data.user.email && data.user.email.toLowerCase() === 'owner@example.com');
        setUser({ ...data.user, isAdmin });
        setIsAuthModalOpen(false);
      }
    } catch (err) {
      alert("Google login failed");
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
    if (!confirm("Are you sure you want to cancel this appointment?")) return;
    try {
      const res = await fetch('/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: id })
      });
      if (res.ok) {
        fetchMyBookings();
        fetchBookedSlots();
      }
    } catch (err) {}
  };

  // Body scroll lock
  useEffect(() => {
    if (isBookingModalOpen || isAiModalOpen || isMenuOpen || showSuccessModal || isAuthModalOpen || isDashboardOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isBookingModalOpen, isAiModalOpen, isMenuOpen, showSuccessModal]);

  useEffect(() => {
    fetch('/api/services')
      .then(res => res.json())
      .then(data => setServices(data));
  }, []);

  const [isBookingLoading, setIsBookingLoading] = useState(false);

  const handleBooking = async () => {
    if (!selectedService || !bookingDate || !customerName || !customerEmail || !selectedTime) return;
    
    setIsBookingLoading(true);
    try {
      // Create a clean ISO string for the backend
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
          customerName,
          customerEmail,
          date: isoDate,
          userId: user?.id || null
        }),
      });

      const data = await response.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        alert('Booking Error: ' + (data.error || 'Could not initiate payment. Please check if Stripe keys are configured in the Secrets panel.'));
      }
    } catch (err) {
      console.error('Booking error:', err);
      alert('Network Error: Could not connect to the server.');
    } finally {
      setIsBookingLoading(false);
    }
  };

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

  const timeSlots = useMemo(() => {
    if (!bookingDate || !settings.business_hours) {
      return [
        '09:00 AM', '10:00 AM', '11:00 AM', '12:00 PM', 
        '01:00 PM', '02:00 PM', '03:00 PM', '04:00 PM', 
        '05:00 PM', '06:00 PM', '07:00 PM', '08:00 PM'
      ];
    }
    
    const dayOfWeek = bookingDate.getDay();
    const dayConfig = settings.business_hours[dayOfWeek];
    
    if (!dayConfig || !dayConfig.active) return [];
    
    const slots = [];
    const [startH, startM] = dayConfig.start.split(':').map(Number);
    const [endH, endM] = dayConfig.end.split(':').map(Number);
    
    let current = new Date();
    current.setHours(startH, startM, 0, 0);
    
    const end = new Date();
    end.setHours(endH, endM, 0, 0);
    
    while (current < end) {
      slots.push(current.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }));
      current.setHours(current.getHours() + 1);
    }
    return slots;
  }, [bookingDate, settings]);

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
              
              {user && (user.isAdmin || user.email?.toLowerCase() === 'owner@example.com') && (
                <button 
                  onClick={() => setIsAdminOpen(true)}
                  className="hidden lg:flex items-center gap-2 px-4 py-2 rounded-full bg-[#ff0090] text-white text-sm font-bold hover:bg-[#ff33a3] hover:scale-[1.05] active:scale-[0.95] transition-all duration-300 shadow-lg shadow-[#ff0090]/20"
                >
                  <Settings size={16} />
                  Admin
                </button>
              )}
              
              {user ? (
                <button 
                  onClick={() => setIsDashboardOpen(true)}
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
              {user && (user.isAdmin || user.email?.toLowerCase() === 'owner@example.com') && (
                <button 
                  onClick={() => {
                    setIsMenuOpen(false);
                    setIsAdminOpen(true);
                  }}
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
                Black-Owned & Women-Owned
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
                  src="https://picsum.photos/seed/braids1/800/1000" 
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
                  <p className="text-xs font-bold text-white">500+ Happy Clients</p>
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
                  setBookingStep(1);
                  setIsBookingModalOpen(true);
                }}
              >
                <div className="flex justify-between items-start mb-6">
                  <div className="w-12 h-12 rounded-2xl bg-[#ff0090]/10 flex items-center justify-center text-[#ff0090]">
                    <Scissors size={24} />
                  </div>
                  <span className="text-xl font-bold font-serif text-[#ff0090]">
                    {service.price === 0 ? "TBD" : `$${service.price / 100}`}
                  </span>
                </div>
                <h3 className="text-xl font-bold mb-2 text-white">{service.name}</h3>
                <p className="text-sm text-white/60 mb-6 line-clamp-2">{service.description}</p>
                <div className="flex items-center gap-4 text-xs font-semibold text-white/40">
                  <span className="flex items-center gap-1.5">
                    <Clock size={14} />
                    {service.duration} mins
                  </span>
                  <span className="px-2 py-1 rounded-md bg-white/5 uppercase tracking-wider">
                    {service.category}
                  </span>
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
              onClick={() => setIsBookingModalOpen(false)}
              role="button"
              className="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-pointer"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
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
                    </div>
                  </div>
                  <div className="text-xs text-white/40 leading-relaxed">
                    A 20% deposit is required to secure your booking. The remaining balance is due at the time of service.
                  </div>
                </div>

                {/* Content */}
                <div className="flex-1 p-6 sm:p-8 overflow-y-auto bg-[#151515] scrollbar-hide">
                  <button 
                    onClick={() => setIsBookingModalOpen(false)}
                    className="absolute top-4 right-4 sm:top-6 sm:right-6 p-2 hover:bg-white/10 rounded-full transition-all duration-300 text-white z-10 hover:rotate-90 hover:scale-110 active:scale-90"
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
                              setBookingStep(2);
                            }}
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
                                {s.price === 0 ? "TBD" : `$${s.price / 100}`}
                              </span>
                            </div>
                            <p className="text-xs text-white/50 mt-1">{s.duration} mins</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {bookingStep === 2 && (
                    <div className="space-y-6">
                      <div className="flex items-center gap-3">
                        <button 
                          onClick={() => setBookingStep(1)}
                          className="p-2 hover:bg-white/10 rounded-full transition-all duration-300 text-white hover:scale-110 active:scale-90"
                        >
                          <ArrowLeft size={20} />
                        </button>
                        <h4 className="text-xl font-bold text-white">Select Date & Time</h4>
                      </div>
                      <div className="flex flex-col gap-6">
                        <div className="flex justify-center scale-90 sm:scale-100 origin-top">
                          <DatePicker
                            selected={bookingDate}
                            onChange={(date) => setBookingDate(date)}
                            inline
                            minDate={new Date()}
                            dateFormat="MMMM d, yyyy"
                            showMonthDropdown={false}
                            showYearDropdown={false}
                            dropdownMode="select"
                          />
                        </div>
                        
                        {bookingDate && (
                          <div className="space-y-4 animate-in fade-in slide-in-from-top-2 duration-300">
                            <p className="text-xs font-bold text-white/40 uppercase tracking-widest">Available Times</p>
                            <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                              {timeSlots.map(time => {
                                // Check for duration-based overlap
                                const slotStart = new Date(`${format(bookingDate, 'yyyy-MM-dd')} ${time.replace(' AM', ':00 AM').replace(' PM', ':00 PM')}`).getTime();
                                const slotEnd = slotStart + (selectedService?.duration || 60) * 60 * 1000;
                                
                                const isBooked = bookedSlots.some(bs => {
                                  const bsStart = new Date(bs.booking_date).getTime();
                                  const bsEnd = bsStart + bs.duration * 60 * 1000;
                                  return (
                                    (slotStart < bsEnd && slotEnd > bsStart)
                                  );
                                });

                                return (
                                  <button
                                    key={time}
                                    disabled={isBooked}
                                    onClick={() => setSelectedTime(time)}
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
                            className="w-full p-4 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none transition-all text-white"
                            placeholder="Jane Doe"
                          />
                        </div>
                        <div>
                          <label className="text-xs font-bold uppercase tracking-wider text-white/40 mb-1.5 block">Email Address</label>
                          <input 
                            type="email" 
                            value={customerEmail}
                            onChange={(e) => setCustomerEmail(e.target.value)}
                            className="w-full p-4 rounded-2xl bg-black border border-white/10 focus:border-[#ff0090] outline-none transition-all text-white"
                            placeholder="jane@example.com"
                          />
                        </div>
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
                          {selectedService!.price > 0 ? (
                            <>
                              <div className="flex justify-between items-center mb-2">
                                <span className="text-sm font-medium text-white">Service Total</span>
                                <span className="font-bold text-white">${selectedService!.price / 100}</span>
                              </div>
                              <div className="flex justify-between items-center text-[#ff0090]">
                                <span className="text-sm font-bold">Deposit Due Now (20%)</span>
                                <span className="font-bold">${(selectedService!.price * 0.2) / 100}</span>
                              </div>
                            </>
                          ) : (
                            <div className="flex justify-between items-center py-2">
                              <span className="text-sm font-bold text-[#ff0090]">Price To Be Determined</span>
                              <span className="text-xs text-white/40 italic">After Consultation</span>
                            </div>
                          )}
                        </div>
                      </div>

                      <button 
                        onClick={handleBooking}
                        disabled={isBookingLoading}
                        className="w-full py-4 rounded-2xl bg-[#ff0090] text-white font-bold hover:bg-[#ff1a9b] hover:scale-[1.02] active:scale-[0.98] transition-all duration-300 disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg hover:shadow-[#ff0090]/40"
                      >
                        {isBookingLoading ? (
                          <>
                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            Processing...
                          </>
                        ) : (
                          selectedService?.price === 0 ? 'Request Consultation & Book' : 'Pay Deposit & Book'
                        )}
                      </button>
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

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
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
            <div className="relative">
              <div className="aspect-square rounded-[40px] overflow-hidden border border-white/10">
                <img 
                  src="https://i.postimg.cc/m26WyC0D/In-her-Creative-Director-Bag-New-work-on-(1).jpg" 
                  alt="About Black Diamond" 
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="absolute -bottom-8 -right-8 w-48 h-48 bg-[#ff0090] rounded-[32px] p-8 flex flex-col justify-center text-white shadow-2xl">
                <span className="text-4xl font-serif font-bold mb-1">6+</span>
                <span className="text-xs font-bold uppercase tracking-widest opacity-80">Years of Experience</span>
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
          <div className="grid md:grid-cols-4 gap-12 mb-16">
            <div className="col-span-2">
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
              <ul className="space-y-4 text-sm text-white/60">
                <li>Mon - Sun: 8am - 10pm</li>
                <li>Open 7 Days a Week</li>
              </ul>
            </div>
          </div>
          <div className="pt-8 border-t border-white/10 flex flex-col md:flex-row justify-between items-center gap-4 text-xs text-white/40">
            <p>© 2026 Black Diamond Braids & Weaves. All rights reserved.</p>
            <div className="flex gap-8">
              <a 
                href="#top"
                onClick={(e) => {
                  e.preventDefault();
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                  alert("Privacy Policy: Your privacy is important to us. We only collect information necessary to provide our services and do not share your data with third parties.");
                }}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Privacy Policy
              </a>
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
                <div id="google-login-btn" className="w-full"></div>
                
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
                    <p className="text-center text-xs font-medium text-[#ff0090] animate-in fade-in slide-in-from-top-1">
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
                    {(user?.isAdmin || (user?.email && user.email.toLowerCase() === 'owner@example.com')) && (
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

                {myBookings.length > 0 ? (
                  <div className="grid gap-4">
                    {myBookings.map(booking => (
                      <div 
                        key={booking.id}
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
                                {booking.duration} mins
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
                          )}>
                            {booking.status}
                          </span>
                          {booking.status === 'confirmed' && (
                            <button 
                              onClick={() => cancelBooking(booking.id)}
                              className="px-4 py-2 rounded-xl border border-white/10 text-xs font-bold hover:bg-red-500/10 hover:text-red-500 hover:border-red-500/20 hover:scale-[1.05] active:scale-[0.95] transition-all duration-300 ml-auto sm:ml-0"
                            >
                              Cancel
                            </button>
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
                    <p className="text-white/40 font-medium">No appointments found</p>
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
              className="relative w-full max-w-md bg-[#151515] rounded-[40px] p-10 text-center border border-white/10 shadow-2xl"
            >
              <div className="w-20 h-20 bg-emerald-500/20 rounded-full flex items-center justify-center mx-auto mb-8">
                <CheckCircle2 size={40} className="text-emerald-500" />
              </div>
              <h3 className="text-3xl font-serif font-medium mb-4">Booking Confirmed!</h3>
              <p className="text-white/60 mb-8 leading-relaxed">
                Thank you for choosing Black Diamond Braids. We've received your request and will contact you shortly with the final details.
              </p>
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
