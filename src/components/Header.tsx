import { useEffect, useRef, useState } from 'react'
import { NavLink } from 'react-router'
import { Mail, ShoppingBag, UserRound } from 'lucide-react'
import { dashboardPath, useAuth } from '../context/AuthContext'
import { useShopPreview, useBookingPreview, usePublicRelease } from '../context/ReleaseContext'
import { useCart } from '../hooks/useCart'
import { clinicContact } from '../clinicContact'
import { ContactModal } from './ContactModal'
import styles from './Header.module.scss'

const publicSite = 'https://vivadermaclinic.com'

const shopLink = { path: '/shop', label: 'Shop' }

const menuGroups = [
  {
    label: 'Treatments',
    links: [
      { path: '/treatments', label: 'All Treatments' },
      { path: '/acne-program', label: 'Acne Program' },
    ],
  },
  {
    label: 'About',
    links: [
      { path: '/about-angura', label: 'About Angura' },
      { path: '/diplomas', label: 'Diplomas' },
      { path: '/our-partners', label: 'Our Partners' },
      { path: '/contact', label: 'Contact' },
    ],
  },
]

function InstagramIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
    </svg>
  )
}

export function Header() {
  const publicOnly = usePublicRelease()
  const shop = useShopPreview()
  if (useBookingPreview() && !shop) return <BookingHeader />
  return publicOnly ? <HeaderContent publicOnly /> : <AccountHeader />
}

function BookingHeader() {
  const { user } = useAuth()
  return <HeaderContent publicOnly={false} booking
    profilePath={user ? dashboardPath(user.role) : '/login'} profileLabel={user?.role === 'ADMIN' ? 'Dashboard' : user ? 'My Account' : 'Sign in'} />
}

function AccountHeader() {
  const shop = useShopPreview()
  const { user } = useAuth()
  const { data: cart } = useCart()
  const count = cart?.count ?? 0
  const profilePath = user ? dashboardPath(user.role) : '/login'
  const profileLabel = user?.role === 'ADMIN' ? 'Dashboard' : user ? 'My Account' : 'Sign in'
  return <HeaderContent publicOnly={false} booking={shop} count={count} profilePath={profilePath} profileLabel={profileLabel} />
}

function HeaderContent({ booking = false, publicOnly, count = 0, profilePath = '/login', profileLabel = 'Sign in' }: { booking?: boolean; publicOnly: boolean; count?: number; profilePath?: string; profileLabel?: string }) {
  const shop = useShopPreview()
  const portal = booking && !shop
  const accountLinks = profilePath === '/login' ? <>
    <NavLink to="/login" onClick={closeMenus}>Login</NavLink>
    <NavLink to="/register" onClick={closeMenus}>Sign Up</NavLink>
  </> : <NavLink to={profilePath} onClick={closeMenus}>{profileLabel}</NavLink>
  const [contactOpen, setContactOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const openGroupRef = useRef<HTMLDivElement>(null)
  const [scrolledDown, setScrolledDown] = useState(false)
  const [awayFromTop, setAwayFromTop] = useState(false)

  useEffect(() => {
    const hideAfter = 64
    let previousY = Math.max(0, window.scrollY)
    let scrollStart = previousY

    function handleScroll() {
      const currentY = Math.max(0, window.scrollY)
      setAwayFromTop(currentY > 0)

      if (currentY < previousY || currentY === 0) {
        scrollStart = currentY
        setScrolledDown(false)
      } else if (currentY - scrollStart >= hideAfter) {
        setScrolledDown(true)
      }

      previousY = currentY
    }

    handleScroll()
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  const headerHidden = scrolledDown && !menuOpen && !openGroup && !contactOpen

  useEffect(() => {
    if (!openGroup) return

    function closeGroupOnOutsidePress(event: PointerEvent) {
      if (event.target instanceof Node && !openGroupRef.current?.contains(event.target)) {
        setOpenGroup(null)
      }
    }

    document.addEventListener('pointerdown', closeGroupOnOutsidePress)
    return () => document.removeEventListener('pointerdown', closeGroupOnOutsidePress)
  }, [openGroup])

  function closeMenus() {
    setMenuOpen(false)
    setOpenGroup(null)
  }

  return (
    <>
      {!portal && <NavLink to={publicOnly ? '/website-information' : '/book-appointment'} className={styles.consultation} onClick={closeMenus}>
        {publicOnly ? 'Online purchases and booking are currently unavailable' : 'First visit? Schedule a consultation'}
      </NavLink>}
      <header className={`${styles.header} ${headerHidden ? styles.headerHidden : ''}`} data-scrolled={awayFromTop} onKeyDown={(event) => {
        if (event.key === 'Escape' && (openGroup || menuOpen)) {
          const controlId = openGroup === 'Account' ? 'account-toggle' : openGroup
            ? `group-${menuGroups.findIndex((group) => group.label === openGroup)}`
            : 'menu-toggle'

          if (openGroup) setOpenGroup(null)
          else setMenuOpen(false)

          document.getElementById(controlId)?.focus()
        }
      }}>
        <nav
          id="site-navigation"
          aria-label="Main navigation"
          className={`${styles.navigation} ${menuOpen ? styles.navigationOpen : ''}`}
        >
          <NavLink to={booking ? "https://vivadermaclinic.com/" : "/"} end onClick={closeMenus}>Home</NavLink>
          {!publicOnly && !portal && <NavLink to="/book-appointment" className={styles.desktopBooking} onClick={closeMenus}>
            Book Now
          </NavLink>}
          {(!booking || portal) && menuGroups.map(({ label, links }, index) => (
            <div key={label} ref={openGroup === label ? openGroupRef : null} className={styles.group} onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                setOpenGroup((current) => current === label ? null : current)
              }
            }}>
              <button
                id={`group-${index}`}
                type="button"
                className={styles.groupToggle}
                aria-expanded={openGroup === label}
                aria-controls={`group-links-${index}`}
                onClick={() => setOpenGroup(openGroup === label ? null : label)}
              >
                {label}<span className={styles.chevron} aria-hidden="true" />
              </button>
              <div id={`group-links-${index}`} className={styles.dropdown} hidden={openGroup !== label}>
                {links.map(({ path, label: linkLabel }) => (
                  <NavLink key={path} to={portal ? publicSite + path : path} onClick={closeMenus}>{linkLabel}</NavLink>
                ))}
              </div>
            </div>
          ))}
          <NavLink to={portal ? publicSite + shopLink.path : shopLink.path} onClick={closeMenus}>{shopLink.label}</NavLink>
          {portal && <div className={styles.mobileAccess}>
            {accountLinks}
            <NavLink to="/book-appointment" onClick={closeMenus}>Book Appointment</NavLink>
          </div>}
          {!publicOnly && !portal && <NavLink to={profilePath} className={styles.mobileProfile} onClick={closeMenus}>
            <UserRound size={20} aria-hidden="true" /> {profileLabel}
          </NavLink>}
          <a href={clinicContact.instagramUrl} aria-label="Instagram" className={styles.mobileInstagram} onClick={closeMenus}>
            <InstagramIcon />
          </a>
        </nav>
        <div className={styles.actions}>
          {portal && <>
            <NavLink className={styles.request} to="/book-appointment" onClick={closeMenus}>Book Appointment</NavLink>
            <a href={publicSite + '/contact'} className={styles.mail} aria-label="Contact Viva Derma"><Mail size={20} aria-hidden="true" /></a>
          </>}
          {!publicOnly && !portal && <NavLink to={profilePath} className={styles.profile} aria-label={profileLabel} onClick={closeMenus}>
            <UserRound size={20} aria-hidden="true" />
          </NavLink>}
          {booking ? null : publicOnly ? <NavLink to="/contact" className={styles.mail} aria-label="Contact Viva Derma" onClick={closeMenus}><Mail size={20} aria-hidden="true" /></NavLink> : <button
            type="button"
            className={styles.mail}
            aria-label="Open contact form"
            aria-haspopup="dialog"
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              closeMenus()
              setContactOpen(true)
            }}
          >
            <Mail size={20} aria-hidden="true" />
          </button>}
          <a href={clinicContact.instagramUrl} aria-label="Instagram" className={styles.instagram} onClick={closeMenus}>
            <InstagramIcon />
          </a>
          {portal && <div className={styles.account} ref={openGroup === 'Account' ? openGroupRef : null}
            onBlur={event => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                setOpenGroup(current => current === 'Account' ? null : current)
              }
            }}>
            <button type="button" id="account-toggle" aria-label="Account" aria-expanded={openGroup === 'Account'}
              aria-controls="account-links" onClick={() => {
                setMenuOpen(false)
                setOpenGroup(current => current === 'Account' ? null : 'Account')
              }}>
              <UserRound size={21} strokeWidth={1.65} aria-hidden="true" />
            </button>
            <nav id="account-links" aria-label="Account links" className={styles.dropdown} hidden={openGroup !== 'Account'}>
              {accountLinks}
            </nav>
          </div>}
          {!publicOnly && !portal && <><NavLink to="/cart" className={styles.cart} aria-label={`Shopping cart, ${count} ${count === 1 ? 'item' : 'items'}`} onClick={closeMenus}>
            <ShoppingBag size={20} aria-hidden="true" />
            <span className={styles.cartCount} aria-hidden="true">{count > 99 ? '99+' : count}</span>
          </NavLink>
          <NavLink to="/book-appointment" className={styles.booking} onClick={closeMenus}>Book Appointment</NavLink></>}
          <button
            id="menu-toggle"
            type="button"
            className={styles.menuToggle}
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={menuOpen}
            aria-controls="site-navigation"
            onClick={() => {
              if (menuOpen) {
                closeMenus()
              } else {
                setOpenGroup(null)
                setMenuOpen(true)
                requestAnimationFrame(() => {
                  document.querySelector<HTMLElement>('#site-navigation a')?.focus()
                })
              }
            }}
          >
            <span aria-hidden="true" />
          </button>
        </div>
        <NavLink to={booking ? "https://vivadermaclinic.com/" : "/"} className={styles.brand} onClick={closeMenus}>Viva Derma</NavLink>
      </header>
      {!booking && !publicOnly && <ContactModal open={contactOpen} onClose={() => setContactOpen(false)} />}
    </>
  )
}
