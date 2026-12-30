import { NavLink } from 'react-router-dom'
import { Activity, BarChart3, CalendarDays, ChevronRight, LayoutDashboard, LogOut, Menu, Settings, Utensils, X, Zap, GraduationCap, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { usePersonalPreferences } from '../hooks/usePersonalPreferences'
const nav = [
  { label: 'Dashboard', to: '/', icon: LayoutDashboard },
  { label: 'Workspace', to: '/workspace', icon: UsersRound },
  { label: 'Workout planner', to: '/workouts', icon: CalendarDays },
  { label: 'Progress', to: '/progress', icon: BarChart3 },
  { label: 'Goals', to: '/goals', icon: Activity },
  { label: 'Nutrition', to: '/nutrition', icon: Utensils },
  { label: 'College day', to: '/college', icon: GraduationCap },
]
export function Sidebar({ mobileOpen, close }) {
  const { user, signOut } = useAuth()
  const { displayName } = usePersonalPreferences(user?.id)
  const [logoutError, setLogoutError] = useState('')
  async function handleLogout() {
    setLogoutError('')
    try { await signOut() } catch { setLogoutError('Could not sign out. Please try again.') }
  }
  return <>
    {mobileOpen && <button aria-label="Close menu" className="scrim" onClick={close}/>}
    <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><Activity size={19}/></div><span>FIT<span className="lime">TRACK</span></span><button className="icon-button mobile-close" onClick={close} aria-label="Close menu"><X size={19}/></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="side-nav">{nav.map(({label,to,icon:Icon})=><NavLink key={to} end={to==='/'} to={to} onClick={close} className={({isActive})=>`nav-item ${isActive?'active':''}`}><Icon size={18}/><span>{label}</span>{label==='Dashboard'&&<span className="nav-dot"/>}</NavLink>)}</nav>
      <div className="sidebar-bottom"><div className="upgrade-card"><div className="upgrade-icon"><Zap size={17}/></div><p>Your journey,<br/>at your pace.</p><span>Every rep counts.</span></div><NavLink to="/settings" onClick={close} className={({isActive})=>`nav-item ${isActive?'active':''}`}><Settings size={18}/><span>Settings</span></NavLink><button className="nav-item" onClick={handleLogout}><LogOut size={18}/><span>Sign out</span></button>{logoutError && <div className="logout-error" role="alert">{logoutError}</div>}</div>
      <div className="profile-chip"><div className="avatar">{(displayName?.[0] || user?.email?.[0] || 'Y').toUpperCase()}</div><div className="profile-copy"><strong>{displayName || user?.email || 'Your profile'}</strong><span>Personal space</span></div><span className="online-dot"/></div>
    </aside>
  </>
}
export function Topbar({onMenu, eyebrow='YOUR SPACE'}) { return <header className="topbar"><button className="icon-button menu-button" onClick={onMenu} aria-label="Open navigation"><Menu size={21}/></button><div className="top-crumb">{eyebrow}</div><div className="topbar-right"><span className="today-pill"><span className="live-dot"/> Your progress, your pace</span><div className="avatar small-avatar">Y</div></div></header> }
export function Shell({children, eyebrow}) { const [open,setOpen]=useState(false); return <div className="app-shell"><Sidebar mobileOpen={open} close={()=>setOpen(false)}/><main className="main-area"><Topbar onMenu={()=>setOpen(true)} eyebrow={eyebrow}/><div className="page-content">{children}</div></main></div> }
export function PageHeading({kicker,title,children}) { return <div className="page-heading"><div><div className="eyebrow">{kicker}</div><h1>{title}</h1></div>{children&&<div className="heading-extra">{children}</div>}</div> }
export function ComingSoon({icon:Icon=Activity,title,description}) { return <div className="empty-panel"><div className="empty-icon"><Icon size={22}/></div><h3>{title}</h3><p>{description}</p><span className="status-tag"><span className="live-dot"/> READY WHEN YOU ARE</span></div> }
export function SectionLink({to,children}) { return <NavLink className="text-link" to={to}>{children}<ChevronRight size={15}/></NavLink> }
