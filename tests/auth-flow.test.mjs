import test from 'node:test';
import assert from 'node:assert/strict';
import { authErrorMessage, findFinanceSpace, isEmailConfirmationRequired, isInviteToken, membershipErrorMessage,
  spaceActionErrorMessage } from '../src/auth-flow.ts';

test('existing member loads only the membership returned by RLS', async () => {
  const calls = [];
  const client = { from(table) {
    calls.push(['from', table]);
    return { select(columns) { calls.push(['select', columns]); return this; },
      eq(column, value) { calls.push(['eq', column, value]); return this; },
      async maybeSingle() { return { data: { space_id: 'own-space', role: 'owner' }, error: null }; } };
  } };
  assert.deepEqual(await findFinanceSpace(client, 'member-id'), { id: 'own-space', role: 'owner' });
  assert.deepEqual(calls, [['from', 'finance_space_members'], ['select', 'space_id,role'],
    ['eq', 'user_id', 'member-id']]);
});

test('new or removed user without a membership can still reach space setup', async () => {
  const client = { from() { return { select() { return this; }, eq() { return this; },
    async maybeSingle() { return { data: null, error: null }; } }; } };
  assert.equal(await findFinanceSpace(client, 'new-user'), null);
  assert.equal(await findFinanceSpace(client, 'removed-user'), null);
});

test('membership request failures do not turn into a false no-space result', async () => {
  const failure = new Error('Failed to fetch');
  const client = { from() { return { select() { return this; }, eq() { return this; },
    async maybeSingle() { return { data: null, error: failure }; } }; } };
  await assert.rejects(findFinanceSpace(client, 'member-id'), failure);
  assert.match(membershipErrorMessage(failure), /conectarnos con Supabase/);
});

test('Auth errors have clear Spanish messages without exposing technical details', () => {
  assert.equal(authErrorMessage({ code: 'invalid_credentials' }), 'Correo o contraseña incorrectos.');
  assert.match(authErrorMessage({ code: 'email_not_confirmed' }), /confirmar tu correo/);
  assert.equal(isEmailConfirmationRequired({ code: 'email_not_confirmed' }), true);
  assert.match(authErrorMessage({ code: 'user_already_exists' }), /ya tiene una cuenta/);
  assert.match(authErrorMessage({ message: 'TypeError: Failed to fetch' }), /conectarnos con Supabase/);
  assert.match(authErrorMessage({ status: 429 }), /demasiados intentos/i);
  assert.doesNotMatch(authErrorMessage({ message: 'database internal secret detail' }), /secret|database/i);
  assert.match(spaceActionErrorMessage({ message: 'La invitación no existe o venció' }), /invitación no es válida/);
});

test('invalid invitation tokens are rejected before calling Supabase', () => {
  assert.equal(isInviteToken(''), false);
  assert.equal(isInviteToken('not-a-uuid'), false);
  assert.equal(isInviteToken('01234567-89ab-cdef-0123-456789abcdef'), true);
});
