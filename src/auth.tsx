import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, supabaseConfigured, TEST_PROJECT_REF } from './supabase';
import { authErrorMessage, findFinanceSpace, isEmailConfirmationRequired, isInviteToken, membershipErrorMessage, spaceActionErrorMessage } from './auth-flow';
import type { SharedSpace } from './auth-flow';

export type { SharedSpace } from './auth-flow';

export function LoadingScreen() {
  return <div className="loading-screen" role="status" aria-label="Cargando Duo Finance">
    <img className="loading-logo" src="/dyd-192.png" width="144" height="144" alt="Duo Finance" />
    <span className="loading-dots" aria-hidden="true"><i /><i /><i /></span>
  </div>;
}

export function AuthRoot({ children }: { children: (space: SharedSpace | null, email: string | null, userId: string | null) => React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [space, setSpace] = useState<SharedSpace | null>(null);
  const [ready, setReady] = useState(!supabaseConfigured);
  const [error, setError] = useState('');
  const [recoveringPassword, setRecoveringPassword] = useState(false);
  const authUserId = useRef<string | null>(null);
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true;
    let checkingMembership = false;
    const checkMembership = async () => {
      const userId = authUserId.current;
      if (!active || !userId || checkingMembership) return;
      checkingMembership = true;
      try {
        const found = await findFinanceSpace(client, userId);
        if (active && authUserId.current === userId) {
          setSpace(previous => previous?.id === found?.id && previous?.role === found?.role ? previous : found);
          setReady(true);
        }
      } catch {
        // Un fallo de red no elimina la sesión. RLS sigue controlando el acceso.
      } finally { checkingMembership = false; }
    };
    const { data: listener } = client.auth.onAuthStateChange((event, current) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY' && current) {
        authUserId.current = current.user.id;
        setSession(current);
        setRecoveringPassword(true);
        setError('');
        setReady(true);
        return;
      }
      if (event === 'SIGNED_OUT') setRecoveringPassword(false);
      if (current?.user.id && current.user.id === authUserId.current) { setSession(current); return; }
      authUserId.current = current?.user.id || null;
      setSession(current);
      setSpace(null);
      setReady(false);
      setError('');
      if (!current) { setReady(true); return; }
      // Descarga la interfaz mientras se comprueba la pertenencia al espacio.
      void import('./main').catch(() => {});
      // Supabase recomienda diferir las consultas desde onAuthStateChange.
      setTimeout(() => {
        if (!active || authUserId.current !== current.user.id) return;
        void findFinanceSpace(client, current.user.id)
          .then(found => { if (active && authUserId.current === current.user.id) { setSpace(found); setReady(true); } })
          .catch(cause => { if (active && authUserId.current === current.user.id) { setError(membershipErrorMessage(cause)); setReady(true); } });
      }, 0);
    });
    const timer = window.setInterval(() => { void checkMembership(); }, 30000);
    window.addEventListener('focus', checkMembership);
    return () => {
      active = false; authUserId.current = null; listener.subscription.unsubscribe();
      window.clearInterval(timer); window.removeEventListener('focus', checkMembership);
    };
  }, []);

  if (!supabaseConfigured) return children(null, null, null);
  if (!ready) return <LoadingScreen />;
  if (error) return <div className="auth-page"><div className="auth-card"><h1>No se pudo abrir el espacio</h1><p role="alert">{error}</p><button onClick={() => location.reload()}>Reintentar</button></div></div>;
  if (!session) return <AuthForm />;
  if (recoveringPassword) return <NewPasswordForm onSaved={async () => {
    if (!supabase) return;
    setRecoveringPassword(false);
    setReady(false);
    try { setSpace(await findFinanceSpace(supabase, session.user.id)); }
    catch (cause) { setError(membershipErrorMessage(cause)); }
    finally { setReady(true); }
  }} />;
  if (!space) return <SpaceSetup onReady={setSpace} />;
  return children(space, session.user.email || null, session.user.id);
}

function AuthForm() {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirmationPending, setConfirmationPending] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!supabase) return;
    if (mode === 'signup' && password !== confirmation) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    if (mode === 'signup' && !name.trim()) {
      setError('Escribí tu nombre para crear la cuenta.');
      return;
    }
    setBusy(true); setMessage(''); setError(''); setConfirmationPending(false);
    try {
      if (mode === 'forgot') {
        const { error: failure } = await supabase.auth.resetPasswordForEmail(email.trim(),
          { redirectTo: window.location.origin });
        if (failure) throw failure;
        setMessage('Si existe una cuenta con ese correo, recibirás un enlace para cambiar la contraseña.');
      } else if (mode === 'signup') {
        const { data, error: failure } = await supabase.auth.signUp({
          email: email.trim(), password,
          options: { emailRedirectTo: window.location.origin, data: { display_name: name.trim() } },
        });
        if (failure) throw failure;
        if (!data.session) {
          setConfirmationPending(true);
          setMessage('Revisá tu correo y confirmá la cuenta antes de ingresar. Mirá también la carpeta de spam.');
        }
      } else {
        const { error: failure } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (failure) throw failure;
      }
    } catch (cause) {
      setError(authErrorMessage(cause));
      if (isEmailConfirmationRequired(cause)) setConfirmationPending(true);
    }
    finally { setBusy(false); }
  };
  const resendConfirmation = async () => {
    if (!supabase || !email.trim()) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const { error: failure } = await supabase.auth.resend({ type: 'signup', email: email.trim(),
        options: { emailRedirectTo: window.location.origin } });
      if (failure) throw failure;
      setMessage('Si el correo sigue pendiente de confirmación, recibirás un nuevo enlace.');
    } catch (cause) { setError(authErrorMessage(cause)); }
    finally { setBusy(false); }
  };
  const changeMode = (next: typeof mode) => {
    setMode(next); setError(''); setMessage(''); setConfirmationPending(false);
    setPassword(''); setConfirmation('');
  };
  return <div className="auth-page"><div className="auth-card"><strong className="auth-brand">duo<span>.</span> finance</strong>
    <h1>{mode === 'login' ? 'Iniciar sesión' : mode === 'signup' ? 'Crear cuenta' : 'Recuperar contraseña'}</h1>
    <p>{mode === 'forgot' ? 'Te enviaremos un enlace para elegir una contraseña nueva.'
      : 'Entrá a tu espacio financiero o creá uno propio.'}</p>
    <form onSubmit={submit}>
      {mode === 'signup' && <label>Nombre<input autoComplete="name" maxLength={80} required value={name} onChange={e => setName(e.target.value)} /></label>}
      <label>Correo electrónico<input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      {mode !== 'forgot' && <label>Contraseña<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={6} required value={password} onChange={e => setPassword(e.target.value)} /></label>}
      {mode === 'signup' && <label>Confirmar contraseña<input type="password" autoComplete="new-password" minLength={6} required value={confirmation} onChange={e => setConfirmation(e.target.value)} /></label>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {message && <p role="status" className="form-hint">{message}</p>}
      <button className="primary-button" disabled={busy}>{busy ? 'Un momento…' : mode === 'login' ? 'Ingresar' : mode === 'signup' ? 'Crear cuenta' : 'Enviar enlace'}</button></form>
    {confirmationPending && <button className="auth-switch" disabled={busy} onClick={() => void resendConfirmation()}>Reenviar correo de verificación</button>}
    {mode === 'login' && <button className="auth-switch" onClick={() => changeMode('forgot')}>Olvidé mi contraseña</button>}
    <button className="auth-switch" onClick={() => changeMode(mode === 'signup' ? 'login' : 'signup')}>
      {mode === 'signup' ? 'Ya tengo cuenta · Iniciar sesión' : '¿No tenés cuenta? Crear una'}</button>
    {mode === 'forgot' && <button className="auth-switch" onClick={() => changeMode('login')}>Volver a iniciar sesión</button>}
    <LocalBackupButton />
    <small>Proyecto de pruebas: {TEST_PROJECT_REF}</small></div></div>;
}

function NewPasswordForm({ onSaved }: { onSaved: () => Promise<void> }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!supabase) return;
    if (password !== confirmation) return setError('Las contraseñas no coinciden.');
    setBusy(true); setError('');
    try {
      const { error: failure } = await supabase.auth.updateUser({ password });
      if (failure) throw failure;
      await onSaved();
    } catch (cause) { setError(authErrorMessage(cause)); }
    finally { setBusy(false); }
  };
  return <div className="auth-page"><div className="auth-card"><strong className="auth-brand">duo<span>.</span> finance</strong>
    <h1>Elegí una contraseña nueva</h1><p>Completá el cambio para volver a tu espacio.</p>
    <form onSubmit={submit}>
      <label>Nueva contraseña<input type="password" autoComplete="new-password" minLength={6} required value={password} onChange={event => setPassword(event.target.value)} /></label>
      <label>Confirmar contraseña<input type="password" autoComplete="new-password" minLength={6} required value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="primary-button" disabled={busy}>{busy ? 'Guardando…' : 'Guardar contraseña'}</button>
    </form>
  </div></div>;
}

function SpaceSetup({ onReady }: { onReady: (space: SharedSpace) => void }) {
  const [token, setToken] = useState(new URLSearchParams(location.search).get('invite') || '');
  const [spaceName, setSpaceName] = useState('Mis finanzas');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true;
    void client.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const suggestedName = data.user.user_metadata?.display_name;
      if (active && typeof suggestedName === 'string')
        setDisplayName(previous => previous || suggestedName);
      const result = await client.from('finance_user_profiles').select('display_name').eq('user_id', data.user.id).maybeSingle();
      const profileName = result.data?.display_name;
      if (active && profileName) setDisplayName(previous => previous || profileName);
    }).catch(() => { /* La pantalla sigue disponible si el perfil no carga. */ });
    return () => { active = false; };
  }, []);
  const saveName = async () => {
    const client = supabase;
    if (!client || !displayName.trim()) throw new Error('Escribí tu nombre para continuar.');
    const { data, error: userError } = await client.auth.getUser();
    if (userError) throw userError;
    if (!data.user) throw new Error('Iniciá sesión nuevamente.');
    const result = await client.from('finance_user_profiles').upsert(
      { user_id: data.user.id, display_name: displayName.trim() }, { onConflict: 'user_id' });
    if (result.error) throw result.error;
  };
  const join = async () => {
    if (!supabase) return;
    if (!isInviteToken(token)) { setError('El código de invitación no es válido.'); return; }
    setBusy(true); setError('');
    try {
      await saveName();
      const { acceptFinanceInvite } = await import('./finance-remote');
      const id = await acceptFinanceInvite(supabase, token.trim());
      history.replaceState(null, '', location.pathname);
      onReady({ id, role: 'member' });
    } catch (cause) { setError(spaceActionErrorMessage(cause)); }
    finally { setBusy(false); }
  };
  const create = async () => {
    if (!supabase) return;
    setBusy(true); setError('');
    try {
      await saveName();
      const { data, error: failure } = await supabase.rpc('create_finance_space', { p_name: spaceName.trim() });
      if (failure) throw failure;
      onReady({ id: data as string, role: 'owner' });
    } catch (cause) { setError(spaceActionErrorMessage(cause)); }
    finally { setBusy(false); }
  };
  return <div className="auth-page"><div className="auth-card"><strong className="auth-brand">duo<span>.</span> finance</strong>
    <h1>Bienvenido a Duo Finance</h1><p>Elegí cómo querés comenzar: creá tu propio espacio o unite con una invitación.</p>
    <label>Tu nombre visible<input value={displayName} maxLength={80} onChange={event => setDisplayName(event.target.value)} /></label>
    <label>Nombre de tu espacio<input value={spaceName} maxLength={80} onChange={event => setSpaceName(event.target.value)} /></label>
    <button className="primary-button" onClick={() => void create()} disabled={busy || !displayName.trim() || !spaceName.trim()}>Crear mi espacio financiero</button>
    <label>Código de invitación<input value={token} onChange={e => setToken(e.target.value)} placeholder="Pegá el código recibido" /></label>
    <button className="small-add" onClick={() => void join()} disabled={busy || !token.trim() || !displayName.trim()}>Unirme mediante invitación</button>
    {error && <p className="form-error" role="alert">{error}</p>}
    <LocalBackupButton />
    <button className="auth-switch" onClick={() => void supabase?.auth.signOut({ scope: 'local' })}>Cerrar sesión</button></div></div>;
}

function LocalBackupButton() {
  const [message, setMessage] = useState('');
  return <><button className="auth-switch" onClick={() => { void (async () => {
    try { const { downloadFinanceBackup } = await import('./backup'); downloadFinanceBackup(); setMessage('Respaldo JSON descargado. Guardalo en un lugar seguro.'); }
    catch (cause) { setMessage(cause instanceof Error ? cause.message : 'No se pudo descargar el respaldo.'); }
  })(); }}>Descargar respaldo local antes de continuar</button>{message && <p role="status" className="form-hint">{message}</p>}</>;
}
