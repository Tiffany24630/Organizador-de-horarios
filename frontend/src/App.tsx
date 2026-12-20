import { useEffect, useMemo, useState, type FormEvent } from 'react'
import './App.css'
import { groupScheduleBlocks, type VisualScheduleBlock } from './scheduleGrouping'
import EnhancedPlanner from './ProposalPlanner'
import { findBlockConflicts, validateEditForm } from './timeBlockEditing'

type View = 'personas' | 'horarios' | 'planificar' | 'proyectos' | 'admin'
type Person = { id_person: number; name: string; email: string; active: boolean }
type Activity = { id_activity: number; person_id: number; name: string; type: string; description?: string }
type Block = { id_block: number; activity_id: number; day_of_week: string; start_time: string; end_time: string; room?: string | null }
type ImportRow = { activity: string; day: string; start: string; end: string; room?: string | null }
type ImportError = { type: string; row?: number | null; message?: string; data?: Partial<ImportRow> }
type ProposalConflict = { session: { day: string; start: string; end: string }; blocks: { activity: string; day: string; start: string; end: string }[] }
type ProposalPerson = { person_id: number; name?: string; minutes: number; minutes_per_session: number[]; can_attend: boolean; reason?: string | null; conflicts?: ProposalConflict[] }
type Proposal = { proposal_id: number; name: string; score: number; attendance: number; attending_count: number; total_people: number; explanation: string; sessions: { day: string; start: string; end: string }[]; people: ProposalPerson[] }
type DayRange = { enabled: boolean; start: string; end: string }
type CurrentUser = { id_user: number; name: string; email: string; system_role: string; must_change_password: boolean }
type Project = { id_project: number; name: string; description?: string; owner_id: number; archived: boolean; permission?: string }
type GuestProject = Project & { guest_permission?: string; display_name?: string }

const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']
const dayNames: Record<string, string> = { MONDAY: 'Lunes', TUESDAY: 'Martes', WEDNESDAY: 'Miércoles', THURSDAY: 'Jueves', FRIDAY: 'Viernes', SATURDAY: 'Sábado', SUNDAY: 'Domingo' }
const configuredApiBase = (import.meta.env.VITE_API_URL || '').trim().replace(/\/$/, '')
const apiBase = configuredApiBase || (window.location.protocol === 'file:' ? 'http://127.0.0.1:8765' : '/api')
let activeProjectId: number | null = null

function LoadingScreen({ label }: { label: string }) {
  return <main className="loading-shell" aria-live="polite" aria-busy="true">
    <div className="loading-glow loading-glow-one" />
    <div className="loading-glow loading-glow-two" />
    <section className="loading-card">
      <div className="loading-brand"><span className="loading-brand-mark">OH</span><span><strong>Organizador</strong><small>de horarios</small></span></div>
      <div className="loading-content">
        <div className="loading-copy">
          <span className="loading-kicker">TU TIEMPO, MEJOR ORGANIZADO</span>
          <h1>Preparando tu<br /><em>espacio de trabajo.</em></h1>
          <p>{label}</p>
          <div className="loading-progress" role="progressbar" aria-label="Cargando" aria-valuemin={0} aria-valuemax={100}><span /></div>
          <div className="loading-steps"><span className="loading-step active"><i>✓</i> Sesión segura</span><span className="loading-step"><i>2</i> Tus proyectos</span><span className="loading-step"><i>3</i> Tu agenda</span></div>
        </div>
        <div className="loading-calendar" aria-hidden="true">
          <div className="loading-calendar-head"><span><b>MI AGENDA</b><small>Esta semana</small></span><strong>✦</strong></div>
          <div className="loading-days"><b>L</b><b>M</b><b>M</b><b>J</b><b>V</b></div>
          <div className="loading-grid"><span /><span /><span className="loading-event event-blue" /><span /><span /><span /><span className="loading-event event-yellow" /><span /><span /><span /><span className="loading-event event-purple" /><span /><span /><span /><span /><span /><span /></div>
          <div className="loading-floating-card"><span>✓</span><div><b>Todo en orden</b><small>Tu semana toma forma</small></div></div>
          <div className="loading-orbit loading-orbit-one" /><div className="loading-orbit loading-orbit-two" />
        </div>
      </div>
      <div className="loading-footer"><span className="loading-pulse" /> Conectando tus horarios <span className="loading-dots">···</span></div>
    </section>
  </main>
}

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers)
  if (!(options?.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  if (activeProjectId !== null && !headers.has('X-Project-ID')) headers.set('X-Project-ID', String(activeProjectId))
  let response: Response
  try {
    response = await fetch(`${apiBase}${path}`, {
      ...options,
      credentials: 'include',
      headers,
    })
  } catch {
    throw new Error(`No se pudo conectar con el servidor (${apiBase}). Verifica VITE_API_URL y que la API esté activa.`)
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({ detail: 'Error de conexión' }))
    throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail))
  }
  return response.status === 204 ? (undefined as T) : response.json()
}

function App() {
  const [user, setUser] = useState<CurrentUser | null>(null)
  const [guestProject, setGuestProject] = useState<GuestProject | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState<number | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [view, setView] = useState<View>('personas')
  const [people, setPeople] = useState<Person[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [blocks, setBlocks] = useState<Block[]>([])
  const [selectedPerson, setSelectedPerson] = useState<number | null>(null)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [loading, setLoading] = useState(true)
  const inviteToken = window.location.pathname.match(/^\/invite\/([^/]+)/)?.[1]

  const loadProjects = async () => {
    const data = await api<Project[]>('/projects')
    setProjects(data)
    const nextId = data.some(project => project.id_project === projectId) ? projectId : data[0]?.id_project ?? null
    activeProjectId = nextId
    setProjectId(nextId)
  }

  const reload = async () => {
    try {
      const [personsData, activitiesData, blocksData] = await Promise.all([
        api<Person[]>('/people/'), api<Activity[]>('/activities/'), api<Block[]>('/time-blocks/'),
      ])
      setPeople(personsData)
      setActivities(activitiesData)
      setBlocks(blocksData)
      setSelectedPerson(current => current ?? personsData[0]?.id_person ?? null)
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'No se pudo cargar la aplicación', error: true })
    } finally { setLoading(false) }
  }

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    void (async () => {
      try {
        const current = await api<CurrentUser>('/auth/me')
        setUser(current)
        if (!current.must_change_password) await loadProjects()
      } catch { setUser(null) } finally { setAuthLoading(false) }
    })()
  }, [])
  useEffect(() => { if ((user || guestProject) && projectId !== null) void reload() }, [user, guestProject, projectId])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const selected = people.find(person => person.id_person === selectedPerson)
  const personActivities = activities.filter(activity => activity.person_id === selectedPerson)
  const activityIds = new Set(personActivities.map(activity => activity.id_activity))
  const personBlocks = blocks.filter(block => activityIds.has(block.activity_id))

  if (authLoading) return <LoadingScreen label="Cargando sesión…" />
  if (!user && !guestProject && inviteToken) return <GuestInviteScreen token={inviteToken} onAccepted={project => { activeProjectId = project.id_project; setProjectId(project.id_project); setProjects([project]); setGuestProject(project) }} />
  if (!user && !guestProject) return <BeautifulLoginScreen onLogin={async () => { const current = await api<CurrentUser>('/auth/me'); setUser(current); if (!current.must_change_password) await loadProjects() }} />
  if (user?.must_change_password) return <PasswordChangeScreen onChanged={async () => { const current = await api<CurrentUser>('/auth/me'); setUser(current); await loadProjects() }} />
  if (user && projects.length === 0) return <ProjectPicker user={user} onChanged={loadProjects} onLogout={async () => { await api('/auth/logout', { method: 'POST' }); setUser(null) }} />
  const selectedProject = projects.find(project => project.id_project === projectId) ?? projects[0]
  activeProjectId = selectedProject.id_project

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">OH</span><span><strong>Organizador</strong><small>de horarios</small></span></div>
        <nav>
          <NavButton active={view === 'proyectos'} icon="⌂" label="Proyectos" onClick={() => setView('proyectos')} count={projects.length} />
          {user?.system_role === 'superadmin' && <NavButton active={view === 'admin'} icon="⚙" label="Administración" onClick={() => setView('admin')} />}
          <NavButton active={view === 'personas'} icon="♙" label="Personas" onClick={() => setView('personas')} count={people.length} />
          <NavButton active={view === 'horarios'} icon="▦" label="Horarios" onClick={() => setView('horarios')} />
          <NavButton active={view === 'planificar'} icon="✦" label="Planificar actividad" onClick={() => setView('planificar')} />
        </nav>
      </aside>

      <main>
        <header className="topbar"><div><span className="eyebrow">ORGANIZADOR DE HORARIOS</span><h1>{view === 'personas' ? 'Personas' : view === 'horarios' ? 'Horarios individuales' : 'Planificar una actividad'}</h1></div><button className="primary" onClick={() => setView('planificar')}>＋ Nueva actividad</button></header>
        <div className="project-switcher"><label>Proyecto <select value={selectedProject.id_project} onChange={event => { const id = Number(event.target.value); activeProjectId = id; setProjectId(id) }}>{projects.map(project => <option key={project.id_project} value={project.id_project}>{project.name}</option>)}</select></label>{user && <button className="link-button" onClick={async () => { await api('/auth/logout', { method: 'POST' }); setUser(null) }}>Salir</button>}</div>
        {notice && <div className={`toast ${notice.error ? 'error' : ''}`}>{notice.text}</div>}
        {loading ? <LoadingScreen label="Organizando tu espacio de trabajo…" /> : (
          <>
            {view === 'proyectos' && <ProjectDashboard projects={projects} activeProject={selectedProject} isGuest={!user} onChanged={loadProjects} notify={setNotice} />}
            {view === 'admin' && user?.system_role === 'superadmin' && <AdminPanel notify={setNotice} />}
            {view === 'personas' && <PeoplePanel people={people} onChanged={reload} notify={setNotice} onOpenSchedule={id => { setSelectedPerson(id); setView('horarios') }} />}
            {view === 'horarios' && <SchedulesPanel people={people} selected={selected} selectedPerson={selectedPerson} setSelectedPerson={setSelectedPerson} activities={personActivities} blocks={personBlocks} onChanged={reload} notify={setNotice} />}
            {view === 'planificar' && <EnhancedPlanner people={people.filter(person => person.active)} notify={setNotice} onAccepted={async () => { await reload(); setView('horarios') }} api={api} />}
          </>
        )}
      </main>
    </div>
  )
}

function BeautifulLoginScreen({ onLogin }: { onLogin: () => Promise<void> }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true)
    try { await api('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }); await onLogin() }
    catch (value) { setError(value instanceof Error ? value.message : 'No se pudo iniciar sesión') }
    finally { setBusy(false) }
  }
  const requestRecovery = () => { const message = window.prompt('Escribe un mensaje breve para el superadmin'); if (message) void api('/auth/recovery-requests', { method: 'POST', body: JSON.stringify({ email, message }) }) }
  return <main className="auth-shell"><section className="auth-card"><div className="auth-visual"><div className="auth-brand"><span className="auth-mark">OH</span><span><strong>Organizador</strong><small>de horarios</small></span></div><div className="auth-visual-copy"><span className="auth-kicker">TU TIEMPO, MEJOR ORGANIZADO</span><h1>Planifica juntos.<br /><em>Avanza mejor.</em></h1><p>Coordina personas, disponibilidades y actividades desde un solo espacio de trabajo.</p><div className="auth-benefits"><span><i>✓</i> Proyectos colaborativos</span><span><i>✓</i> Horarios siempre claros</span><span><i>✓</i> Acceso seguro desde cualquier lugar</span></div></div><div className="auth-orbit auth-orbit-one" /><div className="auth-orbit auth-orbit-two" /></div><form className="auth-form" onSubmit={submit}><div className="auth-form-heading"><span className="eyebrow">ESPACIO DE TRABAJO</span><h2>Bienvenido de nuevo</h2><p>Ingresa para continuar con tus proyectos.</p></div><label>Correo electrónico<input type="email" value={email} onChange={event => setEmail(event.target.value)} required autoComplete="email" placeholder="tu@correo.com" /></label><label>Contraseña<div className="password-field"><input type={showPassword ? 'text' : 'password'} value={password} onChange={event => setPassword(event.target.value)} required autoComplete="current-password" placeholder="Tu contraseña" /><button type="button" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setShowPassword(value => !value)}>{showPassword ? 'Ocultar' : 'Mostrar'}</button></div></label>{error && <div className="auth-error" role="alert"><strong>No pudimos iniciar sesión</strong><span>{error}</span></div>}<button className="primary auth-submit" disabled={busy}>{busy ? <><span className="spinner" /> Verificando…</> : 'Iniciar sesión'}</button><button type="button" className="recovery-button" onClick={requestRecovery}>¿Olvidaste tu contraseña?</button><div className="auth-divider"><span>o</span></div><a className="guest-link" href="/">¿Tienes un enlace de invitación? Ábrelo para entrar como invitado.</a></form></section><p className="auth-footer">Tus datos están protegidos y solo son visibles para los proyectos a los que perteneces.</p></main>
}

export function LoginScreen({ onLogin }: { onLogin: () => Promise<void> }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => { event.preventDefault(); setError(''); try { await api('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }); await onLogin() } catch (value) { setError(value instanceof Error ? value.message : 'No se pudo iniciar sesión') } }
  const requestRecovery = () => { const message = window.prompt('Escribe un mensaje para el superadmin'); if (message) void api('/auth/recovery-requests', { method: 'POST', body: JSON.stringify({ email, message }) }) }
  return <main className="auth-shell"><form className="panel form-card" onSubmit={submit}><span className="eyebrow">ORGANIZADOR DE HORARIOS</span><h1>Iniciar sesión</h1><label>Correo electrónico<input type="email" value={email} onChange={event => setEmail(event.target.value)} required autoComplete="email" /></label><label>Contraseña<input type="password" value={password} onChange={event => setPassword(event.target.value)} required autoComplete="current-password" /></label>{error && <div className="toast error">{error}</div>}<button className="primary">Entrar</button><button type="button" className="link-button" onClick={requestRecovery}>Solicitar recuperación</button></form></main>
}

function GuestInviteScreen({ token, onAccepted }: { token: string; onAccepted: (project: GuestProject) => void }) {
  const [displayName, setDisplayName] = useState('')
  const [accessKey, setAccessKey] = useState('')
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const result = await api<{ project: GuestProject; display_name: string; permission: string }>(`/projects/invites/${encodeURIComponent(token)}/accept`, { method: 'POST', body: JSON.stringify({ display_name: displayName, access_key: accessKey || null }) })
      onAccepted({ ...result.project, permission: result.permission, display_name: result.display_name })
    } catch (value) { setError(value instanceof Error ? value.message : 'La invitación no es válida') }
  }
  return <main className="auth-shell"><form className="panel form-card" onSubmit={submit}><span className="eyebrow">INVITACIÓN A PROYECTO</span><h1>Acceder como invitado</h1><p>Escribe tu nombre para entrar. También puedes iniciar sesión desde la pantalla principal si tienes una cuenta.</p><label>Tu nombre<input value={displayName} onChange={event => setDisplayName(event.target.value)} required /></label><label>Clave del enlace (si la tienes)<input type="password" value={accessKey} onChange={event => setAccessKey(event.target.value)} /></label>{error && <div className="toast error">{error}</div>}<button className="primary">Entrar al proyecto</button><a className="link-button" href="/">Iniciar sesión</a></form></main>
}

function ProjectDashboard({ projects, activeProject, isGuest, onChanged, notify }: { projects: Project[]; activeProject: Project; isGuest: boolean; onChanged: () => Promise<void>; notify: (value: { text: string; error?: boolean }) => void }) {
  const [name, setName] = useState('')
  const [permission, setPermission] = useState<'viewer' | 'editor'>('viewer')
  const [inviteUrl, setInviteUrl] = useState('')
  const [archived, setArchived] = useState<Project[]>([])
  const [members, setMembers] = useState<Array<{ id_user: number; name: string; email: string; permission: string }>>([])
  const [targetUserId, setTargetUserId] = useState('')
  const [transferPassword, setTransferPassword] = useState('')
  useEffect(() => { if (!isGuest) void api<Project[]>('/projects?include_archived=true').then(data => setArchived(data.filter(project => project.archived))) }, [isGuest])
  useEffect(() => { if (!isGuest && activeProject.permission === 'owner') void api<typeof members>(`/projects/${activeProject.id_project}/members`).then(setMembers) }, [activeProject.id_project, activeProject.permission, isGuest])
  const createProject = async (event: FormEvent) => { event.preventDefault(); try { await api('/projects', { method: 'POST', body: JSON.stringify({ name, guest_access_enabled: true }) }); setName(''); await onChanged(); notify({ text: 'Proyecto creado' }) } catch (value) { notify({ text: value instanceof Error ? value.message : 'No se pudo crear el proyecto', error: true }) } }
  const createInvite = async () => { try { const result = await api<{ token: string }>(`/projects/${activeProject.id_project}/invites`, { method: 'POST', body: JSON.stringify({ permission, expires_in_hours: 168 }) }); const url = `${window.location.origin}/invite/${result.token}`; setInviteUrl(url); await navigator.clipboard?.writeText(url); notify({ text: 'Enlace creado y copiado' }) } catch (value) { notify({ text: value instanceof Error ? value.message : 'No se pudo crear el enlace', error: true }) } }
  const archive = async () => { if (!window.confirm('¿Archivar este proyecto?')) return; try { await api(`/projects/${activeProject.id_project}`, { method: 'DELETE' }); await onChanged(); notify({ text: 'Proyecto archivado' }) } catch (value) { notify({ text: value instanceof Error ? value.message : 'No se pudo archivar', error: true }) } }
  const transfer = async (event: FormEvent) => { event.preventDefault(); try { await api(`/projects/${activeProject.id_project}/transfer`, { method: 'POST', body: JSON.stringify({ target_user_id: Number(targetUserId), current_password: transferPassword }) }); setTransferPassword(''); await onChanged(); notify({ text: 'Propiedad transferida' }) } catch (value) { notify({ text: value instanceof Error ? value.message : 'No se pudo transferir', error: true }) } }
  const restore = async (id: number) => { try { await api(`/projects/${id}/restore`, { method: 'POST' }); setArchived(current => current.filter(project => project.id_project !== id)); await onChanged(); notify({ text: 'Proyecto restaurado' }) } catch (value) { notify({ text: value instanceof Error ? value.message : 'No se pudo restaurar', error: true }) } }
  return <section className="content two-column"><div className="panel"><span className="eyebrow">DASHBOARD</span><h2>Tus proyectos</h2><div className="people-list">{projects.map(project => <article key={project.id_project}><strong>{project.name}</strong><span>{project.permission === 'owner' ? 'Propietario' : project.permission === 'editor' ? 'Puede editar' : 'Solo lectura'}</span></article>)}</div>{!isGuest && <form className="form-card" onSubmit={createProject}><h3>Nuevo proyecto</h3><label>Nombre<input value={name} onChange={event => setName(event.target.value)} required /></label><button className="primary">Crear proyecto</button></form>}{archived.length > 0 && <><span className="eyebrow">ARCHIVADOS</span>{archived.map(project => <article key={project.id_project}><strong>{project.name}</strong><button className="link-button" onClick={() => void restore(project.id_project)}>Restaurar</button></article>)}</>}</div>{!isGuest && activeProject.permission === 'owner' && <div className="panel form-card"><span className="eyebrow">INVITAR</span><h2>{activeProject.name}</h2><label>Permiso<select value={permission} onChange={event => setPermission(event.target.value as 'viewer' | 'editor')}><option value="viewer">Solo ver</option><option value="editor">Puede editar</option></select></label><button className="primary" onClick={() => void createInvite()}>Crear enlace de invitación</button>{inviteUrl && <label>Enlace generado<input value={inviteUrl} readOnly onFocus={event => event.currentTarget.select()} /></label>}<span className="eyebrow">TRANSFERIR PROPIEDAD</span><form onSubmit={transfer}><label>Nuevo propietario<select value={targetUserId} onChange={event => setTargetUserId(event.target.value)} required><option value="">Selecciona un miembro</option>{members.filter(member => member.permission !== 'owner').map(member => <option key={member.id_user} value={member.id_user}>{member.name} · {member.email}</option>)}</select></label><label>Tu contraseña<input type="password" value={transferPassword} onChange={event => setTransferPassword(event.target.value)} required /></label><button className="secondary">Transferir</button></form><button className="danger-icon" onClick={() => void archive()}>Archivar proyecto</button></div>}</section>
}

function AdminPanel({ notify }: { notify: (value: { text: string; error?: boolean }) => void }) {
  const [users, setUsers] = useState<Array<{ id_user: number; name: string; email: string; active: boolean }>>([])
  const [recoveryRequests, setRecoveryRequests] = useState<Array<{ id_request: number; email: string; message: string; status: string }>>([])
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [password, setPassword] = useState('')
  const load = async () => { const [userData, requestData] = await Promise.all([api<Array<{ id_user: number; name: string; email: string; active: boolean }>>('/admin/users'), api<Array<{ id_request: number; email: string; message: string; status: string }>>('/admin/recovery-requests')]); setUsers(userData); setRecoveryRequests(requestData) }
  useEffect(() => { void load() }, [])
  const create = async (event: FormEvent) => { event.preventDefault(); try { await api('/admin/users', { method: 'POST', body: JSON.stringify({ name, email, temporary_password: password }) }); setName(''); setEmail(''); setPassword(''); await load(); notify({ text: 'Usuario creado' }) } catch (value) { notify({ text: value instanceof Error ? value.message : 'No se pudo crear el usuario', error: true }) } }
  const reset = async (id: number) => { const temporaryPassword = window.prompt('Contraseña temporal (mínimo 12 caracteres)'); if (!temporaryPassword) return; try { await api(`/admin/users/${id}/reset-password`, { method: 'POST', body: JSON.stringify({ temporary_password: temporaryPassword }) }); notify({ text: 'Contraseña temporal actualizada' }); await load() } catch (value) { notify({ text: value instanceof Error ? value.message : 'No se pudo cambiar la contraseña', error: true }) } }
  return <section className="content two-column"><form className="panel form-card" onSubmit={create}><span className="eyebrow">SUPERADMIN</span><h2>Crear usuario</h2><label>Nombre<input value={name} onChange={event => setName(event.target.value)} required /></label><label>Correo<input type="email" value={email} onChange={event => setEmail(event.target.value)} required /></label><label>Contraseña temporal<input type="password" minLength={12} value={password} onChange={event => setPassword(event.target.value)} required /></label><button className="primary">Crear usuario</button></form><div className="panel"><span className="eyebrow">USUARIOS</span><h2>{users.length} registrados</h2><div className="people-list">{users.map(item => <article key={item.id_user}><strong>{item.name}</strong><span>{item.email}</span><small>{item.active ? 'Activo' : 'Inactivo'}</small><button className="link-button" onClick={() => void reset(item.id_user)}>Restablecer contraseña</button></article>)}</div><span className="eyebrow">RECUPERACIONES PENDIENTES</span>{recoveryRequests.filter(item => item.status === 'pending').map(item => <article key={item.id_request}><strong>{item.email}</strong><span>{item.message}</span></article>)}</div></section>
}

function ProjectPicker({ user, onChanged, onLogout }: { user: CurrentUser; onChanged: () => Promise<void>; onLogout: () => Promise<void> }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const create = async (event: FormEvent) => { event.preventDefault(); try { await api('/projects', { method: 'POST', body: JSON.stringify({ name, guest_access_enabled: true, guest_key_required: false }) }); setName(''); await onChanged() } catch (value) { setError(value instanceof Error ? value.message : 'No se pudo crear el proyecto') } }
  return <main className="auth-shell"><section className="panel form-card"><span className="eyebrow">BIENVENIDO, {user.name}</span><h1>Crea tu primer proyecto</h1><form onSubmit={create}><label>Nombre del proyecto<input value={name} onChange={event => setName(event.target.value)} required /></label>{error && <div className="toast error">{error}</div>}<button className="primary">Crear proyecto</button></form><button className="link-button" onClick={() => void onLogout()}>Salir</button></section></main>
}

function PasswordChangeScreen({ onChanged }: { onChanged: () => Promise<void> }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => { event.preventDefault(); try { await api('/auth/change-password', { method: 'POST', body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }) }); await onChanged() } catch (value) { setError(value instanceof Error ? value.message : 'No se pudo cambiar la contraseña') } }
  return <main className="auth-shell"><form className="panel form-card" onSubmit={submit}><span className="eyebrow">SEGURIDAD</span><h1>Cambia tu contraseña</h1><p>Debes establecer una contraseña personal antes de continuar.</p><label>Contraseña temporal<input type="password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} required /></label><label>Nueva contraseña<input type="password" value={newPassword} onChange={event => setNewPassword(event.target.value)} minLength={12} required /></label>{error && <div className="toast error">{error}</div>}<button className="primary">Guardar contraseña</button></form></main>
}

function NavButton({ active, icon, label, count, onClick }: { active: boolean; icon: string; label: string; count?: number; onClick: () => void }) {
  return <button className={active ? 'nav-item active' : 'nav-item'} onClick={onClick}><span>{icon}</span>{label}{count !== undefined && <b>{count}</b>}</button>
}

function PeoplePanel({ people, onChanged, notify, onOpenSchedule }: { people: Person[]; onChanged: () => Promise<void>; notify: (value: { text: string; error?: boolean }) => void; onOpenSchedule: (id: number) => void }) {
  const [editing, setEditing] = useState<Person | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      await api(editing ? `/people/${editing.id_person}` : '/people/', { method: editing ? 'PUT' : 'POST', body: JSON.stringify({ name, email }) })
      setName(''); setEmail(''); setEditing(null); await onChanged(); notify({ text: editing ? 'Persona actualizada' : 'Persona agregada' })
    } catch (error) { notify({ text: (error as Error).message, error: true }) }
  }
  const startEdit = (person: Person) => { setEditing(person); setName(person.name); setEmail(person.email) }
  const remove = async (person: Person) => {
    if (!window.confirm(`¿Eliminar a ${person.name} y todo su horario?`)) return
    try { await api(`/people/${person.id_person}`, { method: 'DELETE' }); await onChanged(); notify({ text: 'Persona eliminada' }) } catch (error) { notify({ text: (error as Error).message, error: true }) }
  }
  return <section className="content two-column"><div className="panel"><div className="panel-title"><div><span className="eyebrow">EQUIPO</span><h2>{people.length} personas</h2></div></div><div className="people-list">{people.map(person => <article key={person.id_person}><div className="avatar">{person.name.split(' ').map(part => part[0]).slice(0, 2).join('').toUpperCase()}</div><div><strong>{person.name}</strong><span>{person.email}</span></div><span className={person.active ? 'status' : 'status inactive'}>{person.active ? 'Activa' : 'Inactiva'}</span><button title="Ver horario" onClick={() => onOpenSchedule(person.id_person)}>▦</button><button title="Editar" onClick={() => startEdit(person)}>✎</button><button className="danger-icon" title="Eliminar" onClick={() => void remove(person)}>×</button></article>)}{people.length === 0 && <div className="empty-state">Aún no has agregado personas.</div>}</div></div><form className="panel form-card" onSubmit={submit}><span className="eyebrow">{editing ? 'EDITAR' : 'NUEVA PERSONA'}</span><h2>{editing ? 'Actualiza sus datos' : 'Agrega a alguien'}</h2><label>Nombre completo<input value={name} onChange={event => setName(event.target.value)} placeholder="Ej. Ana Martínez" required /></label><label>Correo electrónico<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="ana@ejemplo.com" required /></label><button className="primary" type="submit">{editing ? 'Guardar cambios' : 'Agregar persona'}</button>{editing && <button className="link-button" type="button" onClick={() => { setEditing(null); setName(''); setEmail('') }}>Cancelar edición</button>}</form></section>
}

function SchedulesPanel({ people, selected, selectedPerson, setSelectedPerson, activities, blocks, onChanged, notify }: { people: Person[]; selected?: Person; selectedPerson: number | null; setSelectedPerson: (id: number) => void; activities: Activity[]; blocks: Block[]; onChanged: () => Promise<void>; notify: (value: { text: string; error?: boolean }) => void }) {
  const [activityName, setActivityName] = useState('')
  const [day, setDay] = useState('MONDAY')
  const [start, setStart] = useState('08:00')
  const [end, setEnd] = useState('09:00')
  const [room, setRoom] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportRow[]>([])
  const [importErrors, setImportErrors] = useState<ImportError[]>([])
  const [replace, setReplace] = useState(false)
  const [importing, setImporting] = useState(false)
  const [editingBlock, setEditingBlock] = useState<VisualScheduleBlock | null>(null)
  const [deletingBlock, setDeletingBlock] = useState<VisualScheduleBlock | null>(null)
  const names = new Map(activities.map(activity => [activity.id_activity, activity.name]))

  const addBlock = async (event: FormEvent) => {
    event.preventDefault(); if (!selectedPerson) return
    try {
      const activity = await api<Activity>('/activities/', { method: 'POST', body: JSON.stringify({ person_id: selectedPerson, name: activityName, type: 'MANUAL' }) })
      await api('/time-blocks/', { method: 'POST', body: JSON.stringify({ activity_id: activity.id_activity, day_of_week: day, start_time: start, end_time: end, room: room || null }) })
      setActivityName(''); setRoom(''); await onChanged(); notify({ text: 'Bloque agregado al horario' })
    } catch (error) { notify({ text: (error as Error).message, error: true }) }
  }
  const previewFile = async () => {
    if (!file) return; setImporting(true)
    const data = new FormData(); data.append('file', file)
    try {
      const result = await api<{ success: boolean; schedule: ImportRow[]; errors: ImportError[]; manual_review?: boolean }>('/import/preview', { method: 'POST', body: data })
      setImportErrors(result.errors ?? [])
      setPreview(result.schedule.map(row => ({ ...row, start: String(row.start ?? '').slice(0, 5), end: String(row.end ?? '').slice(0, 5) })))
      if (!result.schedule.length && result.manual_review) setPreview([{ activity: '', day: 'MONDAY', start: '', end: '', room: '' }])
      if (!result.success) notify({ text: result.errors[0]?.message ?? 'Revisa las filas antes de guardar' })
    } catch (error) { notify({ text: (error as Error).message, error: true }) } finally { setImporting(false) }
  }
  const saveImport = async () => {
    if (!selectedPerson) return
    if (preview.some(row => !row.activity.trim() || !row.day || !row.start || !row.end)) { notify({ text: 'Completa las filas marcadas antes de guardar', error: true }); return }
    try { await api('/import/save', { method: 'POST', body: JSON.stringify({ person_id: selectedPerson, schedule: preview, replace_existing: replace }) }); setPreview([]); setImportErrors([]); setFile(null); await onChanged(); notify({ text: 'Horario importado correctamente' }) } catch (error) { notify({ text: (error as Error).message, error: true }) }
  }
  const deleteBlock = async (id: number) => { try { await api(`/time-blocks/${id}`, { method: 'DELETE' }); await onChanged() } catch (error) { notify({ text: (error as Error).message, error: true }) } }
  const deleteSelected = async (id: number) => { await deleteBlock(id); setDeletingBlock(null) }
  return <section className="content">
    <div className="schedule-toolbar">
      <label>Horario de<select value={selectedPerson ?? ''} onChange={event => setSelectedPerson(Number(event.target.value))}><option value="" disabled>Selecciona una persona</option>{people.map(person => <option value={person.id_person} key={person.id_person}>{person.name}</option>)}</select></label>
      <div>{selected && <><div className="avatar small">{selected.name[0]}</div><span><strong>{selected.name}</strong><small>{blocks.length} bloques ocupados · datos guardados en la base de datos</small></span></>}</div>
    </div>
    {!selected ? <div className="empty-state">Agrega una persona para comenzar su horario.</div> : <>
      {editingBlock && <ScheduleBlockEditor visualBlock={editingBlock} activities={activities} blocks={blocks} onCancel={() => setEditingBlock(null)} onSaved={async () => { setEditingBlock(null); await onChanged(); notify({ text: 'Horario actualizado' }) }} />}
      {deletingBlock && <DeleteSourceChooser visualBlock={deletingBlock} names={names} onCancel={() => setDeletingBlock(null)} onDelete={deleteSelected} />}
      <ScheduleGrid blocks={blocks} names={names} onEdit={setEditingBlock} onDelete={setDeletingBlock} />
      <div className="schedule-forms">
        <form className="panel compact-form" onSubmit={addBlock}><span className="eyebrow">AGREGAR MANUALMENTE</span><h3>Nuevo bloque ocupado</h3><label>Actividad<input value={activityName} onChange={event => setActivityName(event.target.value)} placeholder="Clase, trabajo, reunión…" required /></label><div className="field-row"><label>Día<select value={day} onChange={event => setDay(event.target.value)}>{days.map(value => <option value={value} key={value}>{dayNames[value]}</option>)}</select></label><label>Desde<input type="time" value={start} onChange={event => setStart(event.target.value)} required /></label><label>Hasta<input type="time" value={end} onChange={event => setEnd(event.target.value)} required /></label></div><label>Salón (opcional)<input value={room} onChange={event => setRoom(event.target.value)} placeholder="Ej. Aula 201" /></label><button className="primary">Agregar bloque</button></form>
        <div className="panel import-card"><span className="eyebrow">IMPORTAR DOCUMENTO</span><h3>Sube un horario</h3><p>Excel, CSV, PDF, PNG o JPG. Podrás revisar cada fila antes de guardarla.</p><label className="drop-zone"><span>⇧</span><strong>{file?.name ?? 'Selecciona un archivo'}</strong><small>Formatos admitidos: .xlsx, .csv, .pdf, .png, .jpg</small><input type="file" accept=".xlsx,.csv,.pdf,.png,.jpg,.jpeg" onChange={event => setFile(event.target.files?.[0] ?? null)} /></label><button className="secondary" disabled={!file || importing} onClick={() => void previewFile()}>{importing ? 'Analizando…' : 'Analizar archivo'}</button></div>
      </div>
      {preview.length > 0 && <ImportEditor rows={preview} errors={importErrors} setRows={setPreview} replace={replace} setReplace={setReplace} onSave={saveImport} />}
    </>}
  </section>
}

function toMinutes(value: string) {
  const [hour, minute] = value.slice(0, 5).split(':').map(Number)
  return hour * 60 + minute
}

function ScheduleGrid({ blocks, names, onEdit, onDelete }: { blocks: Block[]; names: Map<number, string>; onEdit: (block: VisualScheduleBlock) => void; onDelete: (block: VisualScheduleBlock) => void }) {
  const [intervalSetting, setIntervalSetting] = useState('auto')
  const [automaticRange, setAutomaticRange] = useState(true)
  const [manualStart, setManualStart] = useState(6)
  const [manualEnd, setManualEnd] = useState(22)
  const visualBlocks = useMemo(() => groupScheduleBlocks(blocks), [blocks])
  const boundaries = visualBlocks.flatMap(block => [toMinutes(block.start_time), toMinutes(block.end_time)])
  const durations = visualBlocks.map(block => toMinutes(block.end_time) - toMinutes(block.start_time))
  const automaticInterval = [60, 40, 30, 20, 15, 10].find(value => [...boundaries, ...durations].every(item => item % value === 0)) ?? 20
  const interval = intervalSetting === 'auto' ? automaticInterval : Number(intervalSetting)
  const startMinute = automaticRange && boundaries.length ? Math.max(0, Math.floor((Math.min(...boundaries) - interval) / interval) * interval) : manualStart * 60
  const endMinute = automaticRange && boundaries.length ? Math.min(1440, Math.ceil((Math.max(...boundaries) + interval) / interval) * interval) : manualEnd * 60
  const safeEnd = Math.max(endMinute, startMinute + interval)
  const slotCount = Math.ceil((safeEnd - startMinute) / interval)
  const rowHeight = 34
  const labels = Array.from({ length: slotCount + 1 }, (_, index) => startMinute + index * interval)
  const format = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

  return <div className="calendar-panel panel">
    <div className="calendar-controls"><div><span className="eyebrow">CUADRÍCULA SEMANAL</span><h3>Ocupación y espacios disponibles</h3></div><label>Intervalo<select value={intervalSetting} onChange={event => setIntervalSetting(event.target.value)}><option value="auto">Automático ({automaticInterval} min)</option>{[10, 15, 20, 30, 40, 60].map(value => <option value={value} key={value}>{value} minutos</option>)}</select></label><label className="check"><input type="checkbox" checked={automaticRange} onChange={event => setAutomaticRange(event.target.checked)} /> Rango automático</label>{!automaticRange && <><label>Desde<input type="number" min="0" max="23" value={manualStart} onChange={event => setManualStart(Number(event.target.value))} /></label><label>Hasta<input type="number" min="1" max="24" value={manualEnd} onChange={event => setManualEnd(Number(event.target.value))} /></label></>}</div>
    <div className="calendar-scroll">
      <div className="calendar-grid-head"><span>Hora</span>{days.map(day => <strong key={day}>{dayNames[day]}</strong>)}</div>
      <div className="calendar-grid-body" style={{ height: slotCount * rowHeight }}>
        <div className="time-axis">{labels.slice(0, -1).map((value, index) => <span key={value} style={{ top: index * rowHeight }}>{format(value)}</span>)}</div>
        {days.map(day => <div className="calendar-lane" key={day} style={{ backgroundSize: `100% ${rowHeight}px` }}>{visualBlocks.filter(block => block.day_of_week === day).map(block => {
          const eventStart = Math.max(startMinute, toMinutes(block.start_time))
          const eventEnd = Math.min(safeEnd, toMinutes(block.end_time))
          if (eventEnd <= eventStart) return null
          return <article className="calendar-event" key={block.id_block} style={{ top: ((eventStart - startMinute) / interval) * rowHeight + 2, height: Math.max(26, ((eventEnd - eventStart) / interval) * rowHeight - 4) }}><small>{block.start_time.slice(0, 5)}–{block.end_time.slice(0, 5)}{block.room ? ` · ${block.room}` : ''}</small><strong>{names.get(block.activity_id) ?? 'Actividad'}{block.sourceBlocks.length > 1 ? ` (${block.sourceBlocks.length} registros)` : ''}</strong><div><button onClick={() => void onEditGrouped(block)}>Editar</button><button onClick={() => void onDeleteGrouped(block)}>×</button></div></article>
        })}</div>)}
      </div>
    </div>
    <div className="calendar-legend"><span><i className="busy" /> Ocupado</span><span><i /> Disponible</span></div>
  </div>

  function onEditGrouped(block: VisualScheduleBlock) {
    onEdit(block)
  }

  function onDeleteGrouped(block: VisualScheduleBlock) {
    onDelete(block)
  }
}

function ScheduleBlockEditor({ visualBlock, activities, blocks, onCancel, onSaved }: { visualBlock: VisualScheduleBlock; activities: Activity[]; blocks: Block[]; onCancel: () => void; onSaved: () => Promise<void> }) {
  const sourceBlocks = visualBlock.sourceBlocks as Block[]
  const [sourceId, setSourceId] = useState(sourceBlocks[0]?.id_block ?? 0)
  const source = (sourceBlocks.find(block => block.id_block === sourceId) ?? sourceBlocks[0])!
  const [activityName, setActivityName] = useState(activities.find(item => item.id_activity === source?.activity_id)?.name ?? '')
  const [day, setDay] = useState(source?.day_of_week ?? 'MONDAY')
  const [start, setStart] = useState(source?.start_time.slice(0, 5) ?? '')
  const [end, setEnd] = useState(source?.end_time.slice(0, 5) ?? '')
  const [room, setRoom] = useState(source?.room ?? '')
  const [error, setError] = useState('')
  const [conflicts, setConflicts] = useState<Block[]>([])

  const selectSource = (id: number) => {
    const selected = sourceBlocks.find(block => block.id_block === id)
    if (!selected) return
    setSourceId(id); setActivityName(activities.find(item => item.id_activity === selected.activity_id)?.name ?? ''); setDay(selected.day_of_week); setStart(selected.start_time.slice(0, 5)); setEnd(selected.end_time.slice(0, 5)); setRoom(selected.room ?? ''); setError(''); setConflicts([])
  }
  const save = async (force = false) => {
    const validation = validateEditForm({ activityName, day, start, end })
    if (validation) { setError(validation); return }
    const candidate = { ...source, day_of_week: day, start_time: start, end_time: end }
    const found = findBlockConflicts(candidate, blocks)
    if (found.length && !force) { setConflicts(found); setError('Este cambio se solapa con otros bloques de la misma persona. Puedes revisarlo y guardarlo de todos modos.'); return }
    try {
      await api(`/time-blocks/${source.id_block}/edit`, { method: 'PUT', body: JSON.stringify({ activity_name: activityName.trim(), day_of_week: day, start_time: start, end_time: end, room: room.trim() || null }) })
      await onSaved()
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'No se pudo guardar el cambio.') }
  }
  return <form className="panel schedule-editor" onSubmit={event => { event.preventDefault(); void save() }}><div className="panel-title"><div><span className="eyebrow">EDITAR HORARIO</span><h3>Actualiza el registro original</h3></div><button type="button" className="link-button" onClick={onCancel}>Cancelar</button></div>{sourceBlocks.length > 1 && <label>Registro original<select value={sourceId} onChange={event => selectSource(Number(event.target.value))}>{sourceBlocks.map(item => <option key={item.id_block} value={item.id_block}>#{item.id_block} · {item.start_time.slice(0, 5)}–{item.end_time.slice(0, 5)}</option>)}</select></label>}<label>Actividad<input value={activityName} onChange={event => setActivityName(event.target.value)} /></label><div className="field-row"><label>Día<select value={day} onChange={event => setDay(event.target.value)}>{days.map(value => <option value={value} key={value}>{dayNames[value]}</option>)}</select></label><label>Inicio<input type="time" value={start} onChange={event => setStart(event.target.value)} /></label><label>Fin<input type="time" value={end} onChange={event => setEnd(event.target.value)} /></label></div><label>Salón (opcional)<input value={room} onChange={event => setRoom(event.target.value)} /></label>{error && <p className="form-error">{error}</p>}{conflicts.length > 0 && <div className="conflict-warning"><strong>Bloques que se solapan</strong>{conflicts.map(item => <span key={item.id_block}>#{item.id_block} · {item.day_of_week} · {item.start_time.slice(0, 5)}–{item.end_time.slice(0, 5)}</span>)}<button type="button" className="secondary" onClick={() => void save(true)}>Guardar de todos modos</button></div>}<div className="form-actions"><button className="primary" type="submit">Guardar cambios</button><button type="button" className="secondary" onClick={onCancel}>Cancelar</button></div></form>
}

function DeleteSourceChooser({ visualBlock, names, onCancel, onDelete }: { visualBlock: VisualScheduleBlock; names: Map<number, string>; onCancel: () => void; onDelete: (id: number) => Promise<void> }) {
  return <div className="panel source-chooser"><strong>Selecciona el registro original que deseas eliminar</strong>{visualBlock.sourceBlocks.map(source => <button key={source.id_block} type="button" onClick={() => void onDelete(source.id_block)}>#{source.id_block} · {names.get(source.activity_id) ?? 'Actividad'} · {source.start_time.slice(0, 5)}–{source.end_time.slice(0, 5)}</button>)}<button type="button" className="secondary" onClick={onCancel}>Cancelar</button></div>
}

function ImportEditor({ rows, errors, setRows, replace, setReplace, onSave }: { rows: ImportRow[]; errors: ImportError[]; setRows: (rows: ImportRow[]) => void; replace: boolean; setReplace: (value: boolean) => void; onSave: () => Promise<void> }) {
  const update = (index: number, key: keyof ImportRow, value: string) => setRows(rows.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value } : row))
  const errorFor = (index: number) => errors.filter(error => error.row === index).map(error => error.message ?? error.type).join('; ')
  return <div className="panel import-editor"><div className="panel-title"><div><span className="eyebrow">VISTA PREVIA EDITABLE</span><h3>{rows.length} filas para revisar</h3></div><label className="check"><input type="checkbox" checked={replace} onChange={event => setReplace(event.target.checked)} /> Reemplazar horario actual</label></div>{errors.some(error => error.row == null) && <p className="import-error">{errors.filter(error => error.row == null).map(error => error.message ?? error.type).join(' ')}</p>}<div className="table-wrap"><table><thead><tr><th>Actividad</th><th>Día</th><th>Inicio</th><th>Fin</th><th>Salón</th><th>Errores</th><th /></tr></thead><tbody>{rows.map((row, index) => <tr key={index}><td><input value={row.activity} onChange={event => update(index, 'activity', event.target.value)} /></td><td><select value={days.includes(row.day) ? row.day : ''} onChange={event => update(index, 'day', event.target.value)}><option value="">Selecciona</option>{days.map(value => <option value={value} key={value}>{dayNames[value]}</option>)}</select></td><td><input type="time" value={row.start.slice(0, 5)} onChange={event => update(index, 'start', event.target.value)} /></td><td><input type="time" value={row.end.slice(0, 5)} onChange={event => update(index, 'end', event.target.value)} /></td><td><input value={row.room ?? ''} onChange={event => update(index, 'room', event.target.value)} /></td><td className="import-error">{errorFor(index)}</td><td><button onClick={() => setRows(rows.filter((_, rowIndex) => rowIndex !== index))}>×</button></td></tr>)}</tbody></table></div><button className="primary" onClick={() => void onSave()}>Guardar horario importado</button></div>
}

function LegacyPlanner({ people, notify, onAccepted }: { people: Person[]; notify: (value: { text: string; error?: boolean }) => void; onAccepted: () => Promise<void> }) {
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const [sessions, setSessions] = useState(2)
  const [duration, setDuration] = useState(80)
  const [minimum, setMinimum] = useState(40)
  const [searchInterval, setSearchInterval] = useState(5)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [rangeMode, setRangeMode] = useState<'same' | 'daily'>('same')
  const [commonStart, setCommonStart] = useState('08:00')
  const [commonEnd, setCommonEnd] = useState('20:00')
  const [dayRanges, setDayRanges] = useState<Record<string, DayRange>>(() => Object.fromEntries(days.map(day => [day, { enabled: true, start: '08:00', end: '20:00' }])))
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [working, setWorking] = useState(false)
  const peopleById = useMemo(() => new Map(people.map(person => [person.id_person, person])), [people])
  const toggle = (id: number) => setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])
  const updateDayRange = (day: string, changes: Partial<DayRange>) => setDayRanges(current => ({ ...current, [day]: { ...current[day], ...changes } }))
  const generate = async (event: FormEvent) => {
    event.preventDefault()
    if (selected.length === 0) { notify({ text: 'Selecciona al menos una persona', error: true }); return }
    const activeRanges = rangeMode === 'same' ? [{ start: commonStart, end: commonEnd }] : Object.values(dayRanges).filter(range => range.enabled)
    if (!activeRanges.length || activeRanges.some(range => range.end <= range.start)) { notify({ text: 'Revisa los rangos de horario permitidos', error: true }); return }
    setWorking(true); setProposals([])
    try {
      const group = await api<{ id_group: number }>('/groups/', { method: 'POST', body: JSON.stringify({ name, sessions_per_week: sessions, duration_minutes: duration, minimum_attendance_minutes: minimum, start_date: startDate || null, end_date: endDate || null }) })
      await Promise.all(selected.map(personId => api('/group-participants/', { method: 'POST', body: JSON.stringify({ group_id: group.id_group, person_id: personId, required: true }) })))
      const restrictions = rangeMode === 'same'
        ? [{ group_id: group.id_group, name: 'Rango diario', type: 'ALLOWED_HOURS', start_time: commonStart, end_time: commonEnd }]
        : days.map(day => dayRanges[day].enabled
          ? { group_id: group.id_group, name: `Rango ${day}`, type: 'ALLOWED_HOURS', day_of_week: day, start_time: dayRanges[day].start, end_time: dayRanges[day].end }
          : { group_id: group.id_group, name: `Día no permitido ${day}`, type: 'FORBIDDEN_DAY', day_of_week: day })
      await Promise.all(restrictions.map(restriction => api('/restrictions/', { method: 'POST', body: JSON.stringify(restriction) })))
      const result = await api<Proposal[]>(`/proposals/generate/${group.id_group}?slot_minutes=${searchInterval}`, { method: 'POST' })
      setProposals(result); notify({ text: `${result.length} opciones encontradas` })
    } catch (error) { notify({ text: (error as Error).message, error: true }) } finally { setWorking(false) }
  }
  const accept = async (proposal: Proposal) => {
    try { await api(`/proposals/${proposal.proposal_id}/accept`, { method: 'PUT' }); notify({ text: 'Actividad añadida a los horarios seleccionados' }); await onAccepted() } catch (error) { notify({ text: (error as Error).message, error: true }) }
  }
  return <section className="content planner-layout">
    <form className="panel planner-form" onSubmit={generate}>
      <span className="eyebrow">REQUISITOS</span><h2>¿Qué quieres coordinar?</h2>
      <label>Nombre de la actividad<input value={name} onChange={event => setName(event.target.value)} placeholder="Ej. Ensayo general" required /></label>
      <fieldset><legend>Personas participantes <span>{selected.length} seleccionadas</span></legend><div className="participant-picker">{people.map(person => <label className={selected.includes(person.id_person) ? 'selected' : ''} key={person.id_person}><input type="checkbox" checked={selected.includes(person.id_person)} onChange={() => toggle(person.id_person)} /><span className="avatar small">{person.name[0]}</span><span><strong>{person.name}</strong><small>{person.email}</small></span><i>✓</i></label>)}</div></fieldset>
      <div className="field-row"><label>Sesiones por semana<input type="number" min="1" max="7" value={sessions} onChange={event => setSessions(Number(event.target.value))} /><small>1 = sesión única</small></label><label>Duración por sesión<input type="number" min="5" step="5" value={duration} onChange={event => setDuration(Number(event.target.value))} /><small>minutos</small></label><label>Mínimo por persona<input type="number" min="1" max={duration} value={minimum} onChange={event => setMinimum(Number(event.target.value))} /><small>por sesión</small></label></div>
      <label>Precisión de búsqueda<select value={searchInterval} onChange={event => setSearchInterval(Number(event.target.value))}><option value="5">Cada 5 minutos (exhaustiva con más candidatos)</option><option value="10">Cada 10 minutos</option><option value="15">Cada 15 minutos</option></select></label>
      <div className="field-row"><label>Desde (opcional)<input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} /></label><label>Hasta (opcional)<input type="date" value={endDate} min={startDate} onChange={event => setEndDate(event.target.value)} /></label></div>
      <fieldset className="range-requirements"><legend>Horario permitido para la actividad</legend><p>Las propuestas se generarán únicamente dentro de estos rangos.</p><div className="range-mode"><button type="button" className={rangeMode === 'same' ? 'active' : ''} onClick={() => setRangeMode('same')}>Mismo horario diario</button><button type="button" className={rangeMode === 'daily' ? 'active' : ''} onClick={() => setRangeMode('daily')}>Diferente por día</button></div>
        {rangeMode === 'same' ? <div className="common-range"><label>Desde<input type="time" value={commonStart} onChange={event => setCommonStart(event.target.value)} /></label><span>hasta</span><label>Hasta<input type="time" value={commonEnd} onChange={event => setCommonEnd(event.target.value)} /></label></div> : <div className="day-range-list">{days.map(day => <div className={dayRanges[day].enabled ? 'day-range' : 'day-range disabled'} key={day}><label className="day-toggle"><input type="checkbox" checked={dayRanges[day].enabled} onChange={event => updateDayRange(day, { enabled: event.target.checked })} /><strong>{dayNames[day]}</strong></label>{dayRanges[day].enabled ? <><input aria-label={`Inicio ${dayNames[day]}`} type="time" value={dayRanges[day].start} onChange={event => updateDayRange(day, { start: event.target.value })} /><span>—</span><input aria-label={`Fin ${dayNames[day]}`} type="time" value={dayRanges[day].end} onChange={event => updateDayRange(day, { end: event.target.value })} /></> : <small>No disponible</small>}</div>)}</div>}
      </fieldset>
      <button className="primary generate" disabled={working}>{working ? <><span className="spinner" /> Comparando agendas…</> : <>✦ Encontrar mejores opciones</>}</button>
    </form>
    <div className="results"><div className="results-intro"><span className="eyebrow">PROPUESTAS</span><h2>{proposals.length ? 'Mejores coincidencias' : 'Aquí aparecerán las opciones'}</h2><p>{proposals.length ? 'Ordenadas por asistencia y minutos disponibles.' : 'Completa los requisitos y analizaremos los horarios seleccionados.'}</p></div>{proposals.map((proposal, index) => <article className="proposal" key={proposal.proposal_id}><div className="proposal-rank">#{index + 1}</div><div className="proposal-head"><div><strong>{proposal.name}</strong><span>{Math.round(proposal.attendance * 100)}% puede cumplir el mínimo</span></div><b>{proposal.score.toFixed(1)} pts</b></div><div className="session-list">{proposal.sessions.map(session => <div key={`${session.day}${session.start}`}><span>{dayNames[session.day]}</span><strong>{session.start} — {session.end}</strong><small>{duration} min</small></div>)}</div><div className="attendance-list">{proposal.people.map(item => <span className={item.can_attend ? 'can' : 'cannot'} key={item.person_id} title={`${item.minutes} minutos disponibles`}><i>{item.can_attend ? '✓' : '!'}</i>{peopleById.get(item.person_id)?.name ?? `Persona ${item.person_id}`} · {item.minutes} min</span>)}</div><button className="primary" onClick={() => void accept(proposal)}>Aceptar y añadir a horarios</button></article>)}{proposals.length === 0 && <div className="result-placeholder"><span>✦</span><div className="orbit one" /><div className="orbit two" /></div>}</div>
  </section>
}

export default App
export { LegacyPlanner }
