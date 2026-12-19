import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  MapPin,
  PlusCircle,
  CalendarClock,
  ClipboardCheck,
  Wrench,
  BookOpen,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext.jsx';
import LanguageChoiceModal from './LanguageChoiceModal.jsx';

export default function FarmerPortalShell({ children }) {
  const { t } = useLanguage();

  const bottomItems = [
    { to: '/farmer/dashboard', label: t('navDashboard'), icon: LayoutDashboard },
    { to: '/farmer/fields', label: t('navFields'), icon: MapPin },
    { to: '/farmer/book', label: t('navBook'), icon: PlusCircle },
    { to: '/farmer/bookings', label: t('navBookings'), icon: CalendarClock },
    { to: '/farmer/verifications', label: t('navVerifications'), icon: ClipboardCheck },
    { to: '/farmer/tools', label: t('navTools'), icon: Wrench },
    { to: '/farmer/finance', label: t('navFinance'), icon: BookOpen },
  ];

  return (
    <div className="pb-20 lg:pb-0">
      <LanguageChoiceModal />
      {children}

      {/* Mobile-first sticky bottom navigation bar */}
      <nav
        aria-label="Farmer quick navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around overflow-x-auto border-t border-border bg-card px-1 py-1.5 shadow-lg lg:hidden"
      >
        {bottomItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex min-w-[54px] flex-col items-center gap-0.5 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors ${
                  isActive ? 'bg-secondary/70 text-primary' : 'text-muted hover:text-ink'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="max-w-[60px] truncate">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
