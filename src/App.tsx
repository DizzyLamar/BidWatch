import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { api, auth, supabase } from './platform';
import {
  Archive,
  Activity,
  Bell,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronLeft,
  ClipboardList,
  FileText,
  Globe2,
  LayoutDashboard,
  LogOut,
  Menu,
  MoreVertical,
  Paperclip,
  Plus,
  Search,
  Settings,
  Shield,
  UserCircle,
  Info,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
const AdminPanel = lazy(() => import('./AdminPanel'));
const ProcurementOperations = lazy(() => import('./ProcurementOperations'));
import { cachedGet, clearApiCache, invalidateApiCache } from './api-cache';
import { applySeo } from './seo';
import Opportunities from './Opportunities';
import BidWorkspace from './BidWorkspace';

type Role = 'Member' | 'Authorised' | 'Admin';
type Organisation = { id: string; name: string; slug: string; roleName: string };
type OrganisationInvitation = { id: string; organisationId: string; organisationName: string; roleName: string; invitedAt: string };
type Status =
  | 'New'
  | 'Reviewing'
  | 'Pursuing'
  | 'Preparing'
  | 'Ready to Submit'
  | 'Applied'
  | 'Declined';
type Tender = {
  id: string;
  title: string;
  organisation: string;
  reference?: string;
  description?: string;
  deadline: string;
  source?: string;
  url?: string;
  category?: string;
  status: Status;
  assigneeId?: string;
  submittedBy: string;
  submittedAt: string;
  notes?: string;
  submissionReference?: string;
  submissionMethod?: string;
  submissionReceiptUrl?: string;
  submissionNotes?: string;
  appliedBy?: string;
  appliedAt?: string;
  revision?: number;
};
type Attachment = {
  id: string;
  tenderId: string;
  filename: string;
  mimeType: string;
  size: number;
  path: string;
  uploadedBy: string;
  uploadedAt: string;
};
type Activity = {
  id: string;
  tenderId: string;
  actorName: string;
  action: string;
  detail?: string;
  createdAt: string;
};
type User = {
  id: string;
  email: string;
  name: string;
  role: string;
  isPlatformAdmin?: boolean;
  onboardingCompleted?: boolean;
  roleId?: string;
  permissions?: string[];
  canMarkApplied?: boolean;
  active: boolean;
  status?: string;
  lastSeenAt?: string;
};
type Notice = {
  id: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
};
type OpportunityUpdate = {
  id: string;
  title?: string;
  organisation?: string;
  reference?: string;
  deadline?: string;
  description?: string;
  noticeType?: string;
  url?: string;
  sourceId: string;
  source: string;
  sourceUrl: string;
  matchedTerms?: string[];
  alsoListedOn?: string[];
  state: 'new' | 'imported' | 'dismissed';
  firstSeenAt: string;
  lastSeenAt: string;
  importedTenderId?: string;
};
type BidHistory = {
  id: string;
  originalTenderId: string;
  title: string;
  organisation: string;
  reference: string;
  description: string;
  deadline: string;
  source: string;
  url: string;
  category: string;
  status: string;
  submittedAt: string;
  notes: string;
  submissionReference?: string;
  appliedAt?: string;
  deletedAt: string;
  attachmentCount: number;
};

const STATUSES: Status[] = [
  'New',
  'Reviewing',
  'Pursuing',
  'Preparing',
  'Ready to Submit',
  'Applied',
  'Declined',
];
const CATEGORIES = [
  'Cybersecurity',
  'Software Development',
  'ICT Infrastructure',
  'IT Support',
  'Data & Analytics',
  'Consulting',
  'Other',
];
const ACCEPT =
  '.pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.png,.jpg,.jpeg,.txt,.zip';

function urgency(deadline: string) {
  const diff = new Date(deadline).getTime() - Date.now();
  const days = Math.ceil(diff / 86400000);
  if (diff < 0) return { label: 'Overdue', tone: 'danger' };
  if (days <= 1)
    return { label: days === 0 ? 'Due today' : 'Due tomorrow', tone: 'danger' };
  if (days <= 3) return { label: `Due in ${days} days`, tone: 'danger' };
  if (days <= 7) return { label: `Due in ${days} days`, tone: 'warn' };
  if (days <= 14) return { label: `Due in ${days} days`, tone: 'neutral' };
  return { label: `Due in ${days} days`, tone: 'muted' };
}
function fmtDate(v?: string) {
  return v
    ? new Date(v).toLocaleString([], {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';
}
function initials(name: string) {
  return name
    .split(' ')
    .map(x => x[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

function routeFromHash() {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const parts = raw.split('/').filter(Boolean);
  const first = parts[0] || 'dashboard';
  if (first === 'bids' && parts[1]) return { view: 'bids', tenderId: parts[1] };
  if (first === 'bids') return { view: 'bids' };
  if (first === 'history') return { view: 'history' };
  if (first === 'mine') return { view: 'mine' };
  if (first === 'notifications') return { view: 'notifications' };
  if (first === 'opportunities') return { view: 'opportunities' };
  if (first === 'procurement-operations') return { view: 'procurement-operations' };
  if (first === 'insights') return { view: 'insights' };
  if (first === 'add') return { view: 'add' };
  if (first === 'profile') return { view: 'profile' }; if (first === 'settings') return { view: 'settings' }; if (first === 'about') return { view: 'about' }; if (first === 'admin') return { view: 'admin', adminTab: parts[1] || 'users' };
  return { view: 'dashboard' };
}

export default function App() {
  const [user, setUser] = useState<any>(null);
  const [passwordRecovery, setPasswordRecovery] = useState(() => window.location.hash.includes('type=recovery'));
  const [profile, setProfile] = useState<User | null>(null);
  const [organisationChoices, setOrganisationChoices] = useState<Organisation[]>([]);
  const [pendingInvitations, setPendingInvitations] = useState<OrganisationInvitation[]>([]);
  const [activeOrganisationId, setActiveOrganisationId] = useState('');
  const [pendingOrganisationId, setPendingOrganisationId] = useState('');
  const [organisationReady, setOrganisationReady] = useState(false);
  const [organisationError, setOrganisationError] = useState('');
  const [view, setView] = useState(() => routeFromHash().view);
  const [adminTab, setAdminTab] = useState(() => routeFromHash().adminTab || 'users');
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [permissionMeta, setPermissionMeta] = useState<any[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [categoryRecords, setCategoryRecords] = useState<Array<{id:string;name:string;active:boolean}>>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [opportunityUpdates, setOpportunityUpdates] = useState<OpportunityUpdate[]>([]);
  const [history, setHistory] = useState<BidHistory[]>([]);
  const [selected, setSelected] = useState<Tender | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeKind, setNoticeKind] = useState<'success' | 'error' | 'warning'>('error');
  function showNotice(message: string, kind?: 'success' | 'error' | 'warning') {
    const inferred = kind || (/failed|could not|cannot|denied|invalid|error|not found|suspended/i.test(message) ? 'error' : 'success');
    setNoticeKind(inferred);
    setNotice(message);
  }
  const [mobileNav, setMobileNav] = useState(false);
  const [kpis, setKpis] = useState<Record<string, any>>({});
  const [showOnboarding, setShowOnboarding] = useState(false); const [showNotifications, setShowNotifications] = useState(false); const [showProfileMenu, setShowProfileMenu] = useState(false); const profileMenuRef = useRef<HTMLDivElement>(null); const notificationRef = useRef<HTMLDivElement>(null);

  const refreshInFlight = useRef<Promise<void> | null>(null);

  async function refresh(force = false) {
    if (force) invalidateApiCache();
    if (refreshInFlight.current) return refreshInFlight.current;

    const run = (async () => {
      try {
        const [me, ts, cfg, historyResponse, opportunityResponse, kpiResponse] = await Promise.all([
          cachedGet('/api/me', 10000),
          cachedGet('/api/tenders', 5000),
          cachedGet('/api/config', 300000),
          cachedGet('/api/history', 15000),
          cachedGet('/api/opportunities/updates', 15000),
          cachedGet('/api/kpis', 15000),
        ]);
        setLoadError('');
        setProfile(me.data.user);
        setShowOnboarding(me.data.user.onboardingCompleted !== true);
        setTenders(ts.data.tenders);
        setHistory(historyResponse.data.history || []);
        setOpportunityUpdates((opportunityResponse.data.updates || []).filter((item: OpportunityUpdate) => item.state !== 'dismissed'));
        if (me.data.user.permissions?.includes('notifications.view')) {
          try {
            const ns = await cachedGet('/api/notifications', 10000);
            setNotices(ns.data.notifications || []);
          } catch {
            setNotices([]);
          }
        } else {
          setNotices([]);
        }
        setKpis(kpiResponse.data.kpis || {});
        setCategories(cfg.data.categories);
        setCategoryRecords(cfg.data.categoryRecords || []);
        if (me.data.user.permissions?.includes('users.view') || me.data.user.permissions?.includes('users.manage')) {
          const adminUsers = await cachedGet('/api/admin/users', 30000);
          setUsers(adminUsers.data.users);
        }
        if (me.data.user.permissions?.includes('roles.view') || me.data.user.permissions?.includes('roles.manage') || me.data.user.permissions?.includes('users.manage')) {
          const access = (await cachedGet('/api/admin/roles', 30000)).data;
          setRoles(access.roles);
          setPermissionMeta(access.permissions);
        }
      } catch (e: any) {
        const message = e?.status >= 500 ? 'BidWatch is temporarily unavailable. Please try again.' : e?.message || 'Could not load BidWatch.';
        setLoadError(message);
        showNotice(message, 'error');
      } finally {
        setLoading(false);
      }
    })();

    refreshInFlight.current = run;
    try {
      await run;
    } finally {
      if (refreshInFlight.current === run) refreshInFlight.current = null;
    }
  }
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(event => {
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
    });
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => {
    (async () => {
      try {
        const u = await auth.getUser();
        if (u) setUser(u);
        else setLoading(false);
      } catch {
        setLoading(false);
      }
    })();
  }, []);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const [response, invitationResponse] = await Promise.all([
          api.get('/api/organisations'),
          api.get('/api/invitations').catch(() => ({ data: { invitations: [] } })),
        ]);
        const choices: Organisation[] = response.data.organisations || [];
        if (cancelled) return;
        setOrganisationChoices(choices);
        setPendingInvitations(invitationResponse.data.invitations || []);
        const saved = api.getOrganisationId();
        const selected = choices.find(item => item.id === saved);
        const initial = selected || (choices.length === 1 ? choices[0] : null);
        if (initial) {
          api.setOrganisationId(initial.id);
          setActiveOrganisationId(initial.id);
          setPendingOrganisationId(initial.id);
          setOrganisationError('');
          setOrganisationReady(true);
        } else {
          api.setOrganisationId(null);
          setOrganisationReady(false);
          setLoading(false);
          setOrganisationError(choices.length
            ? 'Choose the organisation you want to work in.'
            : 'You do not have a workspace yet. Create one below or accept an invitation if you have been invited.');
        }
      } catch (e: any) {
        if (cancelled) return;
        setOrganisationReady(false);
        setLoading(false);
        setOrganisationError(e?.message || 'Could not load your organisation memberships.');
      }
    })();
    return () => { cancelled = true; };
  }, [user]);
  useEffect(() => {
    if (user && organisationReady) refresh();
  }, [user, organisationReady]);
  useEffect(() => {
    applySeo(view, Boolean(user), selected?.title);
  }, [view, user, selected?.title]);
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (showProfileMenu && profileMenuRef.current && !profileMenuRef.current.contains(target)) setShowProfileMenu(false);
      if (showNotifications && notificationRef.current && !notificationRef.current.contains(target)) setShowNotifications(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [showProfileMenu, showNotifications]);
  useEffect(() => { const onHashChange = () => {
      const route = routeFromHash();
      setView(route.view);
      setAdminTab(route.adminTab || 'users');
      if (route.view !== 'bids' || !route.tenderId) setSelected(null);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  useEffect(() => {
    const route = routeFromHash();
    if (route.tenderId && tenders.length && !selected) {
      const tender = tenders.find(t => t.id === route.tenderId);
      if (tender) openTender(tender, false);
    }
  }, [tenders, selected]);
  function navigate(path: string) {
    window.location.hash = path.startsWith('#') ? path : `#/${path.replace(/^\//, '')}`;
  }

  async function signIn() {
    try {
      await auth.signIn();
    } catch (e: any) {
      setNotice(
        e?.code === 'popup_blocked'
          ? 'Allow popups to sign in.'
          : e?.code === 'popup_closed'
            ? 'Sign-in cancelled.'
            : 'Sign-in failed.'
      );
    }
  }
  async function signOut() {
    await auth.signOut();
    clearApiCache();
    setUser(null);
    setProfile(null);
    setOrganisationChoices([]);
    setActiveOrganisationId('');
    setPendingOrganisationId('');
    setOrganisationReady(false);
    setOrganisationError('');
    setShowOnboarding(false);
  }
  function chooseOrganisation() {
    const selected = organisationChoices.find(item => item.id === pendingOrganisationId);
    if (!selected) return;
    api.setOrganisationId(selected.id);
    setActiveOrganisationId(selected.id);
    setOrganisationReady(true);
    setOrganisationError('');
    setLoading(true);
    clearApiCache();
  }

  async function acceptInvitation(invitationId: string) {
    setOrganisationError('');
    try {
      const accepted = await api.post(`/api/invitations/${encodeURIComponent(invitationId)}/accept`, {});
      const response = await api.get('/api/organisations');
      const choices: Organisation[] = response.data.organisations || [];
      setOrganisationChoices(choices);
      setPendingInvitations(current => current.filter(item => item.id !== invitationId));
      const selected = choices.find(item => item.id === accepted.data.organisationId) || (choices.length === 1 ? choices[0] : null);
      if (selected && choices.length === 1) {
        api.setOrganisationId(selected.id);
        setActiveOrganisationId(selected.id);
        setPendingOrganisationId(selected.id);
        setOrganisationReady(true);
        setLoading(true);
        clearApiCache();
      } else {
        api.setOrganisationId(null);
        setPendingOrganisationId(selected?.id || '');
        setOrganisationReady(false);
        setLoading(false);
        setOrganisationError('Invitation accepted. Choose the organisation you want to open.');
      }
    } catch (cause: any) {
      setOrganisationError(cause?.message || 'We could not accept that invitation. Please ask the organisation administrator to resend it.');
      throw cause;
    }
  }

  async function createOrganisation(details: { name: string; country: string; industry?: string; size?: string; website?: string }) {
    setOrganisationError('');
    try {
      const response = await api.post('/api/organisations', details);
      const choices: Organisation[] = response.data.organisations || [];
      const created = response.data.organisation as Organisation | undefined;
      if (!created || !choices.some(item => item.id === created.id)) {
        throw new Error('Your workspace was created, but we could not load it. Refresh to continue.');
      }
      setOrganisationChoices(choices);
      api.setOrganisationId(created.id);
      setActiveOrganisationId(created.id);
      setPendingOrganisationId(created.id);
      setOrganisationReady(true);
      setLoading(true);
      clearApiCache();
    } catch (cause: any) {
      setOrganisationError(cause?.message || 'We could not create your organisation. Please try again.');
      throw cause;
    }
  }

  async function finishOnboarding() {
    try {
      await api.put('/api/me/onboarding', { completed: true });
      setShowOnboarding(false);
      showNotice('You are ready to use BidWatch.', 'success');
    } catch {
      setShowOnboarding(false);
      showNotice('Your introduction could not be saved. You can continue using BidWatch.', 'warning');
    }
  }

  const filtered = useMemo(
    () =>
      tenders
        .filter(t => {
          const q = query.toLowerCase();
          const matchesQ =
            !q ||
            [t.title, t.organisation, t.reference, t.description]
              .join(' ')
              .toLowerCase()
              .includes(q);
          return (
            matchesQ &&
            (statusFilter === 'All' || t.status === statusFilter) &&
            (categoryFilter === 'All' || t.category === categoryFilter)
          );
        })
        .sort(
          (a, b) =>
            new Date(a.deadline).getTime() - new Date(b.deadline).getTime()
        ),
    [tenders, query, statusFilter, categoryFilter]
  );

  async function openTender(t: Tender, push = true) {
    if (push) navigate(`bids/${t.id}`);
    setView('bids');
    setSelected(t);
    const [a, h] = await Promise.all([
      cachedGet(`/api/tenders/${t.id}/attachments`, 10000),
      cachedGet(`/api/tenders/${t.id}/activity`, 10000),
    ]);
    setAttachments(a.data.attachments);
    setActivities(h.data.activities);
  }
  async function markRead(id: string) {
    try {
      await api.post(`/api/notifications/${id}/read`, {});
      invalidateApiCache(['/api/notifications']);
      setNotices(n => n.map(x => (x.id === id ? { ...x, read: true } : x)));
    } catch {
      showNotice('Could not update the notification. Please try again.', 'error');
    }
  }
  async function markAllRead() {
    try {
      await api.post('/api/notifications/read-all', {});
      invalidateApiCache(['/api/notifications']);
      setNotices(n => n.map(x => ({ ...x, read: true })));
    } catch {
      showNotice('Could not mark notifications as read. Please try again.', 'error');
    }
  }
  async function clearNotifications() {
    try {
      await api.delete('/api/notifications');
      invalidateApiCache(['/api/notifications']);
      setNotices([]);
      setShowNotifications(false);
    } catch {
      showNotice('Could not clear notifications. Please try again.', 'error');
    }
  }

  if (passwordRecovery) return <PasswordRecoveryScreen />;
  if (!user) return <AuthScreen onSignIn={signIn} notice={notice} />;
  if (!organisationReady) return (
    <main className="organisation-gate">
      <div className="organisation-gate__inner">
        <div className="brand-mark">B</div>
        <p className="organisation-gate__eyebrow">BIDWATCH WORKSPACE</p>
        <h1>Choose an organisation</h1>
        <p className="organisation-gate__copy">{organisationError || 'Select the workspace you want to access.'}</p>
        {organisationChoices.length > 0 ? (
          <>
            <label className="organisation-gate__label" htmlFor="active-organisation">Organisation</label>
            <select id="active-organisation" className="organisation-gate__select" value={pendingOrganisationId} onChange={event => setPendingOrganisationId(event.target.value)}>
              <option value="">Select an organisation</option>
              {organisationChoices.map(item => <option key={item.id} value={item.id}>{item.name} · {item.roleName}</option>)}
            </select>
            <button className="organisation-gate__continue" disabled={!pendingOrganisationId} onClick={chooseOrganisation}>Continue</button>
          </>
        ) : (
          <OrganisationOnboarding
            email={user.email}
            error={organisationError}
            invitations={pendingInvitations}
            onAcceptInvitation={acceptInvitation}
            onCreate={createOrganisation}
            onSignOut={signOut}
          />
        )}
      </div>
    </main>
  );
  if (loading) return <div className="loading">Loading BidWatch…</div>;
  if (!profile) return <ErrorState message={loadError || 'We could not load your BidWatch profile.'} onRetry={refresh} />;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">B</div>
          <div>
            <strong>BidWatch</strong>
            <span>Internal bid tracker</span>
          </div>
        </div>
        <div className="top-actions">
          {organisationChoices.length > 1 && (
            <label className="organisation-switcher">
              <span className="sr-only">Active organisation</span>
              <select value={activeOrganisationId} onChange={event => { api.setOrganisationId(event.target.value); window.location.reload(); }}>
                {organisationChoices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          )}
          <div className="top-popover" ref={notificationRef}>
            <button
              className="icon-btn notification-trigger"
              onClick={() => { setShowNotifications(value => !value); setShowProfileMenu(false); }}
              aria-label={`Notifications${notices.filter(n => !n.read).length ? `, ${notices.filter(n => !n.read).length} unread` : ''}`}
              aria-expanded={showNotifications}
              aria-haspopup="dialog"
            >
              <Bell size={19} />
              {notices.filter(n => !n.read).length > 0 && <em className="notification-count">{notices.filter(n => !n.read).length > 99 ? '99+' : notices.filter(n => !n.read).length}</em>}
            </button>
            {showNotifications && (
              <NotificationPopover notices={notices} onRead={markRead} onReadAll={markAllRead} onClear={clearNotifications} />
            )}
          </div>
          <div className="top-popover" ref={profileMenuRef}>
            <button
              className="user-chip user-menu-trigger"
              onClick={() => { setShowProfileMenu(value => !value); setShowNotifications(false); }}
              aria-expanded={showProfileMenu}
              aria-haspopup="menu"
            >
              <span>{initials(profile.name || user.name || user.email)}</span>
              <div>
                <b>{profile.name || user.name}</b>
                <small>{profile.role}</small>
              </div>
              <ChevronLeft size={14} className="profile-chevron" />
            </button>
            {showProfileMenu && (
              <div className="profile-menu" role="menu">
                <div className="profile-menu-header"><span>{initials(profile.name || user.name || user.email)}</span><div><b>{profile.name || user.name}</b><small>{profile.email}</small></div></div>
                <div className="profile-menu-divider" />
                <button role="menuitem" onClick={() => { setShowProfileMenu(false); navigate('profile'); }}><UserCircle size={17} /><span>Profile</span></button>
                <button role="menuitem" onClick={() => { setShowProfileMenu(false); navigate('settings'); }}><Settings size={17} /><span>Settings</span></button>
                <button role="menuitem" onClick={() => { setShowProfileMenu(false); navigate('about'); }}><Info size={17} /><span>About BidWatch</span></button>
                <div className="profile-menu-divider" />
                <button className="profile-menu-danger" role="menuitem" onClick={() => { setShowProfileMenu(false); void signOut(); }}><LogOut size={17} /><span>Log out</span></button>
              </div>
            )}
          </div>
        </div>
        <button
          className="mobile-menu icon-btn"
          onClick={() => setMobileNav(!mobileNav)}
        >
          <Menu size={20} />
        </button>
      </header>
      <div className="body-shell">
        {mobileNav && <button className="mobile-nav-backdrop" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}        <aside className={mobileNav ? 'sidebar open' : 'sidebar'}>
          <nav>
            <NavItem
              icon={<LayoutDashboard size={18} />}
              label="Dashboard"
              active={view === 'dashboard'}
              onClick={() => {
                navigate('dashboard');
                setMobileNav(false);
              }}
            />
            <NavItem
              icon={<ClipboardList size={18} />}
              label="All Bids"
              active={view === 'bids'}
              onClick={() => {
                navigate('bids');
                setMobileNav(false);
              }}
            />
            <NavItem
              icon={<Globe2 size={18} />}
              label="Find Opportunities"
              active={view === 'opportunities'}
              onClick={() => {
                navigate('opportunities');
                setMobileNav(false);
              }}
            />
            {profile.permissions?.includes('bids.view') && (
              <NavItem
                icon={<Activity size={18} />}
                label="Procurement Operations"
                active={view === 'procurement-operations'}
                onClick={() => {
                  navigate('procurement-operations');
                  setMobileNav(false);
                }}
              />
            )}
            <NavItem
              icon={<Archive size={18} />}
              label="Bid History"
              active={view === 'history'}
              onClick={() => {
                navigate('history');
                setMobileNav(false);
              }}
            />
            <NavItem
              icon={<CalendarDays size={18} />}
              label="My Tenders"
              active={view === 'mine'}
              onClick={() => {
                navigate('mine');
                setMobileNav(false);
              }}
            />
            {profile.permissions?.some((p: string) => p.startsWith('kpis.view.')) && (
              <NavItem
                icon={<ClipboardList size={18} />}
                label="Insights"
                active={view === 'insights'}
                onClick={() => {
                  navigate('insights');
                  setMobileNav(false);
                }}
              />
            )}
            {(profile.isPlatformAdmin || ['users.view', 'users.manage', 'roles.view', 'roles.manage', 'categories.manage', 'settings.manage'].some(permission => profile.permissions?.includes(permission))) && (
              <>
                <div className="nav-label">Access & configuration</div>
                <NavItem
                  icon={<Shield size={18} />}
                  label="Administration"
                  active={view === 'admin'}
                  onClick={() => {
                    navigate('admin/users');
                    setMobileNav(false);
                  }}
                />
              </>
            )}
          </nav>
          <div className="sidebar-foot">
            <Shield size={16} />
            <span>Access controlled</span>
          </div>
        </aside>
        <main className="main">
          {notice && (
            <div className={`toast ${noticeKind}`} role="alert" aria-live="assertive">
              <span>{notice}</span>
              <button aria-label="Dismiss message" onClick={() => setNotice('')}>
                <X size={15} />
              </button>
            </div>
          )}
          {view === 'dashboard' && (
            <Dashboard
              tenders={tenders}
              profile={profile}
              onOpen={openTender}
              onAdd={() => navigate('add')}
              opportunityUpdates={opportunityUpdates}
            />
          )}
          {view === 'insights' && (
            <Insights kpis={kpis} />
          )}
          {view === 'opportunities' && (
            <Opportunities onImported={() => { invalidateApiCache(['/api/tenders', '/api/kpis']); void refresh(true); }} />
          )}
          {view === 'procurement-operations' && (
            <Suspense fallback={<div className="panel compact-empty">Loading procurement operations…</div>}>
              <ProcurementOperations />
            </Suspense>
          )}
          {view === 'bids' && (
            <BidList
              tenders={filtered}
              query={query}
              setQuery={setQuery}
              statusFilter={statusFilter}
              setStatusFilter={setStatusFilter}
              categoryFilter={categoryFilter}
              setCategoryFilter={setCategoryFilter}
              onOpen={openTender}
              onAdd={() => navigate('add')}
            />
          )}
          {view === 'history' && <HistoryView history={history} />}
          {view === 'mine' && (
            <BidList
              tenders={filtered.filter(
                t => t.assigneeId === profile.id || t.submittedBy === profile.id
              )}
              query={query}
              setQuery={setQuery}
              statusFilter={statusFilter}
              setStatusFilter={setStatusFilter}
              categoryFilter={categoryFilter}
              setCategoryFilter={setCategoryFilter}
              onOpen={openTender}
              onAdd={() => navigate('add')}
              title="My Tenders"
            />
          )}
          {view === 'add' && (
            <TenderForm
              users={users.length ? users : [profile]}
              onCancel={() => setView('bids')}
              onSaved={async () => {
                invalidateApiCache(['/api/tenders', '/api/history', '/api/kpis', '/api/tenders/']);
                await refresh(true);
                navigate('bids');
              }}
            />
          )}
          {view === 'profile' && <ProfileView profile={profile} onSaved={async () => { await refresh(); }} setNotice={showNotice} />} {view === 'settings' && <SettingsView setNotice={showNotice} />} {view === 'about' && <AboutView />} {view === 'admin' && (profile.isPlatformAdmin || ['users.view', 'users.manage', 'roles.view', 'roles.manage', 'categories.manage', 'settings.manage'].some(permission => profile.permissions?.includes(permission))) && (
            <Suspense fallback={<div className="panel" aria-live="polite">Loading administration…</div>}>
              <AdminPanel
                users={users}
              roles={roles}
              permissions={permissionMeta}
              profile={{ email: profile.email, role: profile.role, permissions: profile.permissions || [], isPlatformAdmin: profile.isPlatformAdmin }}
              categories={categoryRecords}
              initialTab={adminTab as any}
              onTabChange={(tab) => navigate(`admin/${tab}`)}
                onRefresh={() => refresh(true)}
                setNotice={showNotice}
              />
            </Suspense>
          )}
        </main>
      </div>
      {showOnboarding && (
        <OnboardingDialog onFinish={finishOnboarding} />
      )}
      {selected && (
        <TenderDrawer
          tender={selected}
          profile={profile}
          users={users.length ? users : [profile]}
          attachments={attachments}
          activities={activities}
              onClose={() => {
                setSelected(null);
                navigate('bids');
              }}
              onChanged={async () => {
            await refresh();
            const fresh = tenders.find(t => t.id === selected.id);
            if (fresh) await openTender(fresh, false);
          }}
          setNotice={showNotice}
        />
      )}
    </div>
  );
}

function OnboardingDialog({ onFinish }: { onFinish: () => Promise<void> }) {
  const [step, setStep] = useState(0);
  const steps = [
    {
      title: 'Welcome to BidWatch',
      body: 'BidWatch keeps procurement opportunities, ownership, deadlines, documents and submissions in one controlled workspace.',
      points: ['Your access is tied to your provisioned Google account.', 'Your role determines which actions and insights you can use.'],
    },
    {
      title: 'Follow a bid from discovery to submission',
      body: 'Every opportunity moves through a clear workflow so the team can see what is happening and what needs attention.',
      points: ['Bids progress through defined review, pursuit, preparation and submission stages.', 'Use My Tenders for your assigned work and the Dashboard for deadlines needing attention.'],
    },
    {
      title: 'Know where to look',
      body: 'The workspace separates action from analysis so you can find the right information quickly.',
      points: ['Dashboard: work that needs attention now.', 'Insights: operational trends and role-appropriate KPIs.', 'All Bids: search, filter and open the full bid record.'],
    },
  ];
  const current = steps[step];
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void onFinish();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onFinish]);
  return (
    <div className="onboarding-backdrop" onClick={() => void onFinish()}>
      <section className="onboarding-dialog" onClick={event => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="onboarding-title" aria-describedby="onboarding-description">
        <div className="onboarding-progress" aria-label={`Step ${step + 1} of ${steps.length}`}>
          {steps.map((item, index) => <span key={item.title} className={index === step ? 'active' : index < step ? 'complete' : ''} />)}
        </div>
        <div className="onboarding-content">
          <span className="onboarding-eyebrow">GETTING STARTED · {step + 1} OF {steps.length}</span>
          <h2 id="onboarding-title">{current.title}</h2>
          <p id="onboarding-description">{current.body}</p>
          <ul>
            {current.points.map(point => <li key={point}>{point}</li>)}
          </ul>
        </div>
        <div className="onboarding-actions">
          <button className="text-btn" onClick={() => void onFinish()}>Skip introduction</button>
          <div>
            {step > 0 && <button className="secondary" onClick={() => setStep(value => value - 1)}>Back</button>}
            {step < steps.length - 1 ? <button className="primary" autoFocus onClick={() => setStep(value => value + 1)}>Next</button> : <button className="primary" autoFocus onClick={() => void onFinish()}>Start using BidWatch</button>}
          </div>
        </div>
      </section>
    </div>
  );
}
function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="error-state" role="alert">
      <div className="error-state-card">
        <strong>We could not load BidWatch</strong>
        <p>{message}</p>
        <button className="primary" onClick={onRetry}>Try again</button>
      </div>
    </div>
  );
}
function NavItem({ icon, label, active, count, onClick }: any) {
  return (
    <button
      className={active ? 'nav-item active' : 'nav-item'}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      {count ? <em>{count}</em> : null}
    </button>
  );
}
function AuthScreen({ onSignIn, notice }: { onSignIn: () => void; notice: string }) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset' | 'verify'>('signin');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (!email.trim()) return setError('Enter your email address.');
    if (mode === 'signup' && !name.trim()) return setError('Enter your name.');
    if (mode === 'signup' && password.length < 10) return setError('Use a password with at least 10 characters.');
    if ((mode === 'signin' || mode === 'signup') && !password) return setError('Enter your password.');
    if (mode === 'signup' && password !== confirmPassword) return setError('Your passwords do not match.');
    setBusy(true);
    try {
      if (mode === 'signin') {
        await auth.signInWithPassword(email, password);
        window.location.reload();
      } else if (mode === 'signup') {
        const result = await auth.signUp(email, password, name);
        if (result.session) {
          window.location.reload();
          return;
        }
        setMode('verify');
        setMessage('If your account can be created, we have sent a verification link. Open it to verify your email, then sign in.');
      } else if (mode === 'reset') {
        await auth.sendPasswordReset(email);
        setMessage('If an account exists for that email, a password reset link has been sent.');
      } else {
        await auth.resendVerification(email);
        setMessage('If a pending account exists for that email, a new verification link has been sent.');
      }
    } catch (cause: any) {
      setError(cause?.message || 'We could not complete that request. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const titles = {
    signin: 'Welcome back.',
    signup: 'Create your BidWatch account.',
    reset: 'Reset your password.',
    verify: 'Verify your email.',
  };
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="brand auth-brand">
          <div className="brand-mark">B</div>
          <div><strong>BidWatch</strong><span>Procurement workspace</span></div>
        </div>
        <h1>{titles[mode]}</h1>
        <p>Track opportunities, deadlines, ownership, documents and submissions in one place.</p>
        {(mode === 'signin' || mode === 'signup') && (
          <>
            <button className="primary wide" type="button" onClick={onSignIn}>Continue with Google</button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '18px 0', color: '#89939b', fontSize: 11 }}>
              <span style={{ height: 1, background: '#e3e8eb', flex: 1 }} /> OR CONTINUE WITH EMAIL <span style={{ height: 1, background: '#e3e8eb', flex: 1 }} />
            </div>
          </>
        )}
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          {mode === 'signup' && (
            <label style={{ display: 'grid', gap: 5, fontSize: 12, color: '#45515a' }}>
              Full name
              <input autoComplete="name" value={name} onChange={event => setName(event.target.value)} required maxLength={120} style={authInputStyle} />
            </label>
          )}
          <label style={{ display: 'grid', gap: 5, fontSize: 12, color: '#45515a' }}>
            Email address
            <input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254} style={authInputStyle} />
          </label>
          {(mode === 'signin' || mode === 'signup') && (
            <label style={{ display: 'grid', gap: 5, fontSize: 12, color: '#45515a' }}>
              Password
              <input type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)} required minLength={mode === 'signup' ? 10 : 1} style={authInputStyle} />
            </label>
          )}
          {mode === 'signup' && (
            <label style={{ display: 'grid', gap: 5, fontSize: 12, color: '#45515a' }}>
              Confirm password
              <input type="password" autoComplete="new-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} required minLength={10} style={authInputStyle} />
            </label>
          )}
          {error && <div className="form-error" role="alert">{error}</div>}
          {message && <div style={{ background: '#edf7f1', border: '1px solid #c9e5d4', color: '#286344', borderRadius: 5, padding: 10, fontSize: 12 }} role="status">{message}</div>}
          <button className="primary wide" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in with email' : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Resend verification email'}</button>
        </form>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginTop: 16, fontSize: 11 }}>
          {mode === 'signin' ? (
            <>
              <button type="button" className="link-button" onClick={() => { setMode('signup'); setError(''); setMessage(''); }}>Create an account</button>
              <button type="button" className="link-button" onClick={() => { setMode('reset'); setError(''); setMessage(''); }}>Forgot password?</button>
            </>
          ) : (
            <button type="button" className="link-button" onClick={() => { setMode('signin'); setError(''); setMessage(''); }}>Back to sign in</button>
          )}

        </div>
        {mode === 'signin' && notice && <div className="form-error">{notice}</div>}
        <small>By continuing, you agree to use BidWatch only for authorised procurement and business activities.</small>
      </div>
    </div>
  );
}

const authInputStyle: CSSProperties = {
  width: '100%', boxSizing: 'border-box', border: '1px solid #d6dde2', borderRadius: 5,
  padding: '11px 12px', font: 'inherit', fontSize: 13, color: '#17202a', background: '#fff',
};

function PasswordRecoveryScreen() {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (password.length < 10) return setError('Use a password with at least 10 characters.');
    if (password !== confirmation) return setError('Your passwords do not match.');
    setBusy(true);
    try {
      await auth.updatePassword(password);
      await auth.signOut();
      setMessage('Your password has been updated. Please sign in with your new password.');
      window.location.href = window.location.pathname;
    } catch (cause: any) {
      setError(cause?.message || 'We could not update your password. Request a new reset link and try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-page"><div className="auth-card">
      <div className="brand auth-brand"><div className="brand-mark">B</div><div><strong>BidWatch</strong><span>Account security</span></div></div>
      <h1>Choose a new password.</h1>
      <p>Use at least 10 characters and avoid reusing a password from another service.</p>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
        <input aria-label="New password" type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} minLength={10} required style={authInputStyle} />
        <input aria-label="Confirm new password" type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} minLength={10} required style={authInputStyle} />
        {error && <div className="form-error" role="alert">{error}</div>}
        {message && <div role="status">{message}</div>}
        <button className="primary wide" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
      </form>
    </div></div>
  );
}
type OrganisationDetails = { name: string; country: string; industry?: string; size?: string; website?: string };

const COUNTRY_OPTIONS = [
  'Afghanistan','Albania','Algeria','Andorra','Angola','Antigua and Barbuda','Argentina','Armenia','Australia','Austria','Azerbaijan',
  'Bahamas','Bahrain','Bangladesh','Barbados','Belarus','Belgium','Belize','Benin','Bhutan','Bolivia','Bosnia and Herzegovina','Botswana','Brazil','Brunei','Bulgaria','Burkina Faso','Burundi',
  'Cabo Verde','Cambodia','Cameroon','Canada','Central African Republic','Chad','Chile','China','Colombia','Comoros','Congo','Costa Rica','Côte d’Ivoire','Croatia','Cuba','Cyprus','Czechia',
  'Democratic Republic of the Congo','Denmark','Djibouti','Dominica','Dominican Republic',
  'Ecuador','Egypt','El Salvador','Equatorial Guinea','Eritrea','Estonia','Eswatini','Ethiopia',
  'Fiji','Finland','France',
  'Gabon','Gambia','Georgia','Germany','Ghana','Greece','Grenada','Guatemala','Guinea','Guinea-Bissau','Guyana',
  'Haiti','Honduras','Hungary',
  'Iceland','India','Indonesia','Iran','Iraq','Ireland','Israel','Italy',
  'Jamaica','Japan','Jordan',
  'Kazakhstan','Kenya','Kiribati','Kuwait','Kyrgyzstan',
  'Laos','Latvia','Lebanon','Lesotho','Liberia','Libya','Liechtenstein','Lithuania','Luxembourg',
  'Madagascar','Malawi','Malaysia','Maldives','Mali','Malta','Marshall Islands','Mauritania','Mauritius','Mexico','Micronesia','Moldova','Monaco','Mongolia','Montenegro','Morocco','Mozambique','Myanmar',
  'Namibia','Nauru','Nepal','Netherlands','New Zealand','Nicaragua','Niger','Nigeria','North Korea','North Macedonia','Norway',
  'Oman',
  'Pakistan','Palau','Palestine','Panama','Papua New Guinea','Paraguay','Peru','Philippines','Poland','Portugal',
  'Qatar',
  'Romania','Russia','Rwanda',
  'Saint Kitts and Nevis','Saint Lucia','Saint Vincent and the Grenadines','Samoa','San Marino','Sao Tome and Principe','Saudi Arabia','Senegal','Serbia','Seychelles','Sierra Leone','Singapore','Slovakia','Slovenia','Solomon Islands','Somalia','South Africa','South Korea','South Sudan','Spain','Sri Lanka','Sudan','Suriname','Sweden','Switzerland','Syria',
  'Taiwan','Tajikistan','Tanzania','Thailand','Timor-Leste','Togo','Tonga','Trinidad and Tobago','Tunisia','Türkiye','Turkmenistan','Tuvalu',
  'Uganda','Ukraine','United Arab Emirates','United Kingdom','United States','Uruguay','Uzbekistan',
  'Vanuatu','Vatican City','Venezuela','Vietnam',
  'Yemen',
  'Zambia','Zimbabwe',
];

function OrganisationOnboarding({ email, error, invitations, onAcceptInvitation, onCreate, onSignOut }: {
  email: string;
  error: string;
  invitations: OrganisationInvitation[];
  onAcceptInvitation: (invitationId: string) => Promise<void>;
  onCreate: (details: OrganisationDetails) => Promise<void>;
  onSignOut: () => void;
}) {
  const [step, setStep] = useState(1);
  const [details, setDetails] = useState<OrganisationDetails>({ name: '', country: '', industry: '', size: '', website: '' });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const fieldStyle: CSSProperties = {
    width: '100%', boxSizing: 'border-box', border: '1px solid #d6dde2', borderRadius: 5,
    padding: '11px 12px', font: 'inherit', fontSize: 13, color: '#17202a', background: '#fff',
  };
  function update<K extends keyof OrganisationDetails>(key: K, value: OrganisationDetails[K]) {
    setDetails(current => ({ ...current, [key]: value }));
  }
  async function submit() {
    setFormError('');
    if (details.name.trim().length < 2) return setFormError('Enter an organisation name with at least 2 characters.');
    if (!details.country) return setFormError('Choose the country where your organisation operates.');
    if (details.website && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(details.website.trim())) {
      return setFormError('Enter a valid website address beginning with https:// or http://.');
    }
    setBusy(true);
    try {
      await onCreate({
        name: details.name.trim(),
        country: details.country,
        industry: details.industry || undefined,
        size: details.size || undefined,
        website: details.website.trim() || undefined,
      });
    } catch (cause: any) {
      setFormError(cause?.message || 'We could not create your workspace. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div style={{ marginTop: 22, textAlign: 'left' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', marginBottom: 18 }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.12em', color: '#78858e' }}>WORKSPACE SETUP · STEP {step} OF 2</div>
          <div style={{ display: 'flex', gap: 5, marginTop: 8 }}>
            <span style={{ height: 3, width: 42, background: '#17202a', borderRadius: 4 }} />
            <span style={{ height: 3, width: 42, background: step === 2 ? '#17202a' : '#e0e5e8', borderRadius: 4 }} />
          </div>
        </div>
        <span style={{ fontSize: 11, color: '#78858e' }}>{email}</span>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {invitations.length > 0 && (
        <section style={{ border: '1px solid #d9e2e8', borderRadius: 6, padding: 13, marginBottom: 20 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', color: '#66747e', marginBottom: 10 }}>PENDING INVITATIONS</div>
          {invitations.map(invitation => (
            <div key={invitation.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderTop: '1px solid #edf0f2' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#17202a' }}>{invitation.organisationName}</div>
                <div style={{ fontSize: 11, color: '#78858e', marginTop: 3 }}>Invited as {invitation.roleName}</div>
              </div>
              <button type="button" className="primary" disabled={busy} onClick={async () => {
                setFormError('');
                setBusy(true);
                try { await onAcceptInvitation(invitation.id); }
                catch (cause: any) { setFormError(cause?.message || 'Invitation could not be accepted.'); }
                finally { setBusy(false); }
              }}>Accept</button>
            </div>
          ))}
        </section>
      )}
      {step === 1 ? (
        <>
          <h2 style={{ fontSize: 18, margin: '0 0 6px', color: '#17202a' }}>Set up your workspace</h2>
          <p style={{ fontSize: 12, color: '#69757e', lineHeight: 1.5, margin: '0 0 18px' }}>Start with the basics. You will become the Owner of this organisation.</p>
          <label style={{ display: 'grid', gap: 6, fontSize: 12, color: '#45515a', marginBottom: 13 }}>
            Organisation name *
            <input value={details.name} onChange={event => update('name', event.target.value)} maxLength={120} placeholder="e.g. Acme Technologies" style={fieldStyle} />
          </label>
          <label style={{ display: 'grid', gap: 6, fontSize: 12, color: '#45515a' }}>
            Country *
            <select value={details.country} onChange={event => update('country', event.target.value)} style={fieldStyle}>
              <option value="">Select a country</option>
              {COUNTRY_OPTIONS.map(country => <option key={country} value={country}>{country}</option>)}
            </select>
          </label>
          {formError && <div className="form-error" role="alert">{formError}</div>}
          <button className="organisation-gate__continue" style={{ width: '100%', marginTop: 18 }} onClick={() => {
            if (details.name.trim().length < 2) return setFormError('Enter an organisation name with at least 2 characters.');
            if (!details.country) return setFormError('Choose a country.');
            setFormError('');
            setStep(2);
          }}>Continue</button>
        </>
      ) : (
        <>
          <h2 style={{ fontSize: 18, margin: '0 0 6px', color: '#17202a' }}>A little more about your organisation</h2>
          <p style={{ fontSize: 12, color: '#69757e', lineHeight: 1.5, margin: '0 0 18px' }}>These details are optional and help us understand your procurement context.</p>
          <label style={{ display: 'grid', gap: 6, fontSize: 12, color: '#45515a', marginBottom: 13 }}>
            Industry
            <select value={details.industry} onChange={event => update('industry', event.target.value)} style={fieldStyle}>
              <option value="">Select an industry (optional)</option>
              {['ICT and technology','Cybersecurity','Construction and engineering','Consulting and professional services','General procurement','Manufacturing','Healthcare','Education','Other'].map(value => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label style={{ display: 'grid', gap: 6, fontSize: 12, color: '#45515a', marginBottom: 13 }}>
            Organisation size
            <select value={details.size} onChange={event => update('size', event.target.value)} style={fieldStyle}>
              <option value="">Select team size (optional)</option>
              <option value="1">Just me</option><option value="2-10">2–10</option><option value="11-50">11–50</option>
              <option value="51-200">51–200</option><option value="201-500">201–500</option><option value="501+">501+</option>
            </select>
          </label>
          <label style={{ display: 'grid', gap: 6, fontSize: 12, color: '#45515a' }}>
            Website
            <input type="url" value={details.website} onChange={event => update('website', event.target.value)} maxLength={255} placeholder="https://example.com" style={fieldStyle} />
          </label>
          {formError && <div className="form-error" role="alert">{formError}</div>}
          <div style={{ display: 'flex', gap: 9, marginTop: 18 }}>
            <button className="secondary" style={{ flex: 1 }} disabled={busy} onClick={() => { setFormError(''); setStep(1); }}>Back</button>
            <button className="organisation-gate__continue" style={{ flex: 2, marginTop: 0 }} disabled={busy} onClick={submit}>{busy ? 'Creating workspace…' : 'Create workspace'}</button>
          </div>
        </>
      )}
      <button type="button" className="link-button" style={{ marginTop: 16 }} onClick={onSignOut}>Sign out</button>
    </div>
  );
}

function displayBidTitle(title: string) {
  const value = title.trim();
  if (!value) return 'Untitled bid';
  if (value === value.toUpperCase() && /[A-Z]/.test(value)) {
    return value.toLowerCase().replace(/\b([a-z])/g, letter => letter.toUpperCase());
  }
  return value;
}

function Dashboard({ tenders, profile, onOpen, onAdd, opportunityUpdates }: { tenders: Tender[]; profile: User; onOpen: (tender: Tender) => void; onAdd: () => void; opportunityUpdates: OpportunityUpdate[] }) {
  const [view, setView] = useState<'all' | 'mine' | 'unassigned'>('all');
  const canSeeTeam = profile.permissions?.includes('kpis.view.team');
  const canSeeMine = profile.permissions?.includes('kpis.view.workload');
  const open = tenders.filter((t: Tender) => t.status !== 'Applied' && t.status !== 'Declined');
  const urgencyRank = (deadline: string) => { const diff = new Date(deadline).getTime() - Date.now(); if (diff < 0) return 0; if (diff <= 86400000) return 1; if (diff <= 3 * 86400000) return 2; if (diff <= 7 * 86400000) return 3; if (diff <= 14 * 86400000) return 4; return 5; };
  const sorted = [...open].sort((a: Tender, b: Tender) => urgencyRank(a.deadline) - urgencyRank(b.deadline) || new Date(a.deadline).getTime() - new Date(b.deadline).getTime());
  const source = view === 'mine' ? sorted.filter((t: Tender) => t.assigneeId === profile.id) : view === 'unassigned' ? sorted.filter((t: Tender) => !t.assigneeId) : sorted;
  const visible = source.slice(0, 8);
  const counts = {
    all: tenders.length,
    mine: canSeeMine ? open.filter((t: Tender) => t.assigneeId === profile.id).length : 0,
    unassigned: canSeeTeam ? open.filter((t: Tender) => !t.assigneeId).length : 0,
  };
  const viewLabel = view === 'mine' ? 'your assigned bids' : view === 'unassigned' ? 'open bids without an owner' : 'the latest bids in the workspace';

  return (
    <>
      <PageHead title="Dashboard" subtitle="Action-first work on the left. New procurement signals on the right." />
      <div className="dashboard-grid">
      <section className="panel dashboard-workspace">
        <div className="panel-head dashboard-workspace-head">
          <div>
            <h2>Bid workspace</h2>
            <p>Use the views to focus the same bid data without maintaining duplicate lists.</p>
          </div>
          <button className="primary dashboard-add-bid" onClick={onAdd}><Plus size={16} /> Add bid</button>
        </div>
        <div className="dashboard-tabs" role="tablist" aria-label="Bid workspace views">
          <button className={view === 'all' ? 'dashboard-tab active' : 'dashboard-tab'} role="tab" aria-selected={view === 'all'} onClick={() => setView('all')}>
            <span>All bids</span><b>{counts.all}</b>
          </button>
          {canSeeMine && <button className={view === 'mine' ? 'dashboard-tab active' : 'dashboard-tab'} role="tab" aria-selected={view === 'mine'} onClick={() => setView('mine')}>
            <span>My deadlines</span><b>{counts.mine}</b>
          </button>}
          {canSeeTeam && <button className={view === 'unassigned' ? 'dashboard-tab active' : 'dashboard-tab'} role="tab" aria-selected={view === 'unassigned'} onClick={() => setView('unassigned')}>
            <span>Unassigned</span><b>{counts.unassigned}</b>
          </button>}
        </div>
        <div className="dashboard-list-head">
          <span>{view === 'all' ? 'Latest bids' : view === 'mine' ? 'Upcoming assigned deadlines' : 'Open bids without an owner'}</span>
          <span>{viewLabel}</span>
        </div>
        {visible.length ? (
          <div className="dashboard-bid-list">
            {visible.map((t: Tender) => {
              const u = urgency(t.deadline);
              return <button className="dashboard-bid-card" key={t.id} onClick={() => onOpen(t)}>
                <span className="dashboard-bid-main">
                  <b>{displayBidTitle(t.title)}</b>
                  <span>{t.organisation}</span>
                  <small>{t.reference || 'No reference'}{t.category ? ` · ${t.category}` : ''}</small>
                </span>
                <span className="dashboard-bid-meta">
                  <strong>{fmtDate(t.deadline)}</strong>
                  <em className={`urgency ${u.tone}`}>{u.label}</em>
                  <span className={`status ${t.status.toLowerCase().replaceAll(' ', '-')}`}>{t.status}</span>
                  <span className="dashboard-open-action">Open bid</span>
                </span>
              </button>;
            })}
          </div>
        ) : (
          <div className="dashboard-empty-state">
            <div className="dashboard-empty-icon"><ClipboardList size={20} /></div>
            <b>{view === 'unassigned' ? 'No unassigned bids' : view === 'mine' ? 'No upcoming assigned deadlines' : 'No bids to show'}</b>
            <span>{view === 'unassigned' ? 'All open bids currently have an owner.' : view === 'mine' ? 'You have no open bids assigned to you.' : 'Add a bid to begin tracking procurement opportunities.'}</span>
          </div>
        )}
        <div className="dashboard-workspace-foot">
          <span>{visible.length} shown{source.length > visible.length ? ` of ${source.length}` : ''}</span>
          <button className="text-btn dashboard-view-all" onClick={() => window.location.hash = '#/bids'}>Open all bids</button>
        </div>
      </section>
      <OpportunityUpdates updates={opportunityUpdates} />
      </div>
    </>
  );
}
function OpportunityUpdates({ updates }: { updates: OpportunityUpdate[] }) {
  const visible = [...updates].filter(item => { const time = item.deadline ? new Date(item.deadline).getTime() : NaN; return Number.isFinite(time) && time >= Date.now(); }).sort((a, b) => {
    const cyberTerms = ['cybersecurity', 'cyber security', 'information security', 'penetration testing', 'vulnerability assessment', 'security audit', 'soc', 'siem', 'firewall', 'network security', 'iam', 'mfa', 'data protection', 'incident response', 'iso 27001'];
    const isCyber = (item: OpportunityUpdate) => (item.matchedTerms || []).some(term => cyberTerms.includes(term));
    const rank = (value?: string) => { if (!value) return 99; const diff = new Date(value).getTime() - Date.now(); if (diff < 0) return 0; if (diff <= 86400000) return 1; if (diff <= 3 * 86400000) return 2; if (diff <= 7 * 86400000) return 3; if (diff <= 14 * 86400000) return 4; return 5; };
    return Number(isCyber(b)) - Number(isCyber(a)) || rank(a.deadline) - rank(b.deadline) || (new Date(a.deadline || '9999-12-31').getTime() - new Date(b.deadline || '9999-12-31').getTime());
  }).slice(0, 5);
  return (
    <section className="panel dashboard-workspace opportunity-updates">
      <div className="panel-head dashboard-workspace-head">
        <div>
          <h2>Opportunity updates</h2>
          <p>Relevant procurement opportunities found on connected platforms.</p>
        </div>
        <button className="text-btn" onClick={() => { window.location.hash = '#/opportunities'; }}>Explore all</button>
      </div>
      {visible.length ? (
        <div className="dashboard-bid-list">
          {visible.map(item => {
            const deadline = item.deadline ? urgency(item.deadline) : null;
            return (
              <a className="dashboard-bid-card opportunity-update-card" key={item.id} href={item.url || item.sourceUrl} target="_blank" rel="noreferrer">
                <span className="dashboard-bid-main">
                  <b>{displayBidTitle(item.title || 'Untitled opportunity')}</b>
                  <span>{item.organisation || 'Organisation not published'} · {item.source}</span>
                  <small>{item.reference || 'Reference not published'} · {item.state === 'imported' ? 'Added to BidWatch' : 'New from platform'}{item.alsoListedOn?.length ? ` · Also listed on ${item.alsoListedOn.join(', ')}` : ''}</small>
                </span>
                <span className="dashboard-bid-meta">
                  <strong>{item.deadline ? fmtDate(item.deadline) : 'Deadline not published'}</strong>
                  {deadline && <em className={`urgency ${deadline.tone}`}>{deadline.label}</em>}
                  <span className="status neutral">{item.noticeType || 'Procurement notice'}</span>
                </span>
              </a>
            );
          })}
        </div>
      ) : (
        <div className="dashboard-empty-state">
          <div className="dashboard-empty-icon"><Globe2 size={20} /></div>
          <b>No platform opportunities yet</b>
          <span>Run a discovery scan to populate this feed. Scheduled discovery also runs with the daily reminder job.</span>
        </div>
      )}
      <div className="dashboard-workspace-foot">
        <span>{visible.length} shown{updates.length > visible.length ? ` of ${updates.length}` : ''}</span>
        <button className="text-btn" onClick={() => { window.location.hash = '#/opportunities'; }}>Explore all</button>
      </div>
    </section>
  );
}
function Insights({ kpis }: { kpis: Record<string, any> }) {
  return (
    <>
      <PageHead title="Insights" subtitle="Operational information available to you based on your BidWatch permissions." />
      <KpiPanel kpis={kpis} />
    </>
  );
}
function KpiPanel({ kpis }: { kpis: Record<string, any> }) {
  const portfolio = kpis.overview;
  const deadlines = kpis.deadlines;
  const submissions = kpis.submissions;
  const pipelineNames = ['New', 'Reviewing', 'Pursuing', 'Preparing', 'Ready to Submit', 'Applied', 'Declined'];
  const pipeline = pipelineNames.map(name => ({ name, value: Number(kpis.pipeline?.[name] || 0) }));
  const pipelineTotal = pipeline.reduce((sum, item) => sum + item.value, 0);
  const active = Number(portfolio?.active || 0);
  const applied = Number(portfolio?.applied || 0);
  const total = Number(portfolio?.total || 0);
  const overdue = Number(deadlines?.overdue || 0);
  const dueToday = Number(deadlines?.dueToday || 0);
  const due1to3 = Number(deadlines?.due1to3 || 0);
  const due4to7 = Number(deadlines?.due4to7 || 0);
  const due7 = dueToday + due1to3 + due4to7;
  const riskTotal = overdue + dueToday + due1to3 + due4to7;
  const visible = Object.keys(kpis).filter(key => kpis[key]);
  if (!visible.length) return null;
  return (
    <section className="panel kpi-panel">
      <div className="kpi-head"><div><span className="kpi-eyebrow">OPERATIONAL SUMMARY</span><h2>Bid overview</h2></div></div>
      {portfolio && <div className="kpi-hero-grid"><div className="kpi-hero-stat"><span>Open bids</span><strong>{active}</strong><small>{total ? `${Math.round((active / total) * 100)}% of all bids` : 'No open bids'}</small></div><div className="kpi-hero-stat"><span>Submitted bids</span><strong>{applied}</strong><small>{submissions ? `${submissions.submissionRate}% submission rate` : 'Applied status'}</small></div><div className={`kpi-hero-stat ${overdue > 0 ? 'risk' : ''}`}><span>Bids needing attention</span><strong>{riskTotal}</strong><small>{overdue > 0 ? `${overdue} overdue` : `${due7} due within 7 days`}</small></div><div className="kpi-hero-stat"><span>Average days to deadline</span><strong>{deadlines?.averageDaysRemaining ?? '—'}</strong><small>Open bids only</small></div></div>}
      <div className="kpi-analytics-grid">
        {kpis.deadlines && <div className="kpi-chart-card"><div className="kpi-card-head"><div><h3>Upcoming deadlines</h3></div><b>{riskTotal} needing attention</b></div><div className="kpi-risk-grid"><div className="kpi-risk danger"><span>Overdue</span><strong>{overdue}</strong></div><div className="kpi-risk critical"><span>Due today</span><strong>{dueToday}</strong></div><div className="kpi-risk warning"><span>Due in 1–3 days</span><strong>{deadlines.due1to3 || 0}</strong></div><div className="kpi-risk neutral"><span>Due in 4–7 days</span><strong>{deadlines.due4to7 || 0}</strong></div></div><div className="kpi-pressure"><span title="Share of open bids that are overdue or due within 7 days.">At-risk share</span><div role="img" aria-label={`${active ? Math.round((riskTotal / active) * 100) : 0}% of open bids are overdue or due within 7 days`}><i style={{ width: `${active ? Math.min(100, (riskTotal / active) * 100) : 0}%` }} /></div><b>{active ? Math.round((riskTotal / active) * 100) : 0}%</b></div><p className="kpi-help">Share of open bids that are overdue or due within 7 days.</p></div>}
        {kpis.pipeline && <div className="kpi-chart-card"><div className="kpi-card-head"><div><h3>Bids by stage</h3></div></div><div className="kpi-bars" aria-label="Bid pipeline distribution; bar width represents share of all bids">{pipeline.map(item => <div className="kpi-bar-row" key={item.name}><span title={item.name}>{item.name}</span><div className="kpi-bar-track"><i style={{ width: `${pipelineTotal ? Math.round((item.value / pipelineTotal) * 100) : 0}%` }} /></div><strong>{item.value}</strong></div>)}</div></div>}
      </div>
      <div className="kpi-detail-grid">{kpis.submissions && <KpiDetail title="Submission activity" scope="Shared" items={[[`Submitted this month`, submissions.submittedThisMonth], [`Declined this month`, submissions.declinedThisMonth], [`Submission rate`, `${submissions.submissionRate}%`]]} />}{kpis.workload && <KpiDetail title="My work" scope="Personal" items={[[`My open bids`, kpis.workload.myActive], [`My deadlines in 7 days`, kpis.workload.myDue7]]} />}{kpis.team && <KpiDetail title="Team workload" scope="Team" items={[[`Active users`, kpis.team.activeUsers], [`Assigned open bids`, kpis.team.assignedActiveBids], [`Unassigned open bids`, kpis.team.unassignedActiveBids], [`Average open bids / user`, Number(kpis.team.averageActiveBidsPerUser).toFixed(2)], [`Overdue assigned`, kpis.team.overdueAssigned]]} />}{kpis.access && <KpiDetail title="User access" scope="Super Admin" items={[[`Provisioned users`, kpis.access.provisioned], [`Active users`, kpis.access.active], [`Suspended users`, kpis.access.suspended], [`Roles`, kpis.access.roles]]} />}{kpis.storage && <KpiDetail title="Storage" scope="Super Admin" items={[[`Attachments`, kpis.storage.attachmentCount], [`Stored files`, kpis.storage.storedFileCount], [`Unlinked files`, kpis.storage.untrackedFileCount], [`Tracked storage`, `${(kpis.storage.trackedBytes / 1024 / 1024).toFixed(2)} MB`]]} />}</div>
    </section>
  );
}
function KpiDetail({ title, scope, items }: { title: string; scope: string; items: Array<[string, any]> }) { return <section className="kpi-detail-card"><div className="kpi-detail-head"><h3>{title}</h3><span className="kpi-detail-scope">{scope}</span></div><div className="kpi-metric-list">{items.filter(([, value]) => value !== undefined).map(([label, value]) => <div className="kpi-metric" key={label}><b>{value}</b><span>{label}</span></div>)}</div></section>; }
function ScopeTag({ label }: { label: string }) { return <span className={`kpi-scope-tag ${label.toLowerCase().replaceAll(' ', '-')}`}>{label}</span>; }
function PageHead({ title, subtitle, action }: any) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {action}
    </div>
  );
}
function BidList({
  tenders,
  query,
  setQuery,
  statusFilter,
  setStatusFilter,
  categoryFilter,
  setCategoryFilter,
  onOpen,
  onAdd,
  title = 'All Bids',
}: any) {
  return (
    <>
      <PageHead
        title={title}
        subtitle="Search, filter and open a bid to review its details."
        action={
          <button className="primary" onClick={onAdd}>
            <Plus size={17} /> Add bid
          </button>
        }
      />
      <div className="toolbar">
        <div className="search">
          <Search size={17} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search title, organisation, reference…"
          />
        </div>
        <label className="filter-field">
          <span>Status</span>
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} aria-label="Filter by status">
            <option value="All">Any status</option>
            {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="filter-field">
          <span>Category</span>
          <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} aria-label="Filter by category">
            <option value="All">Any category</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <span className="result-count">
          {tenders.length} result{tenders.length === 1 ? '' : 's'}
        </span>
      </div>
      <section className="panel">
        <TenderTable tenders={tenders} onOpen={onOpen} />
      </section>
    </>
  );
}
function TenderTable({
  tenders,
  onOpen,
}: {
  tenders: Tender[];
  onOpen: (t: Tender) => void;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Bid</th>
            <th>Organisation</th>
            <th>Deadline</th>
            <th>Status</th>
            <th>Category</th>
          </tr>
        </thead>
        <tbody>
          {tenders.length ? (
            tenders.map(t => {
              const u = urgency(t.deadline);
              return (
                <tr key={t.id} onClick={() => onOpen(t)}>
                  <td>
                    <b>{t.title}</b>
                    <small>{t.reference || 'No reference'}</small>
                  </td>
                  <td>{t.organisation}</td>
                  <td>
                    <span>{fmtDate(t.deadline)}</span>
                    <small className={`urgency ${u.tone}`}>{u.label}</small>
                  </td>
                  <td>
                    <span
                      className={`status ${t.status.toLowerCase().replaceAll(' ', '-')}`}
                    >
                      {t.status}
                    </span>
                  </td>
                  <td>{t.category || 'Other'}</td>
                </tr>
              );
            })
          ) : (
            <tr>
              <td colSpan={5} className="empty">
                No bids match the current filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
function TenderForm({ users, onCancel, onSaved }: any) {
  const [form, setForm] = useState<any>({
    title: '',
    organisation: '',
    reference: '',
    description: '',
    deadline: '',
    source: '',
    url: '',
    category: 'Cybersecurity',
    assigneeId: '',
    notes: '',
  });
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  async function submit(e: any) {
    e.preventDefault();
    if (!form.title || !form.organisation || !form.deadline) {
      setError('Title, organisation and deadline are required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const oversized = files.find(file => file.size > 10 * 1024 * 1024);
      if (oversized) {
        throw new Error(`${oversized.name} is larger than the current 10 MB upload limit.`);
      }
      const r = await api.post('/api/tenders', form);
      const id = r.data.tender.id;
      for (const file of files) {
        const reader = new FileReader();
        await new Promise<void>((resolve, reject) => {
          reader.onload = async () => {
            try {
              const base64 = String(reader.result).split(',')[1];
              await api.post(`/api/tenders/${id}/attachments`, {
                filename: file.name,
                mimeType: file.type || 'application/octet-stream',
                size: file.size,
                content: base64,
              });
              resolve();
            } catch (err) {
              reject(err);
            }
          };
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
      }
      await onSaved();
    } catch (err: any) {
      setError(err?.message || 'Could not save bid.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <PageHead
        title="Add bid"
        subtitle="Create one record and attach the source documents."
      />
      <form className="form panel" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Bid title *">
            <input
              value={form.title}
              onChange={e => set('title', e.target.value)}
              placeholder="e.g. Cybersecurity Services RFP"
            />
          </Field>
          <Field label="Organisation *">
            <input
              value={form.organisation}
              onChange={e => set('organisation', e.target.value)}
              placeholder="Organisation name"
            />
          </Field>
          <Field label="Reference">
            <input
              value={form.reference}
              onChange={e => set('reference', e.target.value)}
              placeholder="Tender / RFP number"
            />
          </Field>
          <Field label="Deadline *">
            <input
              type="datetime-local"
              value={form.deadline}
              onChange={e => set('deadline', e.target.value)}
            />
          </Field>
          <Field label="Category">
            <select
              value={form.category}
              onChange={e => set('category', e.target.value)}
            >
              {CATEGORIES.map(c => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Assignee">
            <select
              value={form.assigneeId}
              onChange={e => set('assigneeId', e.target.value)}
            >
              <option value="">Unassigned</option>
              {users.map((u: User) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Source">
            <input
              value={form.source}
              onChange={e => set('source', e.target.value)}
              placeholder="UNDP, website, email…"
            />
          </Field>
          <Field label="Source URL">
            <input
              value={form.url}
              onChange={e => set('url', e.target.value)}
              placeholder="https://…"
            />
          </Field>
          <Field label="Description" wide>
            <textarea
              rows={5}
              value={form.description}
              onChange={e => set('description', e.target.value)}
              placeholder="What is being procured? Include useful scope details."
            />
          </Field>
          <Field label="Internal notes" wide>
            <textarea
              rows={4}
              value={form.notes}
              onChange={e => set('notes', e.target.value)}
              placeholder="Questions, partner requirements, next steps…"
            />
          </Field>
        </div>
        <div className="upload-box" onClick={() => fileRef.current?.click()}>
          <Upload size={22} />
          <b>Attach bid documents</b>
          <span>PDF, Word, Excel, PowerPoint, images, TXT or ZIP</span>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            onChange={e => setFiles(Array.from(e.target.files || []))}
          />
          {files.length > 0 && (
            <div className="file-list">
              {files.map(f => (
                <span key={f.name}>
                  <Paperclip size={14} />
                  {f.name}
                </span>
              ))}
            </div>
          )}
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button className="primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save bid'}
          </button>
        </div>
      </form>
    </>
  );
}
function Field({ label, children, wide }: any) {
  return (
    <label className={wide ? 'field wide' : 'field'}>
      <span>{label}</span>
      {children}
    </label>
  );
}
function TenderDrawer({
  tender,
  profile,
  users,
  attachments,
  activities,
  onClose,
  onChanged,
  setNotice,
}: any) {
  const [busy, setBusy] = useState(false);
  const [subRef, setSubRef] = useState(tender.submissionReference || '');
  const [subMethod, setSubMethod] = useState(tender.submissionMethod || '');
  const [subReceipt, setSubReceipt] = useState(tender.submissionReceiptUrl || '');
  const [subNotes, setSubNotes] = useState(tender.submissionNotes || '');
  const [status, setStatus] = useState(tender.status);
  const [assignee, setAssignee] = useState(tender.assigneeId || '');
  const [revision, setRevision] = useState<number>(tender.revision || 1);
  const [confirm, setConfirm] = useState<{ type: 'attachment' | 'bid' | 'apply' | 'decline'; attachment?: Attachment } | null>(null);
  async function saveChanges() {
    setBusy(true);
    try {
      const response = await api.put(`/api/tenders/${tender.id}`, {
        status,
        assigneeId: assignee,
        expectedRevision: revision,
      });
      setRevision(Number(response.data.tender?.revision || revision + 1));
      invalidateApiCache(['/api/tenders', `/api/tenders/${tender.id}/`, '/api/kpis', '/api/history']);
      await onChanged();
      setNotice('Bid updated.');
    } catch (e: any) {
      setNotice(e?.message || 'Update failed.');
    } finally {
      setBusy(false);
    }
  }
  function requestApply() { setConfirm({ type: 'apply' }); }
  async function apply() {
    setBusy(true);
    try {
      await api.post(`/api/tenders/${tender.id}/apply`, {
        submissionReference: subRef,
        submissionMethod: subMethod,
        submissionReceiptUrl: subReceipt,
        submissionNotes: subNotes,
        expectedRevision: revision,
      });
      invalidateApiCache(['/api/tenders', `/api/tenders/${tender.id}/`, '/api/kpis', '/api/history']);
      await onChanged();
      setConfirm(null);
      setNotice('Bid marked Applied.');
    } catch (e: any) {
      setNotice(e?.message || 'Could not mark Applied.');
    } finally {
      setBusy(false);
    }
  }
  function requestDecline() { setConfirm({ type: 'decline' }); }
  async function decline() {
    setBusy(true);
    try {
      await api.post(`/api/tenders/${tender.id}/decline`, { expectedRevision: revision });
      invalidateApiCache(['/api/tenders', `/api/tenders/${tender.id}/`, '/api/kpis', '/api/history']);
      await onChanged();
      setConfirm(null);
      setNotice('Bid marked Declined.');
    } catch (e: any) {
      setNotice(e?.message || 'Could not decline.');
    } finally {
      setBusy(false);
    }
  }
  async function download(a: Attachment) {
    try {
      const r = await api.get(`/api/attachments/${a.id}/url`);
      window.open(r.data.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) {
      setNotice(e?.message || 'Could not open document.');
    }
  }
  async function removeAttachment(a: Attachment) {
    setConfirm({ type: 'attachment', attachment: a });
  }
  async function removeTender() {
    if (!profile.permissions?.includes('bids.delete')) return;
    setConfirm({ type: 'bid' });
  }
  async function performConfirmedDelete() {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm.type === 'attachment' && confirm.attachment) {
        await api.delete(`/api/attachments/${confirm.attachment.id}`);
        invalidateApiCache([`/api/tenders/${tender.id}/attachments`, `/api/tenders/${tender.id}/activity`]);
        setNotice('Document deleted.', 'success');
        setConfirm(null);
        await onChanged();
      } else {
        await api.delete(`/api/tenders/${tender.id}`);
        invalidateApiCache(['/api/tenders', '/api/history', '/api/kpis', `/api/tenders/${tender.id}/`]);
        setNotice('Bid deleted. Its text history remains available in Bid History.', 'success');
        setConfirm(null);
        await onChanged();
        onClose();
      }
    } catch (e: any) {
      setNotice(e?.message || 'The deletion could not be completed.', 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={e => e.stopPropagation()}>
        <div className="drawer-head">
          <button className="icon-btn" onClick={onClose}>
            <ChevronLeft size={20} />
          </button>
          <div>
            <span
              className={`status ${tender.status.toLowerCase().replaceAll(' ', '-')}`}
            >
              {tender.status}
            </span>
            <h2 id="bid-detail-title">{tender.title}</h2>
            <p>
              {tender.organisation}
              {tender.reference ? ` · ${tender.reference}` : ''}
            </p>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="drawer-body">
          <div className={`deadline ${urgency(tender.deadline).tone}`}>
            <CalendarDays size={18} />
            <div>
              <small>Deadline</small>
              <b>{fmtDate(tender.deadline)}</b>
              <span>{urgency(tender.deadline).label}</span>
            </div>
          </div>
          <section>
            <h3>Details</h3>
            <p className="long-text">
              {tender.description || 'No description provided.'}
            </p>
            <div className="detail-grid">
              <div>
                <small>Category</small>
                <b>{tender.category || 'Other'}</b>
              </div>
              <div>
                <small>Submitted</small>
                <b>{fmtDate(tender.submittedAt)}</b>
              </div>
              <div>
                <small>Source</small>
                <b>{tender.source || '—'}</b>
              </div>
              <div>
                <small>URL</small>
                {tender.url ? (
                  <a href={tender.url} target="_blank" rel="noreferrer">
                    Open source
                  </a>
                ) : (
                  <b>—</b>
                )}
              </div>
            </div>
          </section>
          <section>
            <h3>Manage</h3>
            <div className="manage-grid">
              <Field label="Status">
                <select
                  value={status}
                  onChange={e => setStatus(e.target.value)}
                >
                  {STATUSES.filter(s => !['Applied', 'Declined'].includes(s)).map(s => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </Field>
              <Field label="Assignee">
                <select
                  value={assignee}
                  onChange={e => setAssignee(e.target.value)}
                  disabled={!profile.permissions?.includes('bids.assign') || busy}
                >
                  <option value="">Unassigned</option>
                  {users.map((u: User) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <button className="secondary" disabled={busy} onClick={saveChanges}>
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </section>
          <BidWorkspace tenderId={tender.id} revision={revision} users={users} canEdit={Boolean(profile.permissions?.includes('bids.edit'))} onRevision={setRevision} />
          <section>
            <div className="section-title">
              <h3>Attachments</h3>
              <Paperclip size={16} />
            </div>
            {attachments.length ? (
              <div className="attachments">
                {attachments.map((a: Attachment) => (
                  <div className='attachment-row' key={a.id}>
                    <button onClick={() => download(a)}>
                      <FileText size={17} />
                      <span>
                        {a.filename}
                        <small>{(a.size / 1024 / 1024).toFixed(2)} MB</small>
                      </span>
                    </button>
                    {profile.permissions?.includes('attachments.delete') && <button className='mini-btn' onClick={() => removeAttachment(a)}>Delete</button>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted">No attachments.</p>
            )}
          </section>
          <section>
            <h3>Activity</h3>
            <div className="timeline">
              {activities.map((a: Activity) => (
                <div key={a.id}>
                  <span>{initials(a.actorName)}</span>
                  <p>
                    <b>{a.actorName}</b> {a.action}
                    {a.detail ? (
                      <>
                        <br />
                        <small>{a.detail}</small>
                      </>
                    ) : null}
                    <time>{fmtDate(a.createdAt)}</time>
                  </p>
                </div>
              ))}
            </div>
          </section>
          {profile.permissions?.includes('bids.apply') &&
            tender.status !== 'Applied' &&
            tender.status !== 'Declined' && (
              <section className="apply-box">
                <h3>Record submission</h3>
                <p>Record enough evidence for another team member to verify that the bid was actually submitted.</p>
                {tender.status !== 'Ready to Submit' && <div className="form-error">Move the bid to <b>Ready to Submit</b> after the final compliance and submission checks. Only then can it be recorded as Applied.</div>}
                <div className="form-grid">
                  <Field label="Submission method *"><select value={subMethod} onChange={e => setSubMethod(e.target.value)}><option value="">Select method</option><option>MANePS</option><option>Portal upload</option><option>Email</option><option>Physical submission</option><option>Courier</option><option>Other</option></select></Field>
                  <Field label="Submission reference"><input value={subRef} onChange={e => setSubRef(e.target.value)} placeholder="Receipt / acknowledgement / reference" /></Field>
                  <Field label="Receipt URL"><input value={subReceipt} onChange={e => setSubReceipt(e.target.value)} placeholder="https://…" /></Field>
                  <Field label="Submission notes" wide><textarea rows={3} value={subNotes} onChange={e => setSubNotes(e.target.value)} placeholder="Confirmation details, recipient, timestamp, portal response…" /></Field>
                </div>
                <button
                  className="primary wide"
                  onClick={requestApply}
                  disabled={busy || tender.status !== 'Ready to Submit' || !subMethod || (!subRef && !subReceipt && !subNotes)}
                >
                  <Check size={17} /> Confirm submission
                </button>
              </section>
            )}
          {profile.permissions?.includes('bids.decline') && tender.status !== 'Applied' && (
            <button className='danger-btn' onClick={requestDecline} disabled={busy}>
              Mark Declined
            </button>
          )}
          {profile.permissions?.includes('bids.delete') && (
            <button className='danger-btn' onClick={removeTender} disabled={busy}>
              <Trash2 size={16} /> Delete bid and documents
            </button>
          )}
        </div>
      </aside>
      {confirm && (
        <ConfirmDialog
          title={confirm.type === 'bid' ? 'Delete this bid?' : confirm.type === 'attachment' ? 'Delete this document?' : confirm.type === 'apply' ? 'Mark this bid as Applied?' : 'Mark this bid as Declined?'}
          description={confirm.type === 'bid' ? `“${tender.title}” and its stored documents will be permanently removed from the active workspace.` : confirm.type === 'attachment' ? `“${confirm.attachment?.filename || 'This document'}” will be permanently removed from storage.` : confirm.type === 'apply' ? `This will close “${tender.title}” as a submitted bid and record the submission timestamp.` : `This will close “${tender.title}” as Declined.`}
          impact={confirm.type === 'bid' ? 'A text-only record of this bid will remain in Bid History so the team can retain its procurement history.' : confirm.type === 'attachment' ? 'The bid itself will remain. Only the stored document will be removed.' : confirm.type === 'apply' ? 'Applied is a final workflow state. Confirm that the submission has actually been made before continuing.' : 'Declined is a final workflow state for this bid.'}
          actionLabel={confirm.type === 'bid' ? 'Delete bid' : confirm.type === 'attachment' ? 'Delete document' : confirm.type === 'apply' ? 'Mark Applied' : 'Mark Declined'}
          busy={busy}
          onCancel={() => !busy && setConfirm(null)}
          onConfirm={confirm.type === 'apply' ? apply : confirm.type === 'decline' ? decline : performConfirmedDelete}
        />
      )}
    </div>
  );
}
function ConfirmDialog({ title, description, impact, actionLabel, busy, onCancel, onConfirm }: { title: string; description: string; impact: string; actionLabel: string; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className="modal-backdrop" role="presentation" onClick={() => !busy && onCancel()}>
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <div className="modal-head">
          <div><h2 id="confirm-title">{title}</h2><p>This action cannot be undone.</p></div>
          <button className="icon-btn" onClick={onCancel} disabled={busy} aria-label="Close confirmation"><X size={18} /></button>
        </div>
        <div className="modal-body">
          <p className="confirm-copy">{description}</p>
          <div className="confirm-impact">{impact}</div>
          <div className="modal-actions">
            <button className="secondary" onClick={onCancel} disabled={busy}>Keep it</button>
            <button className="danger-btn" onClick={onConfirm} disabled={busy}>{busy ? 'Working…' : actionLabel}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
function HistoryView({ history }: { history: BidHistory[] }) {
  return (
    <>
      <PageHead title="Bid History" subtitle="Text-only records of bids previously removed from the active workspace." />
      <section className="panel">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Bid</th><th>Organisation</th><th>Status</th><th>Deadline</th><th>Deleted</th><th>Documents</th></tr></thead>
            <tbody>
              {history.length ? history.map(item => (
                <tr key={item.id}>
                  <td><b>{item.title}</b><small>{item.reference || 'No reference'}</small></td>
                  <td>{item.organisation}</td>
                  <td><span className="history-status">{item.status}</span></td>
                  <td>{fmtDate(item.deadline)}</td>
                  <td>{fmtDate(item.deletedAt)}</td>
                  <td>{item.attachmentCount}</td>
                </tr>
              )) : <tr><td colSpan={6} className="empty">No archived bids yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
function NotificationPopover({ notices, onRead, onReadAll, onClear }: any) { const unread = notices.filter((n: Notice) => !n.read).length; return <section className='notification-popover' role='dialog' aria-label='Notifications'><div className='notification-popover-head'><div><h2>Notifications</h2><span>{unread ? `${unread} unread` : 'All caught up'}</span></div><div className='notification-popover-actions'>{unread > 0 && <button className='text-btn' onClick={onReadAll}>Mark all read</button>}{notices.length > 0 && <button className='text-btn' onClick={onClear}>Clear</button>}</div></div><div className='notification-popover-list'>{notices.length ? notices.slice(0, 12).map((n: Notice) => <button className={n.read ? 'notification-item read' : 'notification-item'} key={n.id} onClick={() => !n.read && onRead(n.id)}><span className='notification-item-icon'><Bell size={16} /></span><span className='notification-item-copy'><b>{n.title}</b><span>{n.body}</span><small>{fmtDate(n.createdAt)}</small></span>{!n.read && <i aria-label='Unread' />}</button>) : <div className='notification-empty'><Bell size={20} /><b>No notifications</b><span>You are all caught up.</span></div>}</div></section>; }
  /* stale duplicate notification markup removed */ /* <section>      <div className="notification-popover-head">        <div><h2>Notifications</h2><span>{unread ? `${unread} unread` : 'All caught up'}</span></div>        <div className="notification-popover-actions">          {unread > 0 && <button className="text-btn" onClick={onReadAll}>Mark all read</button>}          {notices.length > 0 && <button className="text-btn" onClick={onClear}>Clear</button>}        </div>      </div>      <div className="notification-popover-list">        {notices.length ? notices.slice(0, 12).map((n: Notice) => (          <button className={n.read ? 'notification-item read' : 'notification-item'} key={n.id} onClick={() => !n.read && onRead(n.id)}>            <span className="notification-item-icon"><Bell size={16} /></span>            <span className="notification-item-copy"><b>{n.title}</b><span>{n.body}</span><small>{fmtDate(n.createdAt)}</small></span>            {!n.read && <i aria-label="Unread" />}          </button>        )) : <div className="notification-empty"><Bell size={20} /><b>No notifications</b><span>You are all caught up.</span></div>}      </div>    </section>  );} */ function Notifications({ notices, onRead }: any) {
  return (
    <>
      <PageHead
        title="Notifications"
        subtitle="Deadline reminders and team activity that need your attention."
      />
      <section className="panel notice-list">
        {notices.length ? (
          notices.map((n: Notice) => (
            <button
              className={n.read ? 'notice read' : 'notice'}
              key={n.id}
              onClick={() => !n.read && onRead(n.id)}
            >
              <Bell size={18} />
              <div>
                <b>{n.title}</b>
                <p>{n.body}</p>
                <small>{fmtDate(n.createdAt)}</small>
              </div>
              {!n.read && <i />}
            </button>
          ))
        ) : (
          <div className="empty-state">
            <Bell size={24} />
            <b>No notifications</b>
            <span>You are all caught up.</span>
          </div>
        )}
      </section>
    </>
  );
}
function People({ users, onChange }: any) {
  return (
    <>
      <PageHead
        title="People"
        subtitle="Manage BidWatch access and submission permissions."
      />
      <section className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Can mark Applied</th>
                <th>Active</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u: User) => (
                <tr key={u.id}>
                  <td>
                    <b>{u.name}</b>
                    <small>{u.email}</small>
                  </td>
                  <td>
                    <span className="status neutral">{u.role}</span>
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={u.canMarkApplied}
                      onChange={async e => {
                        await api.put(`/api/users/${u.id}`, {
                          canMarkApplied: e.target.checked,
                        });
                        onChange();
                      }}
                    />
                  </td>
                  <td>{u.active ? 'Active' : 'Inactive'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
function ProfileView({ profile, onSaved, setNotice }: any) {
  const [name, setName] = useState(profile.name || '');
  const [saving, setSaving] = useState(false);
  return (
    <>
      <PageHead title="Profile" subtitle="Manage the name shown to your BidWatch team." />
      <section className="panel settings-page">
        <div className="profile-hero"><span>{initials(name || profile.name || profile.email)}</span><div><h2>{name || profile.name}</h2><p>{profile.email}</p><small>{profile.role}</small></div></div>
        <form onSubmit={async event => { event.preventDefault(); setSaving(true); try { await api.put('/api/me/profile', { name }); await onSaved(); setNotice('Profile updated.', 'success'); } catch { setNotice('Could not update your profile.', 'error'); } finally { setSaving(false); } }}>
          <label className="field"><span>Display name</span><input value={name} onChange={e => setName(e.target.value)} maxLength={120} required /></label>
          <label className="field"><span>Google account</span><input value={profile.email} readOnly /></label>
          <div className="form-actions"><span>Authentication is managed by Google.</span><button className="primary" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button></div>
        </form>
      </section>
    </>
  );
}
function SettingsView({ profile, setNotice }: any) {
  return (
    <>
      <PageHead title="Settings" subtitle="Your BidWatch workspace preferences." />
      <section className="panel settings-page">
        <div className="settings-section"><div><h2>Notifications</h2><p>Choose how BidWatch can alert you about deadlines and workspace activity.</p></div><NotificationPreferences setNotice={setNotice} /></div>
        <div className="settings-section"><div><h2>Deadline reminders</h2><p>BidWatch generates reminders 14, 7, 3 and 1 day before a deadline, on the deadline day, and when a bid becomes overdue.</p></div></div>
        <div className="settings-section"><div><h2>Access</h2><p>Your permissions are controlled by your assigned BidWatch role. Contact an administrator if your access needs to change.</p></div></div>
      </section>
    </>
  );
}
function NotificationPreferences({ setNotice }: any) {
  const [env, setEnv] = useState<any>(null);
  useEffect(() => { void import('./platform').then(() => setEnv({ supported: true })); }, []);
  return <div className="notification-preferences"><div><b>Browser notifications</b><span>Receive deadline alerts outside BidWatch when your browser supports push notifications.</span></div><button className="secondary" onClick={async () => { try { const mod = await import('./platform'); await mod.notifications.subscribe({ showUi: true }); setNotice('Browser notifications enabled.', 'success'); } catch { setNotice('Browser notifications could not be enabled. Check your browser permission and try again.', 'warning'); } }}>{env?.supported ? 'Enable browser notifications' : 'Enable browser notifications'}</button><div className="email-notification-note"><b>Email notifications</b><span>Email delivery is supported as a planned integration, but it requires a transactional email provider and verified sending domain before it can send production mail.</span></div></div>;
}
function AboutView() {
  return (
    <>
      <PageHead title="About BidWatch" subtitle="Internal procurement opportunity tracking for Turtle Tech." />
      <section className="panel about-page">
        <div><b>BidWatch</b><p>A controlled workspace for discovering, reviewing, assigning, preparing and tracking procurement opportunities through submission.</p></div>
        <div><b>Workflow</b><p>Bids move through defined stages from intake and review through preparation and final submission. A bid can also be marked Declined when it is not pursued.</p></div>
        <div><b>Security model</b><p>Access is provisioned by administrators, authenticated through Google, and enforced with server-side role permissions.</p></div>
      </section>
    </>
  );
}
function LegacySettingsView({ setNotice }: any) { return <><PageHead title='Settings' subtitle='Your BidWatch workspace preferences.' /><section className='panel settings-page'><div className='settings-section'><div><h2>Notifications</h2><p>Receive deadline alerts in your browser when supported.</p></div><button className='secondary' onClick={async () => { try { const mod = await import('./platform'); await mod.notifications.subscribe({ showUi: true }); setNotice('Browser notifications enabled.', 'success'); } catch { setNotice('Browser notifications could not be enabled. Check browser permissions and try again.', 'warning'); } }}>Enable browser notifications</button></div><div className='settings-section'><div><h2>Email notifications</h2><p>Email delivery requires a transactional email provider and verified sending domain before production mail can be sent.</p></div><span className='status neutral'>Provider configuration required</span></div><div className='settings-section'><div><h2>Deadline reminders</h2><p>Reminders are generated 14, 7, 3 and 1 day before a deadline, on deadline day, and when overdue.</p></div></div><div className='settings-section'><div><h2>Access</h2><p>Your permissions are controlled by your assigned BidWatch role.</p></div></div></section></>; }
function LegacySettingsRulesRemoved() { return null; } /*
      <section className="panel settings">
        <div>
          <b>Deadline reminders</b>
          <span>
            14, 7, 3 and 1 day before deadline, on deadline day, and overdue.
          </span>
        </div>
        <div>
          <b>Default access</b>
          <span>
            New sign-ins become Members until an administrator changes their
            role.
          </span>
        </div>
        <div>
          <b>Application control</b>
          <span>
            Only Authorised and Admin users can mark a bid Applied or Declined.
          </span>
        </div>
      </section>
    </>
  );
}
*/ function TenderDrawerPlaceholder() {
  return null;
}
