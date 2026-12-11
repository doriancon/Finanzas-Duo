import type { SupabaseClient } from '@supabase/supabase-js';

export type SharedSpace = { id: string; role: 'owner' | 'member' };

export async function findFinanceSpace(client: SupabaseClient, userId: string): Promise<SharedSpace | null> {
  const { data, error } = await client.from('finance_space_members')
    .select('space_id,role').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data ? { id: data.space_id, role: data.role } : null;
}

export function authErrorMessage(cause: unknown): string {
  const error = cause as { code?: string; message?: string; status?: number } | null;
  const code = error?.code?.toLowerCase() || '';
  const message = error?.message?.toLowerCase() || '';
  if (code === 'invalid_credentials' || /invalid login credentials/.test(message))
    return 'Correo o contraseña incorrectos.';
  if (isEmailConfirmationRequired(cause))
    return 'Debés confirmar tu correo electrónico antes de ingresar.';
  if (code === 'user_already_exists' || /user already registered|already been registered/.test(message))
    return 'Ese correo ya tiene una cuenta. Iniciá sesión o recuperá tu contraseña.';
  if (code === 'weak_password' || /password should be at least|password is too weak/.test(message))
    return 'La contraseña no cumple los requisitos de seguridad. Probá con una más larga.';
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || error?.status === 429)
    return 'Hubo demasiados intentos. Esperá unos minutos y volvé a probar.';
  if (code === 'signup_disabled') return 'El registro de cuentas está deshabilitado en Supabase.';
  if (/failed to fetch|fetch failed|network|load failed|timeout/.test(message))
    return 'No pudimos conectarnos con Supabase. Revisá tu conexión e intentá nuevamente.';
  return 'No pudimos completar la operación. Intentá nuevamente.';
}

export function isEmailConfirmationRequired(cause: unknown): boolean {
  const error = cause as { code?: string; message?: string } | null;
  return error?.code === 'email_not_confirmed' || /email not confirmed/i.test(error?.message || '');
}

export function membershipErrorMessage(cause: unknown): string {
  const networkMessage = authErrorMessage(cause);
  return networkMessage.startsWith('No pudimos conectarnos')
    ? networkMessage
    : 'No pudimos comprobar tu espacio financiero. Tus datos siguen guardados; intentá nuevamente.';
}

export function spaceActionErrorMessage(cause: unknown): string {
  const message = (cause as { message?: string } | null)?.message?.toLowerCase() || '';
  if (/invitaci[oó]n no existe|invitaci[oó]n.*venci[oó]|invalid input syntax for type uuid/.test(message))
    return 'La invitación no es válida o ya venció. Pedí un código nuevo.';
  if (/ya pertenece a un espacio/.test(message))
    return 'Ya pertenecés a un espacio financiero. Actualizá la página para abrirlo.';
  if (/inici[aá] sesi[oó]n|no pertenec/.test(message))
    return 'Tu sesión venció. Iniciá sesión nuevamente.';
  return membershipErrorMessage(cause);
}

export function isInviteToken(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());
}
