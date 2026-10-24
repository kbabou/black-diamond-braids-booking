import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, 
  Plus, 
  Trash2, 
  Edit2, 
  Save, 
  Calendar, 
  Clock, 
  DollarSign, 
  Image as ImageIcon, 
  Scissors, 
  Settings as SettingsIcon,
  Check,
  AlertCircle,
  ChevronRight,
  ChevronDown,
  Star
} from 'lucide-react';
import { cn } from '../lib/utils';
import { getHairLengthPricing } from '../shared/bookingRules';
import { io } from 'socket.io-client';

const socket = io();

interface AdminPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onRefreshData: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ isOpen, onClose, onRefreshData }) => {
  const [activeTab, setActiveTab] = useState<'bookings' | 'services' | 'payments' | 'analytics' | 'gallery' | 'settings'>('bookings');
  const [bookings, setBookings] = useState<any[]>([]);
  const [services, setServices] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [analyticsSummary, setAnalyticsSummary] = useState<any>(null);
  const [gallery, setGallery] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>({});
  const [localBusinessHours, setLocalBusinessHours] = useState<any>(null);
  const [localGoogleReviewUrl, setLocalGoogleReviewUrl] = useState<string>('');
  const [sendingReviewId, setSendingReviewId] = useState<number | null>(null);
  const [reviewActionFeedback, setReviewActionFeedback] = useState<{ id: number; message: string; success: boolean } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editingService, setEditingService] = useState<any>(null);
  const [newService, setNewService] = useState<any>({ name: '', description: '', price: 0, duration: 60, category: 'Braids', hair_included: true, prep_instructions: '', image_url: '' });
  const [newGalleryItem, setNewGalleryItem] = useState<any>({ title: '', image_url: '', category: 'Braids' });
  const [extendingBookingId, setExtendingBookingId] = useState<number | null>(null);
  const [reschedulingBookingId, setReschedulingBookingId] = useState<number | null>(null);
  const [rescheduleDraft, setRescheduleDraft] = useState({ date: '', time: '09:00' });
  const [blockedSlots, setBlockedSlots] = useState<any[]>([]);
  const [newBlock, setNewBlock] = useState({ date: '', time: '09:00', duration: 60, label: '' });

  useEffect(() => {
    if (isOpen) {
      fetchData();
    }
  }, [isOpen]);

  useEffect(() => {
    socket.on('booking:updated', fetchData);
    socket.on('services:updated', fetchData);
    socket.on('gallery:updated', fetchData);
    socket.on('settings:updated', fetchData);

    return () => {
      socket.off('booking:updated');
      socket.off('services:updated');
      socket.off('gallery:updated');
      socket.off('settings:updated');
    };
  }, []);

  const fetchData = async () => {
    setIsLoading(true);
    try {
      const [bRes, sRes, gRes, stRes, pRes, aRes] = await Promise.all([
        fetch('/api/admin/bookings'),
        fetch('/api/services'),
        fetch('/api/gallery'),
        fetch('/api/settings'),
        fetch('/api/admin/payments'),
        fetch('/api/admin/analytics/summary')
      ]);
      
      if (bRes.ok) setBookings(await bRes.json());
      if (sRes.ok) setServices(await sRes.json());
      if (gRes.ok) setGallery(await gRes.json());
      if (pRes.ok) setPayments(await pRes.json());
      if (aRes.ok) setAnalyticsSummary(await aRes.json());
      if (stRes.ok) {
        const data = await stRes.json();
        setSettings(data);
        if (data.business_hours) {
          setLocalBusinessHours(data.business_hours);
        }
        setLocalGoogleReviewUrl(data.google_review_url || 'https://share.google/pAb7PmMZubbsdE29Q');
      }
      // Fetch blocked slots
      const blRes = await fetch('/api/admin/blocked-slots');
      if (blRes.ok) setBlockedSlots(await blRes.json());
    } catch (err) {
      console.error("Failed to fetch admin data", err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleUpdateBookingStatus = async (id: number, status: string) => {
    try {
      const res = await fetch(`/api/admin/bookings/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      if (res.ok) {
        fetchData();
      } else {
        const data = await res.json().catch(() => ({ error: 'Failed to update booking' }));
        alert(data.error || 'Failed to update booking');
      }
    } catch (err) {
      alert("Failed to update booking");
    }
  };

  const handleSendReviewRequest = async (bookingId: number) => {
    setSendingReviewId(bookingId);
    setReviewActionFeedback(null);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/send-review-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (res.ok) {
        setReviewActionFeedback({ id: bookingId, message: 'Review email sent!', success: true });
        fetchData();
        setTimeout(() => setReviewActionFeedback(null), 4000);
      } else {
        setReviewActionFeedback({ id: bookingId, message: data.error || 'Failed to send', success: false });
      }
    } catch (err) {
      setReviewActionFeedback({ id: bookingId, message: 'Network error sending review request', success: false });
    } finally {
      setSendingReviewId(null);
    }
  };

  const handleExtendBooking = async (id: number, extraMinutes: number) => {
    try {
      const res = await fetch(`/api/admin/bookings/${id}/extend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extraMinutes })
      });
      if (res.ok) {
        setExtendingBookingId(null);
        fetchData();
      } else {
        const data = await res.json().catch(() => ({ error: 'Failed' }));
        alert(data.error || 'Failed to extend booking');
      }
    } catch (err) {
      alert("Failed to extend booking time");
    }
  };

  const startRescheduleBooking = (booking: any) => {
    const bookingDate = new Date(booking.booking_date);
    const date = bookingDate.toISOString().slice(0, 10);
    const time = bookingDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
    setReschedulingBookingId(booking.id);
    setRescheduleDraft({ date, time });
  };

  const handleRescheduleBooking = async (id: number) => {
    if (!rescheduleDraft.date || !rescheduleDraft.time) {
      alert('Please select a new date and time.');
      return;
    }

    try {
      const nextDate = new Date(`${rescheduleDraft.date}T${rescheduleDraft.time}:00`);
      const res = await fetch(`/api/admin/bookings/${id}/reschedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: nextDate.toISOString() })
      });
      if (res.ok) {
        setReschedulingBookingId(null);
        setRescheduleDraft({ date: '', time: '09:00' });
        fetchData();
      } else {
        const data = await res.json().catch(() => ({ error: 'Failed to reschedule booking' }));
        alert(data.error || 'Failed to reschedule booking');
      }
    } catch (err) {
      alert("Failed to reschedule booking");
    }
  };

  const handleAddService = async () => {
    try {
      const payload: any = {
        ...newService,
        price: Math.round(Number(newService.price) * 100),
      };
      if (newService.has_length_pricing && Number.isFinite(Number(newService.waist_price)) && Number.isFinite(Number(newService.butt_price))) {
        payload.waist_price = Math.round(Number(newService.waist_price) * 100);
        payload.butt_price = Math.round(Number(newService.butt_price) * 100);
      }
      const res = await fetch('/api/admin/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        setNewService({ name: '', description: '', price: 0, duration: 60, category: 'Braids', hair_included: true, prep_instructions: '', image_url: '', has_length_pricing: false, waist_price: 30, butt_price: 60 });
        fetchData();
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({ error: 'Failed to add service' }));
        alert(data.error || 'Failed to add service');
      }
    } catch (err) {
      alert("Failed to add service");
    }
  };

  const handleUpdateService = async (id: number, service: any) => {
    try {
      const payload: any = {
        ...service,
        price: Math.round(Number(service.price) * 100),
      };
      if (service.has_length_pricing && Number.isFinite(Number(service.waist_price)) && Number.isFinite(Number(service.butt_price))) {
        payload.waist_price = Math.round(Number(service.waist_price) * 100);
        payload.butt_price = Math.round(Number(service.butt_price) * 100);
      }
      const res = await fetch(`/api/admin/services/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        setEditingService(null);
        fetchData();
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({ error: 'Failed to update service' }));
        alert(data.error || 'Failed to update service');
      }
    } catch (err) {
      alert("Failed to update service");
    }
  };

  const handleDeleteService = async (id: number) => {
    if (!confirm("Are you sure? This will affect future bookings.")) return;
    try {
      const res = await fetch(`/api/admin/services/${id}`, { method: 'DELETE' });
      if (res.ok) {
        fetchData();
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({ error: 'Failed to delete service' }));
        alert(data.error || 'Failed to delete service');
      }
    } catch (err) {
      alert("Failed to delete service");
    }
  };

  const handleAddGalleryItem = async () => {
    try {
      const res = await fetch('/api/admin/gallery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newGalleryItem)
      });
      if (res.ok) {
        setNewGalleryItem({ title: '', image_url: '', category: 'Braids' });
        fetchData();
        onRefreshData();
      }
    } catch (err) {
      alert("Failed to add gallery item");
    }
  };

  const handleDeleteGalleryItem = async (id: number) => {
    try {
      const res = await fetch(`/api/admin/gallery/${id}`, { method: 'DELETE' });
      if (res.ok) {
        fetchData();
        onRefreshData();
      }
    } catch (err) {
      alert("Failed to delete gallery item");
    }
  };

  const handleUpdateSettings = async (key: string, value: any) => {
    setIsSaving(true);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value })
      });
      if (res.ok) {
        fetchData();
        setTimeout(() => setIsSaving(false), 2000);
      } else {
        setIsSaving(false);
      }
    } catch (err) {
      alert("Failed to update settings");
      setIsSaving(false);
    }
  };

  const handleAddBlockedSlot = async () => {
    if (!newBlock.date || !newBlock.time) return alert('Please select a date and time.');
    const booking_date = new Date(`${newBlock.date}T${newBlock.time}:00`).toISOString();
    try {
      const res = await fetch('/api/admin/blocked-slots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ booking_date, duration: newBlock.duration, label: newBlock.label }),
      });
      if (res.ok) {
        setNewBlock({ date: '', time: '09:00', duration: 60, label: '' });
        fetchData();
      } else {
        const d = await res.json().catch(() => ({ error: 'Failed' }));
        alert(d.error || 'Failed to block slot');
      }
    } catch (err) {
      alert('Failed to block slot');
    }
  };

  const handleDeleteBlockedSlot = async (id: number) => {
    if (!confirm('Remove this blocked time slot?')) return;
    try {
      const res = await fetch(`/api/admin/blocked-slots/${id}`, { method: 'DELETE' });
      if (res.ok) fetchData();
    } catch (err) {
      alert('Failed to remove block');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/90 backdrop-blur-md cursor-pointer"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        data-testid="admin-panel"
        className="relative w-full max-w-6xl bg-[#111] rounded-[28px] sm:rounded-[40px] border border-white/10 shadow-2xl overflow-hidden flex flex-col h-[92vh] sm:h-[85vh]"
      >
        {/* Mobile: top nav bar. Desktop: left sidebar via flex-row */}
        <div className="flex flex-col md:flex-row h-full overflow-hidden">

          {/* ── Sidebar (desktop) / Top tab bar (mobile) ── */}
          <div className="md:w-64 md:shrink-0 bg-black/40 md:border-r border-b md:border-b-0 border-white/5 md:p-8 flex md:flex-col gap-2 md:gap-2 overflow-x-auto scrollbar-hide px-4 pt-4 pb-0 md:px-8 md:pt-8 md:pb-8">
            {/* Brand — hidden on mobile to save space */}
            <div className="hidden md:flex items-center gap-3 mb-10">
              <div className="w-10 h-10 rounded-xl bg-[#ff0090] flex items-center justify-center text-white shrink-0">
                <SettingsIcon size={20} />
              </div>
              <h2 className="text-lg font-bold text-white">Admin</h2>
            </div>

            {/* Tabs — horizontal scroll on mobile, vertical list on desktop */}
            <div className="flex md:flex-col gap-2 pb-3 md:pb-0">
              {[
                { id: 'bookings', label: 'Bookings', icon: Calendar },
                { id: 'services', label: 'Services', icon: Scissors },
                { id: 'payments', label: 'Payments', icon: DollarSign },
                { id: 'analytics', label: 'Analytics', icon: AlertCircle },
                { id: 'gallery', label: 'Gallery', icon: ImageIcon },
                { id: 'settings', label: 'Settings', icon: SettingsIcon },
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  data-testid={`admin-tab-${tab.id}`}
                  className={cn(
                    "flex items-center gap-2 px-4 py-3 rounded-2xl text-sm font-bold transition-all duration-300 whitespace-nowrap shrink-0",
                    activeTab === tab.id
                      ? "bg-[#ff0090] text-white shadow-lg shadow-[#ff0090]/20"
                      : "text-white/40 hover:bg-white/5 hover:text-white"
                  )}
                >
                  <tab.icon size={18} />
                  <span className="md:inline">{tab.label}</span>
                </button>
              ))}
            </div>

            {/* Close — hidden on mobile (use X button in header instead) */}
            <div className="hidden md:block mt-auto">
              <button
                onClick={onClose}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-sm font-bold text-white/40 hover:bg-red-500/10 hover:text-red-500 transition-all duration-300"
              >
                <X size={18} />
                Close Panel
              </button>
            </div>
          </div>

          {/* Content */}
          <div className="flex-1 flex flex-col overflow-hidden min-w-0">
            <div className="px-5 py-4 sm:p-8 border-b border-white/5 flex justify-between items-center bg-black/20">
              <h3 className="text-xl sm:text-2xl font-serif font-medium text-white capitalize">{activeTab}</h3>
              <div className="flex items-center gap-3">
                {isLoading && <div className="w-5 h-5 border-2 border-[#ff0090] border-t-transparent rounded-full animate-spin" />}
                {/* Mobile close button */}
                <button
                  onClick={onClose}
                  className="md:hidden p-2 hover:bg-white/10 rounded-full transition-all text-white hover:rotate-90 hover:scale-110 active:scale-90"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-8">
              {activeTab === 'bookings' && (
                <div className="space-y-4">
                  {bookings.length === 0 && (
                    <div className="text-center py-16 text-white/30 text-sm">No bookings yet.</div>
                  )}
                  {bookings.map(booking => (
                    <div key={booking.id} data-testid="admin-booking-card" className="p-4 sm:p-6 rounded-3xl bg-white/5 border border-white/5 flex flex-col sm:flex-row justify-between gap-4 sm:gap-6">
                      <div className="flex items-start gap-4">
                        <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-white/5 flex items-center justify-center text-white/40 shrink-0 mt-0.5">
                          <Calendar size={18} />
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-bold text-white truncate">{booking.customer_name}</h4>
                          <p className="text-xs text-white/40 truncate">{booking.customer_email}</p>
                          {booking.booking_type && booking.booking_type !== 'appointment' && (
                            <p className="text-xs text-amber-300 truncate uppercase tracking-wider">{booking.booking_type.replace('_', ' ')}</p>
                          )}
                          {/* ADDED: show phone number in admin booking list */}
                          {booking.customer_phone && (
                            <p className="text-xs text-[#ff0090]/70 truncate">📞 {booking.customer_phone}</p>
                          )}
                          {booking.hair_length && (
                            <p className="text-xs text-white/50 truncate">📏 {booking.hair_length}</p>
                          )}
                          {Boolean(booking.has_boho) && (
                            <p className="text-xs text-pink-300 font-medium truncate">✨ +Boho Curls Add-on (+$20)</p>
                          )}
                          {booking.hair_color && (
                            <p className="text-xs text-white/50 truncate">🎨 Color: {booking.hair_color}</p>
                          )}
                          {(() => {
                            try {
                              const responses = typeof booking.intake_responses === 'string'
                                ? JSON.parse(booking.intake_responses)
                                : booking.intake_responses;
                              if (responses?.custom_style_notes) {
                                return (
                                  <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl p-2 mt-2">
                                    <strong className="font-semibold">Style Reference Note:</strong> {responses.custom_style_notes}
                                  </p>
                                );
                              }
                            } catch (e) {}
                            return null;
                          })()}
                          <div className="flex flex-wrap gap-3 mt-2">
                            <span className="text-[10px] text-white/60 flex items-center gap-1">
                              <Scissors size={10} /> {booking.service_name}
                            </span>
                            <span className="text-[10px] text-white/60 flex items-center gap-1">
                              <Clock size={10} /> {new Date(booking.booking_date).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                            </span>
                            <span className="text-[10px] text-white/60 flex items-center gap-1">
                              ⏱ {booking.duration >= 60 ? `${Math.floor(booking.duration / 60)}h${booking.duration % 60 ? ` ${booking.duration % 60}m` : ''}` : `${booking.duration}m`}
                            </span>
                            {Number(booking.service_price) > 0 && (
                              <span className="text-[10px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full font-semibold">
                                Total: ${(Number(booking.service_price) / 100).toFixed(0)} • Balance Due: ${(Number(booking.balance_due_cents ?? Math.max(Number(booking.service_price) - 3000, 0)) / 100).toFixed(0)}
                              </span>
                            )}
                            {booking.reschedule_count > 0 && (
                              <span className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-full">
                                Rescheduled ({booking.reschedule_count}x)
                              </span>
                            )}
                          </div>
                          {/* Extend time for this specific appointment */}
                          {booking.status !== 'cancelled' && (
                            <div className="mt-2 space-y-2">
                              {extendingBookingId === booking.id ? (
                                <div className="flex flex-wrap gap-2">
                                  {[15, 30, 45, 60, 90, 120].map(mins => (
                                    <button
                                      key={mins}
                                      onClick={() => handleExtendBooking(booking.id, mins)}
                                      className="px-2 py-1 rounded-lg bg-[#ff0090]/10 text-[#ff0090] text-[10px] font-bold hover:bg-[#ff0090]/20 transition-all"
                                    >
                                      +{mins >= 60 ? `${mins/60}h` : `${mins}m`}
                                    </button>
                                  ))}
                                  <button
                                    onClick={() => setExtendingBookingId(null)}
                                    className="px-2 py-1 rounded-lg bg-white/5 text-white/40 text-[10px] hover:bg-white/10 transition-all"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    onClick={() => setExtendingBookingId(booking.id)}
                                    className="px-3 py-1 rounded-lg bg-white/5 text-white/40 text-[10px] hover:bg-[#ff0090]/10 hover:text-[#ff0090] transition-all"
                                  >
                                    + Extend Time
                                  </button>
                                  <button
                                    onClick={() => startRescheduleBooking(booking)}
                                    data-testid="admin-booking-reschedule"
                                    className="px-3 py-1 rounded-lg bg-white/5 text-white/40 text-[10px] hover:bg-[#ff0090]/10 hover:text-[#ff0090] transition-all"
                                  >
                                    Reschedule
                                  </button>
                                </div>
                              )}

                              {reschedulingBookingId === booking.id && (
                                <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-black/40 border border-white/10 p-3">
                                  <input
                                    type="date"
                                    value={rescheduleDraft.date}
                                    onChange={(e) => setRescheduleDraft({ ...rescheduleDraft, date: e.target.value })}
                                    className="bg-black border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#ff0090]"
                                  />
                                  <input
                                    type="time"
                                    value={rescheduleDraft.time}
                                    onChange={(e) => setRescheduleDraft({ ...rescheduleDraft, time: e.target.value })}
                                    className="bg-black border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#ff0090]"
                                  />
                                  <button
                                    onClick={() => handleRescheduleBooking(booking.id)}
                                    className="px-3 py-2 rounded-xl bg-[#ff0090] text-white text-[10px] font-bold hover:bg-[#ff1a9b] transition-all"
                                  >
                                    Save
                                  </button>
                                  <button
                                    onClick={() => setReschedulingBookingId(null)}
                                    className="px-3 py-2 rounded-xl bg-white/5 text-white/40 text-[10px] hover:bg-white/10 transition-all"
                                  >
                                    Close
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 sm:shrink-0">
                        <select
                          value={booking.status}
                          onChange={(e) => handleUpdateBookingStatus(booking.id, e.target.value)}
                          data-testid="admin-booking-status"
                          className="bg-black border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white outline-none focus:border-[#ff0090] w-full sm:w-auto"
                        >
                          <option value="pending">Pending</option>
                          <option value="requested">Requested</option>
                          <option value="confirmed">Confirmed</option>
                          <option value="cancelled">Cancelled</option>
                          <option value="completed">Completed</option>
                          <option value="no_show">No Show</option>
                          <option value="declined">Declined</option>
                        </select>

                        {booking.status === 'completed' && (
                          <div className="flex items-center gap-2">
                            {booking.review_request_status === 'sent' ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/20">
                                <Star size={11} className="fill-emerald-400" /> Review Sent
                              </span>
                            ) : (
                              <button
                                onClick={() => handleSendReviewRequest(booking.id)}
                                disabled={sendingReviewId === booking.id}
                                title={booking.review_request_status === 'pending' ? 'Scheduled to send automatically 24h after appointment. Click to send now.' : 'Send review request email now'}
                                className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#ff0090] bg-[#ff0090]/10 hover:bg-[#ff0090]/20 px-2.5 py-1 rounded-lg border border-[#ff0090]/20 transition-all cursor-pointer disabled:opacity-50"
                              >
                                <Star size={11} /> {sendingReviewId === booking.id ? 'Sending...' : (booking.review_request_status === 'pending' ? 'Send Review Now' : 'Send Review Link')}
                              </button>
                            )}
                          </div>
                        )}
                        {reviewActionFeedback && reviewActionFeedback.id === booking.id && (
                          <span className={cn("text-[10px] font-medium", reviewActionFeedback.success ? "text-emerald-400" : "text-rose-400")}>
                            {reviewActionFeedback.message}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {activeTab === 'services' && (
                <div className="space-y-8">
                  {/* Add New Service */}
                  <div className="p-8 rounded-[32px] bg-[#ff0090]/5 border border-[#ff0090]/20">
                    <h4 className="text-lg font-bold mb-6 flex items-center gap-2">
                      <Plus size={20} className="text-[#ff0090]" />
                      Add New Service
                    </h4>
                    <div className="grid grid-cols-2 gap-4 mb-4">
                      <div>
                        <label className="block text-xs text-white/50 mb-1 ml-1">Service Name</label>
                        <input
                          placeholder="e.g. Knotless Braids"
                          value={newService.name}
                          onChange={e => setNewService({...newService, name: e.target.value})}
                          className="w-full bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-white/50 mb-1 ml-1">Category</label>
                        <select
                          value={newService.category}
                          onChange={e => setNewService({...newService, category: e.target.value})}
                          className="w-full bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] appearance-none"
                        >
                          <option value="Knotless">Knotless</option>
                          <option value="Cornrows">Cornrows</option>
                          <option value="Fulani">Fulani</option>
                          <option value="Twists">Twists</option>
                          <option value="Braids">Braids</option>
                          <option value="Boho">Boho</option>
                          <option value="Weaves">Weaves</option>
                          <option value="Locs">Locs</option>
                          <option value="Kids">Kids</option>
                          <option value="Custom">Custom</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-white/50 mb-1 ml-1">
                          {newService.has_length_pricing ? 'Base / Mid Back Price ($)' : 'Price ($)'}
                        </label>
                        <div className="relative">
                          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-white/40 text-sm">$</span>
                          <input
                            type="number"
                            placeholder="150"
                            value={newService.price || ''}
                            onChange={e => {
                              const nextPrice = Number(e.target.value);
                              const delta = nextPrice - Number(newService.price || 0);
                              setNewService({
                                ...newService,
                                price: nextPrice,
                                waist_price: newService.has_length_pricing
                                  ? Math.max(nextPrice, Number(newService.waist_price ?? nextPrice + 30) + delta)
                                  : nextPrice + 30,
                                butt_price: newService.has_length_pricing
                                  ? Math.max(nextPrice, Number(newService.butt_price ?? nextPrice + 60) + delta)
                                  : nextPrice + 60,
                              });
                            }}
                            className="w-full bg-black border border-white/10 rounded-2xl pl-8 pr-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                        </div>
                      </div>
                      {newService.has_length_pricing && (
                        <>
                          <div>
                            <label className="block text-xs text-white/50 mb-1 ml-1">Waist Length ($)</label>
                            <div className="relative">
                              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-white/40 text-sm">$</span>
                              <input
                                type="number"
                                value={newService.waist_price ?? Number(newService.price || 0) + 30}
                                onChange={e => setNewService({ ...newService, waist_price: Number(e.target.value) })}
                                className="w-full bg-black border border-white/10 rounded-2xl pl-8 pr-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs text-white/50 mb-1 ml-1">Butt Length ($)</label>
                            <div className="relative">
                              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-white/40 text-sm">$</span>
                              <input
                                type="number"
                                value={newService.butt_price ?? Number(newService.price || 0) + 60}
                                onChange={e => setNewService({ ...newService, butt_price: Number(e.target.value) })}
                                className="w-full bg-black border border-white/10 rounded-2xl pl-8 pr-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                              />
                            </div>
                          </div>
                        </>
                      )}
                      <div>
                        <label className="block text-xs text-white/50 mb-1 ml-1">Duration (minutes)</label>
                        <div className="relative">
                          <input
                            type="number"
                            placeholder="120"
                            value={newService.duration || ''}
                            onChange={e => setNewService({...newService, duration: Number(e.target.value)})}
                            className="w-full bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-white/40 text-xs">min</span>
                        </div>
                      </div>
                    </div>
                    <textarea 
                      placeholder="Description"
                      value={newService.description}
                      onChange={e => setNewService({...newService, description: e.target.value})}
                      className="w-full bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] mb-4 h-24"
                    />
                    <div className="grid sm:grid-cols-2 gap-3 mb-4">
                      <label className="flex items-center gap-3 rounded-2xl bg-black border border-white/10 px-4 py-3 text-sm text-white/70">
                        <input
                          type="checkbox"
                          checked={Boolean(newService.hair_included)}
                          onChange={e => setNewService({ ...newService, hair_included: e.target.checked })}
                          className="accent-[#ff0090]"
                        />
                        Braiding hair included
                      </label>
                      <label className="flex items-center gap-3 rounded-2xl bg-black border border-white/10 px-4 py-3 text-sm text-white/70">
                        <input
                          type="checkbox"
                          checked={Boolean(newService.has_length_pricing)}
                          onChange={e => {
                            const checked = e.target.checked;
                            const base = Number(newService.price || 0);
                            setNewService({
                              ...newService,
                              has_length_pricing: checked,
                              waist_price: newService.waist_price ?? base + 30,
                              butt_price: newService.butt_price ?? base + 60,
                            });
                          }}
                          className="accent-[#ff0090]"
                        />
                        Length pricing (Mid Back / Waist / Butt)
                      </label>
                    </div>
                    <textarea
                      placeholder="Prep instructions shown before booking"
                      value={newService.prep_instructions || ''}
                      onChange={e => setNewService({...newService, prep_instructions: e.target.value})}
                      className="w-full bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] mb-4 h-20"
                    />
                    <input
                      type="text"
                      placeholder="Real Client Photo URL (optional — leave blank for no image)"
                      value={newService.image_url || ''}
                      onChange={e => setNewService({...newService, image_url: e.target.value})}
                      className="w-full bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] mb-4"
                    />
                    <button 
                      onClick={handleAddService}
                      className="w-full py-4 rounded-2xl bg-[#ff0090] text-white font-bold hover:bg-[#ff1a9b] transition-all"
                    >
                      Create Service
                    </button>
                  </div>

                  {/* List Services */}
                  <div className="grid gap-4">
                    {services.map(service => {
                      const lengthPricing = getHairLengthPricing(service);
                      const imgSrc = service.image_url ? String(service.image_url).trim() : '';
                      return (
                      <div key={service.id} className="p-6 rounded-3xl bg-white/5 border border-white/5">
                        {editingService?.id === service.id ? (
                          <div className="space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Name</label>
                                <input
                                  value={editingService.name}
                                  onChange={e => setEditingService({...editingService, name: e.target.value})}
                                  className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090]"
                                />
                              </div>
                              <div>
                                <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">
                                  {editingService.has_length_pricing ? 'Base / Mid Back Price ($)' : 'Price ($)'}
                                </label>
                                <input
                                  type="number"
                                  value={editingService.price}
                                  onChange={e => {
                                    const nextPrice = Number(e.target.value);
                                    const delta = nextPrice - Number(editingService.price || 0);
                                    setEditingService({
                                      ...editingService,
                                      price: nextPrice,
                                      waist_price: editingService.has_length_pricing
                                        ? Math.max(nextPrice, Number(editingService.waist_price || 0) + delta)
                                        : editingService.waist_price,
                                      butt_price: editingService.has_length_pricing
                                        ? Math.max(nextPrice, Number(editingService.butt_price || 0) + delta)
                                        : editingService.butt_price,
                                    });
                                  }}
                                  className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                />
                              </div>
                              {editingService.has_length_pricing && (
                                <>
                                  <div>
                                    <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Waist Length ($)</label>
                                    <input
                                      type="number"
                                      value={editingService.waist_price}
                                      onChange={e => setEditingService({...editingService, waist_price: Number(e.target.value)})}
                                      className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Butt Length ($)</label>
                                    <input
                                      type="number"
                                      value={editingService.butt_price}
                                      onChange={e => setEditingService({...editingService, butt_price: Number(e.target.value)})}
                                      className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                  </div>
                                </>
                              )}
                              <div>
                                <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Duration (min)</label>
                                <input
                                  type="number"
                                  value={editingService.duration}
                                  onChange={e => setEditingService({...editingService, duration: Number(e.target.value)})}
                                  className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                />
                              </div>
                              <div>
                                <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Category</label>
                                <select
                                  value={editingService.category}
                                  onChange={e => setEditingService({...editingService, category: e.target.value})}
                                  className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090] appearance-none"
                                >
                                  <option value="Knotless">Knotless</option>
                                  <option value="Cornrows">Cornrows</option>
                                  <option value="Fulani">Fulani</option>
                                  <option value="Twists">Twists</option>
                                  <option value="Braids">Braids</option>
                                  <option value="Boho">Boho</option>
                                  <option value="Weaves">Weaves</option>
                                  <option value="Locs">Locs</option>
                                  <option value="Kids">Kids</option>
                                  <option value="Custom">Custom</option>
                                  <option value="Other">Other</option>
                                </select>
                              </div>
                            </div>
                            <div>
                              <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Description</label>
                              <textarea
                                value={editingService.description || ''}
                                onChange={e => setEditingService({...editingService, description: e.target.value})}
                                rows={3}
                                className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090] resize-none"
                                placeholder="Style description shown to customers..."
                              />
                            </div>
                            <div>
                              <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Real Client Photo URL (Optional)</label>
                              <input
                                type="text"
                                value={editingService.image_url || ''}
                                onChange={e => setEditingService({...editingService, image_url: e.target.value})}
                                className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090]"
                                placeholder="https://... (leave blank for no image)"
                              />
                            </div>
                            <div className="grid sm:grid-cols-2 gap-2">
                              <label className="flex items-center gap-2 rounded-xl bg-black border border-white/10 px-3 py-2 text-xs text-white/70">
                                <input
                                  type="checkbox"
                                  checked={editingService.hair_included !== false}
                                  onChange={e => setEditingService({...editingService, hair_included: e.target.checked})}
                                  className="accent-[#ff0090]"
                                />
                                Hair included
                              </label>
                              <label className="flex items-center gap-2 rounded-xl bg-black border border-white/10 px-3 py-2 text-xs text-white/70">
                                <input
                                  type="checkbox"
                                  checked={Boolean(editingService.has_length_pricing)}
                                  onChange={e => {
                                    const checked = e.target.checked;
                                    const base = Number(editingService.price || 0);
                                    setEditingService({
                                      ...editingService,
                                      has_length_pricing: checked,
                                      waist_price: editingService.waist_price ?? base + 30,
                                      butt_price: editingService.butt_price ?? base + 60,
                                    });
                                  }}
                                  className="accent-[#ff0090]"
                                />
                                Length pricing (Mid Back / Waist / Butt)
                              </label>
                            </div>
                            <div>
                              <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Prep Instructions</label>
                              <textarea
                                value={editingService.prep_instructions || ''}
                                onChange={e => setEditingService({...editingService, prep_instructions: e.target.value})}
                                rows={2}
                                className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090] resize-none"
                                placeholder="Shown to customers before booking..."
                              />
                            </div>
                            <div className="flex gap-2">
                              <button
                                onClick={() => handleUpdateService(service.id, editingService)}
                                className="flex-1 py-2 rounded-xl bg-emerald-500 text-white text-xs font-bold"
                              >
                                Save Changes
                              </button>
                              <button
                                onClick={() => setEditingService(null)}
                                className="px-4 py-2 rounded-xl bg-white/10 text-white text-xs font-bold"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex justify-between items-start gap-4">
                            <div className="flex items-start gap-4">
                              {imgSrc && (
                                <img
                                  src={imgSrc}
                                  alt={service.name}
                                  loading="lazy"
                                  className="w-16 h-16 rounded-2xl object-cover object-top shrink-0 border border-white/10 bg-black/40"
                                />
                              )}
                              <div>
                                <h4 className="font-bold text-white">{service.name}</h4>
                                {/* FIXED: display human-readable duration */}
                                <p className="text-xs text-white/40">
                                  {service.price > 0 ? `$${service.price / 100}` : 'Custom consultation'} •{' '}
                                  {(() => {
                                    const h = Math.floor(service.duration / 60);
                                    const m = service.duration % 60;
                                    return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
                                  })()} •{' '}
                                  {service.category}
                                </p>
                                {service.description && (
                                  <p className="text-xs text-white/55 mt-1.5 leading-relaxed max-w-2xl">
                                    {service.description}
                                  </p>
                                )}
                                {lengthPricing && (
                                  <p className="text-[11px] text-white/60 mt-1.5">
                                    Mid Back: <strong className="text-white">${lengthPricing['Mid Back'] / 100}</strong> •{' '}
                                    Waist: <strong className="text-white">${lengthPricing['Waist Length'] / 100}</strong> •{' '}
                                    Butt: <strong className="text-white">${lengthPricing['Butt Length'] / 100}</strong>
                                  </p>
                                )}
                                <div className="mt-2 flex flex-wrap gap-2">
                                  {service.hair_included === false && <span className="text-[10px] px-2 py-1 rounded-lg bg-amber-500/10 text-amber-300 uppercase tracking-wider">Bring hair</span>}
                                </div>
                              </div>
                            </div>
                            <div className="flex gap-2">
                              <button 
                                onClick={() => {
                                  const lp = getHairLengthPricing(service);
                                  setEditingService({
                                    ...service,
                                    price: service.price / 100,
                                    has_length_pricing: Boolean(lp),
                                    waist_price: lp ? lp['Waist Length'] / 100 : undefined,
                                    butt_price: lp ? lp['Butt Length'] / 100 : undefined,
                                  });
                                }}
                                className="p-2 rounded-xl hover:bg-white/5 text-white/40 hover:text-white transition-all"
                              >
                                <Edit2 size={16} />
                              </button>
                              <button 
                                onClick={() => handleDeleteService(service.id)}
                                className="p-2 rounded-xl hover:bg-red-500/10 text-white/40 hover:text-red-500 transition-all"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeTab === 'payments' && (
                <div className="space-y-4">
                  <div className="p-5 rounded-2xl bg-amber-500/5 border border-amber-500/20 text-sm text-amber-100/80">
                    Deposits are configured as non-refundable. This ledger is for reconciliation and exception visibility; no automatic deposit refunds are enabled.
                  </div>
                  {payments.length === 0 ? (
                    <div className="text-center py-16 text-white/30 text-sm">No payment records yet.</div>
                  ) : (
                    payments.map(payment => (
                      <div key={payment.id} className="p-5 rounded-2xl bg-white/5 border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                          <h4 className="font-bold text-white">{payment.customer_name || 'Unlinked payment'}</h4>
                          <p className="text-xs text-white/40">{payment.customer_email || payment.payment_intent_id}</p>
                          <p className="text-xs text-white/50 mt-1">{payment.service_name || payment.type}</p>
                        </div>
                        <div className="text-left sm:text-right">
                          <p className="font-bold text-[#ff0090]">${(payment.amount_cents / 100).toFixed(2)}</p>
                          <p className="text-[10px] text-white/40 uppercase tracking-wider">{payment.status}</p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === 'analytics' && (
                <div className="space-y-6">
                  <div className="grid sm:grid-cols-3 gap-4">
                    {(analyticsSummary?.bookings || []).map((row: any) => (
                      <div key={`${row.status}-${row.booking_type}`} className="p-5 rounded-2xl bg-white/5 border border-white/5">
                        <p className="text-[10px] text-white/40 uppercase tracking-wider">{row.booking_type}</p>
                        <p className="text-2xl font-bold text-white">{row.count}</p>
                        <p className="text-xs text-[#ff0090]">{row.status}</p>
                      </div>
                    ))}
                  </div>
                  <div className="p-6 rounded-2xl bg-white/5 border border-white/5">
                    <h4 className="text-lg font-bold mb-4">Funnel Events - Last 30 Days</h4>
                    <div className="space-y-2">
                      {(analyticsSummary?.events || []).map((event: any) => (
                        <div key={event.event_name} className="flex items-center justify-between text-sm">
                          <span className="text-white/60">{event.event_name}</span>
                          <span className="font-bold text-white">{event.count}</span>
                        </div>
                      ))}
                      {(!analyticsSummary?.events || analyticsSummary.events.length === 0) && (
                        <p className="text-sm text-white/30">No analytics events yet.</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'gallery' && (
                <div className="space-y-8">
                  {/* Add New Image */}
                  <div className="p-8 rounded-[32px] bg-[#ff0090]/5 border border-[#ff0090]/20">
                    <h4 className="text-lg font-bold mb-6 flex items-center gap-2">
                      <Plus size={20} className="text-[#ff0090]" />
                      Add Gallery Image
                    </h4>
                    <div className="grid grid-cols-2 gap-4 mb-4">
                      <input 
                        placeholder="Image Title"
                        value={newGalleryItem.title}
                        onChange={e => setNewGalleryItem({...newGalleryItem, title: e.target.value})}
                        className="bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090]"
                      />
                      <input 
                        placeholder="Category"
                        value={newGalleryItem.category}
                        onChange={e => setNewGalleryItem({...newGalleryItem, category: e.target.value})}
                        className="bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090]"
                      />
                    </div>
                    <input 
                      placeholder="Image URL (Direct link)"
                      value={newGalleryItem.image_url}
                      onChange={e => setNewGalleryItem({...newGalleryItem, image_url: e.target.value})}
                      className="w-full bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] mb-4"
                    />
                    
                    {newGalleryItem.image_url && (
                      <div className="mb-4">
                        <p className="text-[10px] text-white/40 uppercase tracking-widest mb-2">Preview</p>
                        <div className="aspect-video w-full max-w-xs rounded-xl overflow-hidden border border-white/10 bg-black">
                          <img 
                            src={newGalleryItem.image_url} 
                            alt="Preview" 
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              (e.target as HTMLImageElement).src = 'https://placehold.co/600x400/000000/FFFFFF?text=Invalid+Image+URL';
                            }}
                          />
                        </div>
                        <p className="text-[10px] text-[#ff0090] mt-2 italic">
                          Tip: Use direct links from sites like Imgur or Postimages (ends in .jpg or .png)
                        </p>
                      </div>
                    )}

                    <button 
                      onClick={handleAddGalleryItem}
                      className="w-full py-4 rounded-2xl bg-[#ff0090] text-white font-bold hover:bg-[#ff1a9b] transition-all"
                    >
                      Add to Gallery
                    </button>
                  </div>

                  {/* List Gallery */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                    {gallery.map(item => (
                      <div key={item.id} className="group relative aspect-square rounded-2xl overflow-hidden border border-white/5">
                        <img 
                          src={item.image_url} 
                          className="w-full h-full object-cover object-center" 
                          referrerPolicy="no-referrer" 
                        />
                        <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-all flex items-center justify-center">
                          <button 
                            onClick={() => handleDeleteGalleryItem(item.id)}
                            className="p-3 rounded-full bg-red-500 text-white hover:scale-110 transition-all"
                          >
                            <Trash2 size={20} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'settings' && (
                <div className="space-y-8">
                  <div className="flex justify-between items-center mb-4">
                    <p className="text-xs text-white/40">Manage your business configuration</p>
                    <AnimatePresence>
                      {isSaving && (
                        <motion.div 
                          initial={{ opacity: 0, x: 20 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 20 }}
                          className="flex items-center gap-2 text-emerald-500 text-xs font-bold"
                        >
                          <Check size={14} />
                          Changes Saved
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                  <div className="p-8 rounded-[32px] bg-white/5 border border-white/5">
                    <div className="flex items-center justify-between mb-6">
                      <h4 className="text-lg font-bold flex items-center gap-2">
                        <Clock size={20} className="text-[#ff0090]" />
                        Business Hours
                      </h4>
                      <button 
                        onClick={() => handleUpdateSettings('business_hours', localBusinessHours)}
                        disabled={isSaving}
                        className="px-6 py-2 rounded-xl bg-[#ff0090] text-white text-xs font-bold hover:bg-[#ff1a9b] transition-all disabled:opacity-50 flex items-center gap-2"
                      >
                        {isSaving ? <Clock size={14} className="animate-spin" /> : <Save size={14} />}
                        Save Hours
                      </button>
                    </div>
                    <div className="space-y-6">
                      {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((dayName, idx) => {
                        const dayData = localBusinessHours?.[idx] || { start: "09:00", latest_start: "20:00", end: "20:00", active: true };
                        return (
                          <div key={dayName} className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-black/40 border border-white/5">
                            <div className="flex items-center gap-4">
                              <button
                                onClick={() => setLocalBusinessHours({ 
                                  ...localBusinessHours, 
                                  [idx]: { ...dayData, active: !dayData.active } 
                                })}
                                className={cn(
                                  "w-12 h-6 rounded-full transition-all relative",
                                  dayData.active ? "bg-[#ff0090]" : "bg-white/10"
                                )}
                              >
                                <div className={cn(
                                  "absolute top-1 w-4 h-4 rounded-full bg-white transition-all",
                                  dayData.active ? "left-7" : "left-1"
                                )} />
                              </button>
                              <span className={cn("font-bold text-sm", dayData.active ? "text-white" : "text-white/20")}>{dayName}</span>
                            </div>
                            
                            {dayData.active ? (
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full sm:w-auto">
                                <div>
                                  <label className="text-[10px] text-white/35 uppercase tracking-wider mb-1 block">Start</label>
                                  <input 
                                    type="time"
                                    value={dayData.start}
                                    onChange={e => setLocalBusinessHours({ 
                                      ...localBusinessHours, 
                                      [idx]: { ...dayData, start: e.target.value } 
                                    })}
                                    className="w-full bg-black border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white"
                                  />
                                </div>
                                <div>
                                  <label className="text-[10px] text-white/35 uppercase tracking-wider mb-1 block">Latest Start</label>
                                  <input 
                                    type="time"
                                    value={dayData.latest_start || dayData.end}
                                    onChange={e => setLocalBusinessHours({ 
                                      ...localBusinessHours, 
                                      [idx]: { ...dayData, latest_start: e.target.value } 
                                    })}
                                    className="w-full bg-black border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white"
                                  />
                                </div>
                                <div>
                                  <label className="text-[10px] text-white/35 uppercase tracking-wider mb-1 block">End</label>
                                  <input 
                                    type="time"
                                    value={dayData.end}
                                    onChange={e => setLocalBusinessHours({ 
                                      ...localBusinessHours, 
                                      [idx]: { ...dayData, end: e.target.value } 
                                    })}
                                    className="w-full bg-black border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white"
                                  />
                                </div>
                              </div>
                            ) : (
                              <span className="text-xs text-white/20 italic">Closed</span>
                            )}
                          </div>
                        );
                      })}
                      <p className="text-xs text-white/35 leading-relaxed">
                        <span className="font-semibold text-white/60">Latest Start</span> is the last time a new appointment can begin.
                        <span className="font-semibold text-white/60"> End</span> is when all work must be finished.
                        Example: set <span className="font-semibold text-white/60">Latest Start</span> to <span className="font-semibold text-white/60">06:00 PM</span> and
                        <span className="font-semibold text-white/60"> End</span> to <span className="font-semibold text-white/60">09:00 PM</span> if you want clients to finish late but never start after 6.
                      </p>
                    </div>
                  </div>

                  {/* Buffer Time Between Appointments */}
                  <div className="p-8 rounded-[32px] bg-white/5 border border-white/5">
                    <h4 className="text-lg font-bold mb-4 flex items-center gap-2">
                      <Clock size={20} className="text-[#ff0090]" />
                      Buffer Time Between Appointments
                    </h4>
                    <p className="text-sm text-white/40 mb-4">
                      Add extra padding after each booking to avoid back-to-back conflicts. This time is automatically blocked after every appointment.
                    </p>
                    <div className="flex items-center gap-4">
                      <select
                        value={settings.buffer_minutes || '15'}
                        onChange={e => handleUpdateSettings('buffer_minutes', e.target.value)}
                        className="bg-black border border-white/10 rounded-2xl px-4 py-3 text-sm text-white outline-none focus:border-[#ff0090] appearance-none"
                      >
                        <option value="0">No buffer</option>
                        <option value="15">15 minutes</option>
                        <option value="30">30 minutes</option>
                        <option value="45">45 minutes</option>
                        <option value="60">1 hour</option>
                        <option value="90">1.5 hours</option>
                        <option value="120">2 hours</option>
                      </select>
                      <span className="text-xs text-white/40">after each appointment</span>
                    </div>
                  </div>

                  <div className="p-8 rounded-[32px] bg-white/5 border border-white/5">
                    <h4 className="text-lg font-bold mb-4 flex items-center gap-2">
                      <AlertCircle size={20} className="text-[#ff0090]" />
                      Booking Policy Windows
                    </h4>
                    <div className="grid sm:grid-cols-3 gap-4">
                      {[
                        { key: 'min_lead_time_hours', label: 'Minimum notice' },
                        { key: 'cancellation_window_hours', label: 'Cancel cutoff' },
                        { key: 'reschedule_window_hours', label: 'Reschedule cutoff' },
                      ].map(item => (
                        <div key={item.key}>
                          <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">{item.label}</label>
                          <div className="relative">
                            <input
                              type="number"
                              min={0}
                              max={720}
                              value={settings[item.key] ?? (item.key === 'reschedule_window_hours' ? 48 : 24)}
                              onChange={e => handleUpdateSettings(item.key, Number(e.target.value))}
                              className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 pr-12 text-sm text-white outline-none focus:border-[#ff0090]"
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-white/40">hrs</span>
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-white/35 leading-relaxed mt-4">
                      Deposits remain non-refundable even when customers cancel or reschedule. These windows only control what customers can do online.
                    </p>
                  </div>

                  {/* Google Review Request Link */}
                  <div className="p-8 rounded-[32px] bg-white/5 border border-white/5">
                    <h4 className="text-lg font-bold mb-2 flex items-center gap-2">
                      <Star size={20} className="text-[#ff0090]" />
                      Google Review Request Link
                    </h4>
                    <p className="text-sm text-white/40 mb-4">
                      This link is automatically included in follow-up emails sent to clients 24 hours after their completed service, inviting them to leave a 5-star Google review.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <input
                        type="url"
                        value={localGoogleReviewUrl}
                        onChange={e => setLocalGoogleReviewUrl(e.target.value)}
                        placeholder="https://share.google/..."
                        className="flex-1 bg-black border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:border-[#ff0090]"
                      />
                      <button
                        onClick={() => handleUpdateSettings('google_review_url', localGoogleReviewUrl)}
                        disabled={isSaving}
                        className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-rose-500 text-white font-semibold text-xs tracking-wider uppercase hover:opacity-95 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer shrink-0"
                      >
                        {isSaving ? 'Saving...' : 'Save Review Link'}
                      </button>
                    </div>
                  </div>

                  {/* Block Calendar Slots */}
                  <div className="p-8 rounded-[32px] bg-white/5 border border-white/5">
                    <h4 className="text-lg font-bold mb-2 flex items-center gap-2">
                      <Calendar size={20} className="text-[#ff0090]" />
                      Block Calendar Slots
                    </h4>
                    <p className="text-sm text-white/40 mb-6">Block time slots for phone bookings, prep time, or personal appointments. Blocked slots appear as unavailable to online customers.</p>

                    {/* Add new block */}
                    <div className="space-y-3 mb-6">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Date</label>
                          <input
                            type="date"
                            value={newBlock.date}
                            onChange={e => setNewBlock({ ...newBlock, date: e.target.value })}
                            className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090]"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Start Time</label>
                          <input
                            type="time"
                            value={newBlock.time}
                            onChange={e => setNewBlock({ ...newBlock, time: e.target.value })}
                            className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090]"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Duration</label>
                          <select
                            value={newBlock.duration}
                            onChange={e => setNewBlock({ ...newBlock, duration: Number(e.target.value) })}
                            className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090] appearance-none"
                          >
                            <option value={30}>30 min</option>
                            <option value={60}>1 hour</option>
                            <option value={90}>1.5 hours</option>
                            <option value={120}>2 hours</option>
                            <option value={180}>3 hours</option>
                            <option value={240}>4 hours</option>
                            <option value={300}>5 hours</option>
                            <option value={360}>6 hours</option>
                            <option value={420}>7 hours</option>
                            <option value={480}>Full Day (8h)</option>
                            <option value={540}>9 hours</option>
                            <option value={600}>10 hours</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] text-white/40 uppercase tracking-wider mb-1 block">Label (optional)</label>
                          <input
                            type="text"
                            value={newBlock.label}
                            onChange={e => setNewBlock({ ...newBlock, label: e.target.value })}
                            placeholder="e.g. Phone booking – Jane"
                            className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[#ff0090]"
                          />
                        </div>
                      </div>
                      <button
                        onClick={handleAddBlockedSlot}
                        className="w-full py-3 rounded-xl bg-[#ff0090] text-white text-sm font-bold hover:bg-[#ff1a9b] transition-all"
                      >
                        Block This Time Slot
                      </button>
                    </div>

                    {/* List existing blocks */}
                    {blockedSlots.length > 0 ? (
                      <div className="space-y-2">
                        <p className="text-[10px] text-white/40 uppercase tracking-wider mb-3">Currently Blocked</p>
                        {blockedSlots.map(slot => (
                          <div key={slot.id} className="flex items-center justify-between p-3 rounded-xl bg-black/40 border border-white/5">
                            <div>
                              <p className="text-sm font-bold text-white">
                                {new Date(slot.booking_date).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                              </p>
                              <p className="text-xs text-white/40">
                                {slot.duration >= 60 ? `${Math.floor(slot.duration/60)}h${slot.duration%60 ? ` ${slot.duration%60}m` : ''}` : `${slot.duration}m`}
                                {slot.label ? ` · ${slot.label}` : ''}
                              </p>
                            </div>
                            <button
                              onClick={() => handleDeleteBlockedSlot(slot.id)}
                              className="p-2 rounded-lg hover:bg-red-500/10 text-white/40 hover:text-red-500 transition-all"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-white/20 italic text-center py-4">No blocked slots. Add one above.</p>
                    )}
                  </div>

                  <div className="p-8 rounded-[32px] bg-white/5 border border-white/5">
                    <h4 className="text-lg font-bold mb-6 flex items-center gap-2">
                      <AlertCircle size={20} className="text-[#ff0090]" />
                      System Info
                    </h4>
                    <p className="text-sm text-white/40 leading-relaxed">
                      Changes made here affect the live application immediately. Be careful when modifying services or business hours as it may impact existing booking logic.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
