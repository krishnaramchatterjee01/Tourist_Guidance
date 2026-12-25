import React, { useState, useEffect, useRef } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import logoImg from '../assets/images/logo.png';
import {
  acquireScrollLock,
  releaseScrollLock,
  registerOverlayEscape,
  unregisterOverlayEscape,
  getTopmostOverlayId,
  scheduleSearchFocus
} from '../utils/scrollPolicy';

const NAVBAR_LOCK_OWNER = 'navbar-mobile-menu';
const NAVBAR_OVERLAY_PRIORITY = 9999;

export default function Navbar() {
  const { theme, toggleTheme } = useTheme();
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const cancelFocusRef = useRef(null);
  const mobileCloseBtnRef = useRef(null);
  const openerFocusRef = useRef(null);
  const restoreFocusOnCloseRef = useRef(false);

  useEffect(() => {
    const handleScroll = () => {
      const next = window.scrollY > 40;
      setIsScrolled((prev) => (prev === next ? prev : next));
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Close mobile menu and cancel pending search focus when route changes
  useEffect(() => {
    restoreFocusOnCloseRef.current = false;
    setIsMobileMenuOpen(false);
    releaseScrollLock(NAVBAR_LOCK_OWNER);
    unregisterOverlayEscape(NAVBAR_LOCK_OWNER);
    if (cancelFocusRef.current) {
      cancelFocusRef.current();
      cancelFocusRef.current = null;
    }
  }, [location.pathname, location.search]);

  // Coordinate scroll lock, topmost-only Escape handling, and focus restoration
  useEffect(() => {
    if (!isMobileMenuOpen) {
      releaseScrollLock(NAVBAR_LOCK_OWNER);
      unregisterOverlayEscape(NAVBAR_LOCK_OWNER);
      return undefined;
    }

    openerFocusRef.current = typeof document !== 'undefined' ? document.activeElement : null;
    restoreFocusOnCloseRef.current = false;
    acquireScrollLock(NAVBAR_LOCK_OWNER);
    registerOverlayEscape(NAVBAR_LOCK_OWNER, {
      priority: NAVBAR_OVERLAY_PRIORITY,
      onEscape: () => {
        restoreFocusOnCloseRef.current = true;
        setIsMobileMenuOpen(false);
      },
      restoreFocus: () => {
        mobileCloseBtnRef.current?.focus({ preventScroll: true });
      }
    });

    if (getTopmostOverlayId() === NAVBAR_LOCK_OWNER) {
      mobileCloseBtnRef.current?.focus({ preventScroll: true });
    }

    return () => {
      releaseScrollLock(NAVBAR_LOCK_OWNER);
      const remaining = unregisterOverlayEscape(NAVBAR_LOCK_OWNER);
      if (restoreFocusOnCloseRef.current) {
        restoreFocusOnCloseRef.current = false;
        if (remaining && typeof remaining.restoreFocus === 'function') {
          remaining.restoreFocus();
        } else if (openerFocusRef.current?.isConnected && typeof openerFocusRef.current.focus === 'function') {
          openerFocusRef.current.focus({ preventScroll: true });
        }
      }
    };
  }, [isMobileMenuOpen]);

  useEffect(() => {
    return () => {
      if (cancelFocusRef.current) {
        cancelFocusRef.current();
        cancelFocusRef.current = null;
      }
    };
  }, []);

  const toggleMobileMenu = () => {
    restoreFocusOnCloseRef.current = isMobileMenuOpen;
    setIsMobileMenuOpen((prev) => !prev);
  };

  const dismissMobileMenu = () => {
    restoreFocusOnCloseRef.current = true;
    setIsMobileMenuOpen(false);
  };

  const closeMobileMenuForNav = () => {
    restoreFocusOnCloseRef.current = false;
    setIsMobileMenuOpen(false);
  };

  const handleSearchShortcut = (e) => {
    e.preventDefault();
    if (isMobileMenuOpen) {
      restoreFocusOnCloseRef.current = false;
      setIsMobileMenuOpen(false);
    }
    if (cancelFocusRef.current) {
      cancelFocusRef.current();
      cancelFocusRef.current = null;
    }
    if (location.pathname === '/' || location.pathname === '/index.html') {
      cancelFocusRef.current = scheduleSearchFocus();
    } else {
      navigate('/#search');
    }
  };

  const isHomeActive = location.pathname === '/' || location.pathname === '/index.html';
  const isExploreActive = location.pathname.startsWith('/explore');
  const isStatesActive =
    location.pathname.startsWith('/states') ||
    location.pathname.startsWith('/state') ||
    location.pathname.includes('west-bengal') ||
    location.pathname.startsWith('/district') ||
    location.pathname.startsWith('/places/');
  const isTopPlacesActive = location.pathname.startsWith('/top-places');

  return (
    <>
      {/* ===== 1. FLOATING GLASS NAVBAR ===== */}
      <nav className={`navbar ${isScrolled ? 'scrolled' : ''}`} id="navbar">
        <div className="navbar-inner">
          <Link to="/" className="logo">
            <img src={logoImg} alt="" className="logo-img" />
            <span>Explore India</span>
          </Link>

          <ul className="nav-links">
            <li>
              <NavLink
                to="/"
                end
                data-nav-theme="home"
                className={({ isActive }) => (isActive || isHomeActive ? 'active' : '')}
              >
                Home
              </NavLink>
            </li>
            <li>
              <NavLink
                to="/states"
                data-nav-theme="states"
                className={({ isActive }) => (isActive || isStatesActive ? 'active' : '')}
              >
                States
              </NavLink>
            </li>
            <li>
              <NavLink
                to="/top-places"
                data-nav-theme="top-places"
                className={({ isActive }) => (isActive || isTopPlacesActive ? 'active' : '')}
              >
                Top Places
              </NavLink>
            </li>
            <li>
              <NavLink
                to="/explore"
                data-nav-theme="explore"
                className={({ isActive }) => (isActive || isExploreActive ? 'active' : '')}
              >
                Explore
              </NavLink>
            </li>
          </ul>

          <div className="nav-actions">
            {/* Search icon toggle (focuses homepage search bar) */}
            <button
              className="search-toggle"
              id="search-toggle-btn"
              onClick={handleSearchShortcut}
              aria-label="Open search bar"
              title="Search destinations"
              type="button"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
            </button>

            {/* Theme toggle (Dark / Light) */}
            <button
              className="theme-toggle"
              id="theme-toggle"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              type="button"
            >
              <svg className="sun" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="5"></circle>
                <line x1="12" y1="1" x2="12" y2="3"></line>
                <line x1="12" y1="21" x2="12" y2="23"></line>
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
                <line x1="1" y1="12" x2="3" y2="12"></line>
                <line x1="21" y1="21" x2="23" y2="12"></line>
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
              </svg>
              <svg className="moon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
              </svg>
            </button>

            {/* Hamburger toggle */}
            <button
              className={`hamburger ${isMobileMenuOpen ? 'active' : ''}`}
              id="hamburger-btn"
              onClick={toggleMobileMenu}
              aria-label="Toggle navigation menu"
              aria-expanded={isMobileMenuOpen}
              type="button"
            >
              <span></span>
              <span></span>
              <span></span>
            </button>
          </div>
        </div>
      </nav>

      {/* ===== 2. MOBILE MENU OVERLAY ===== */}
      <div className={`mobile-menu ${isMobileMenuOpen ? 'active' : ''}`} id="mobile-menu" aria-hidden={!isMobileMenuOpen}>
        <button
          ref={mobileCloseBtnRef}
          className="mobile-menu-close"
          id="mobile-menu-close"
          onClick={dismissMobileMenu}
          aria-label="Close menu"
          type="button"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
        <NavLink
          to="/"
          end
          data-nav-theme="home"
          onClick={closeMobileMenuForNav}
          className={({ isActive }) => `mobile-nav-link ${isActive || isHomeActive ? 'active' : ''}`}
        >
          Home
        </NavLink>
        <NavLink
          to="/states"
          data-nav-theme="states"
          onClick={closeMobileMenuForNav}
          className={({ isActive }) => `mobile-nav-link ${isActive || isStatesActive ? 'active' : ''}`}
        >
          States
        </NavLink>
        <NavLink
          to="/top-places"
          data-nav-theme="top-places"
          onClick={closeMobileMenuForNav}
          className={({ isActive }) => `mobile-nav-link ${isActive || isTopPlacesActive ? 'active' : ''}`}
        >
          Top Places
        </NavLink>
        <NavLink
          to="/explore"
          data-nav-theme="explore"
          onClick={closeMobileMenuForNav}
          className={({ isActive }) => `mobile-nav-link ${isActive || isExploreActive ? 'active' : ''}`}
        >
          Explore
        </NavLink>
      </div>
    </>
  );
}
