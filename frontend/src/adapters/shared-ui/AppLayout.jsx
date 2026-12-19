/**
 * DEV ADAPTER — Application Shell (Owner: Daksh)
 *
 * Implements exact Dharti ERP layout metrics:
 * - Desktop sidebar: 256px, background #173F35
 * - Header: 64px
 * - Page padding: 24px desktop, 16px mobile
 * - Role-driven navigation for Booking Manager & Fleet Manager
 */
import React, { useState } from 'react';
import { NavLink, Link } from 'react-router-dom';
import {
  LayoutDashboard, Users, MapPin, Sprout, UsersRound, PhoneCall,
  CalendarPlus, CalendarDays, Layers, Wrench, Tractor, ListOrdered,
  UserCog, CalendarOff, Route, CloudRain, GitBranch, Menu, X, Bell,
} from 'lucide-react';

const NAV_GROUPS = [
  {
    title: 'Booking Manager',
    items: [
      { to: '/booking-manager/dashboard', label: 'Booking Dashboard', icon: LayoutDashboard },
      { to: '/inquiries', label: 'Inquiries', icon: PhoneCall },
      { to: '/bookings', label: 'Bookings', icon: CalendarDays },
      { to: '/bookings/create', label: 'New Booking', icon: CalendarPlus },
      { to: '/group-bookings', label: 'Group Bookings', icon: Layers },
      { to: '/farmers', label: 'Farmers', icon: Users },
      { to: '/villages', label: 'Villages & Units', icon: MapPin },
      { to: '/fields', label: 'Fields', icon: Sprout },
      { to: '/farmer-groups', label: 'Farmer Groups', icon: UsersRound },
      { to: '/rental-services', label: 'Services & Rates', icon: Wrench },
    ],
  },
  {
    title: 'Fleet Manager',
    items: [
      { to: '/fleet-manager/dashboard', label: 'Fleet Dashboard', icon: Tractor },
      { to: '/schedule', label: 'Schedule Calendar', icon: CalendarDays },
      { to: '/waitlist', label: 'Fair Queue / Waitlist', icon: ListOrdered },
      { to: '/operators', label: 'Operators', icon: UserCog },
      { to: '/operator-leaves', label: 'Operator Leaves', icon: CalendarOff },
      { to: '/travel-times', label: 'Travel Times', icon: Route },
      { to: '/rescheduling', label: 'Weather & Breakdowns', icon: CloudRain },
      { to: '/follow-up-bookings', label: 'Straw Reaper Links', icon: GitBranch },
    ],
  },
];

export function Sidebar({ mobileOpen, onClose }) {
  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 bg-black/40 z-30 lg:hidden" onClick={onClose} />
      )}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-[256px] shrink-0 bg-[#173F35] text-white flex flex-col transition-transform lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-[64px] px-5 flex items-center justify-between border-b border-white/10">
          <Link to="/booking-manager/dashboard" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-[8px] bg-[#287A50] flex items-center justify-center">
              <Tractor className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="text-[15px] font-semibold leading-none">Dharti ERP</div>
              <div className="text-[11px] text-white/65 mt-0.5">Booking & Fleet</div>
            </div>
          </Link>
          <button onClick={onClose} className="lg:hidden text-white/80 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAV_GROUPS.map((group) => (
            <div key={group.title}>
              <div className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/50">
                {group.title}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/bookings' || item.to === '/farmers' || item.to === '/inquiries'}
                      onClick={onClose}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 px-3 py-2 rounded-[8px] text-[13.5px] font-medium transition-colors ${
                          isActive
                            ? 'bg-[#287A50] text-white'
                            : 'text-white/80 hover:bg-white/10 hover:text-white'
                        }`
                      }
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-white/10 text-[11px] text-white/60">
          Dev shell (Daksh layout adapter) · IST (Asia/Kolkata)
        </div>
      </aside>
    </>
  );
}

export function Header({ onMenuClick }) {
  return (
    <header className="h-[64px] bg-white border-b border-[#E2E8E0] px-4 lg:px-6 flex items-center justify-between shrink-0">
      <div className="flex items-center gap-3">
        <button
          onClick={onMenuClick}
          className="lg:hidden p-2 rounded-[8px] hover:bg-[#F6F8F4] text-[#172B22]"
          aria-label="Open menu"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="text-[13px] text-[#64748B] hidden sm:block">
          Dharti Agri Rentals · Indore Operations
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#DCE8D8] text-[#173F35] text-[12px] font-medium">
          <Bell className="w-3.5 h-3.5" /> Simulated Notifications
        </span>
        <div className="flex items-center gap-2 pl-2 border-l border-[#E2E8E0]">
          <div className="w-8 h-8 rounded-full bg-[#173F35] text-white text-[12px] font-semibold flex items-center justify-center">
            UP
          </div>
          <div className="hidden md:block leading-tight">
            <div className="text-[13px] font-medium text-[#172B22]">Udit Patel</div>
            <div className="text-[11px] text-[#64748B]">Booking & Fleet Manager</div>
          </div>
        </div>
      </div>
    </header>
  );
}

export function AppLayout({ children }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <div className="min-h-screen flex bg-[#F6F8F4] text-[#172B22]">
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <div className="flex-1 min-w-0 flex flex-col">
        <Header onMenuClick={() => setMobileOpen(true)} />
        <main className="flex-1 p-[16px] lg:p-[24px] max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

