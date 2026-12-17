import { useEffect, useRef, useState } from 'react'
import { NavLink } from 'react-router'
import { Mail, ShoppingBag, UserRound } from 'lucide-react'
import { dashboardPath, useAuth } from '../context/AuthContext'
import { useCart } from '../hooks/useCart'
import { clinicContact } from '../clinicContact'
import { ContactModal } from './ContactModal'
import styles from './Header.module.scss'

const shopLink = { path: '/shop', label: 'Shop' }

const menuGroups = [
  {
    label: 'Treatments',
    links: [
      { path: '/treatments', label: 'All Treatments' },
      { path: '/acne-program', label: 'Acne Program' },
      { path: '/before-after', label: 'Before / After' },
    ],
  },
  {
    label: 'About',
    links: [
      { path: '/about', label: 'About the Clinic' },
      { path: '/about-angura', label: 'About Angura' },
      { path: '/diplomas', label: 'Diplomas' },
      { path: '/our-partners', label: 'Our Partners' },
      { path: '/contact', label: 'Contact' },
    ],
  },
]

export const destinationLinks = [
  shopLink,
  ...menuGroups.flatMap((group) => group.links),
  { path: '/book-appointment', label: 'Book Appointment' },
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
  const { user } = useAuth()
  const { data: cart } = useCart()
  const count = cart?.count ?? 0
  const profilePath = user ? dashboardPath(user.role) : '/login'
  const profileLabel = user ? 'My account' : 'Sign in'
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
      <NavLink to="/book-appointment" className={styles.consultation} onClick={closeMenus}>
        First visit? Schedule a consultation
      </NavLink>
      <header className={`${styles.header} ${headerHidden ? styles.headerHidden : ''}`} data-scrolled={awayFromTop} onKeyDown={(event) => {
        if (event.key === 'Escape' && (openGroup || menuOpen)) {
          const controlId = openGroup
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
          <NavLink to="/" end onClick={closeMenus}>Home</NavLink>
          <NavLink to="/book-appointment" className={styles.desktopBooking} onClick={closeMenus}>
            Book Now
          </NavLink>
          {menuGroups.map(({ label, links }, index) => (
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
                  <NavLink key={path} to={path} onClick={closeMenus}>{linkLabel}</NavLink>
                ))}
              </div>
            </div>
          ))}
          <NavLink to={shopLink.path} onClick={closeMenus}>{shopLink.label}</NavLink>
          <NavLink to={profilePath} className={styles.mobileProfile} onClick={closeMenus}>
            <UserRound size={20} aria-hidden="true" /> {profileLabel}
          </NavLink>
          <a href={clinicContact.instagramUrl} aria-label="Instagram" className={styles.mobileInstagram} onClick={closeMenus}>
            <InstagramIcon />
          </a>
        </nav>
        <div className={styles.actions}>
          <NavLink to={profilePath} className={styles.profile} aria-label={profileLabel} onClick={closeMenus}>
            <UserRound size={20} aria-hidden="true" />
          </NavLink>
          <button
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
          </button>
          <a href={clinicContact.instagramUrl} aria-label="Instagram" className={styles.instagram} onClick={closeMenus}>
            <InstagramIcon />
          </a>
          <NavLink to="/cart" className={styles.cart} aria-label={`Shopping cart, ${count} ${count === 1 ? 'item' : 'items'}`} onClick={closeMenus}>
            <ShoppingBag size={20} aria-hidden="true" />
            <span className={styles.cartCount} aria-hidden="true">{count > 99 ? '99+' : count}</span>
          </NavLink>
          <NavLink to="/book-appointment" className={styles.booking} onClick={closeMenus}>Book Appointment</NavLink>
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
        <NavLink to="/" className={styles.brand} onClick={closeMenus}>Viva Derma</NavLink>
      </header>
      <ContactModal open={contactOpen} onClose={() => setContactOpen(false)} />
    </>
  )
}
