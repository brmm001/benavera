// tests/password-management.test.ts
// Testes de política de senha, geração/hash de token de recuperação, revogação de sessão e roteamento

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_RESET_TTL_MINUTES,
  isSessionInvalidatedByPasswordChange,
  isValidResetTokenFormat,
  maskEmailForDisplay,
  normalizeOriginPortal,
  resolveLoginPathForRole,
  validatePasswordStrength,
} from '../src/lib/password-policy';
import {
  generatePasswordResetToken,
  hashResetToken,
  resolveEmailRecipientTypeForRole,
} from '../src/lib/password-reset-server';

describe('Sistema de Troca e Recuperação de Senhas Benavera', () => {
  it('valida força de senha exigindo 8+ caracteres, maiúscula, minúscula e número', () => {
    assert.equal(PASSWORD_MIN_LENGTH, 8);
    assert.equal(PASSWORD_RESET_TTL_MINUTES, 60);

    const weak = validatePasswordStrength('abc');
    assert.equal(weak.ok, false);
    assert.ok(weak.errors.length >= 3);

    const noUpper = validatePasswordStrength('benavera2026');
    assert.equal(noUpper.ok, false);
    assert.equal(noUpper.checks.hasUpper, false);

    const noNumber = validatePasswordStrength('BenaveraForte');
    assert.equal(noNumber.ok, false);
    assert.equal(noNumber.checks.hasNumber, false);

    const valid = validatePasswordStrength('Benavera2026');
    assert.equal(valid.ok, true);
    assert.equal(valid.errors.length, 0);
    assert.ok(valid.score >= 3);

    const strong = validatePasswordStrength('B3n@vera#2026!');
    assert.equal(strong.ok, true);
    assert.equal(strong.score, 4);
    assert.equal(strong.checks.hasSymbol, true);
  });

  it('gera tokens hex de 64 chars (256 bits) e armazena apenas hash SHA-256 determinístico', () => {
    const t1 = generatePasswordResetToken();
    const t2 = generatePasswordResetToken();

    assert.equal(t1.rawToken.length, 64);
    assert.equal(t1.tokenHash.length, 64);
    assert.notEqual(t1.rawToken, t1.tokenHash);
    assert.notEqual(t1.rawToken, t2.rawToken);
    assert.equal(hashResetToken(t1.rawToken), t1.tokenHash);
    assert.equal(hashResetToken(t1.rawToken.toUpperCase()), t1.tokenHash);

    assert.equal(isValidResetTokenFormat(t1.rawToken), true);
    assert.equal(isValidResetTokenFormat('curto'), false);
    assert.equal(isValidResetTokenFormat('g'.repeat(64)), false);
  });

  it('revoga sessões JWT emitidas antes da troca de senha e preserva a sessão recém-emitida', () => {
    const changedAt = new Date('2026-12-11T12:00:10.000Z');
    const changedEpoch = Math.floor(changedAt.getTime() / 1000);

    // Sessão emitida 60s ANTES da troca -> deve ser revogada
    assert.equal(isSessionInvalidatedByPasswordChange(changedEpoch - 60, changedAt), true);

    // Sessão emitida 5s ANTES da troca -> deve ser revogada
    assert.equal(isSessionInvalidatedByPasswordChange(changedEpoch - 5, changedAt), true);

    // Sessão emitida no mesmo segundo (reemissão na troca) -> preservada pela margem de 2s
    assert.equal(isSessionInvalidatedByPasswordChange(changedEpoch, changedAt), false);
    assert.equal(isSessionInvalidatedByPasswordChange(changedEpoch - 1, changedAt), false);

    // Sessão emitida depois da troca -> preservada
    assert.equal(isSessionInvalidatedByPasswordChange(changedEpoch + 30, changedAt), false);

    // Sem password_changed_at -> preservada
    assert.equal(isSessionInvalidatedByPasswordChange(changedEpoch - 3600, null), false);
  });

  it('mascara e-mail com privacidade e resolve rota de login e tipo de destinatário por perfil', () => {
    assert.equal(maskEmailForDisplay('rhuangumbi@gmail.com'), 'rh***@gmail.com');
    assert.equal(maskEmailForDisplay('a@b.com'), 'a***@b.com');

    assert.equal(normalizeOriginPortal('representante'), 'representante');
    assert.equal(normalizeOriginPortal('atendente'), 'atendente');
    assert.equal(normalizeOriginPortal('admin'), 'admin');
    assert.equal(normalizeOriginPortal('qualquer'), 'clinic');

    assert.equal(resolveLoginPathForRole('REPRESENTANTE'), '/representante/login');
    assert.equal(resolveLoginPathForRole('BENAVERA_COMERCIAL'), '/atendente/login');
    assert.equal(resolveLoginPathForRole('CLINIC_ADMIN'), '/login');
    assert.equal(resolveLoginPathForRole('BENAVERA_ADMIN', 'admin'), '/admin/login');
    assert.equal(resolveLoginPathForRole('BENAVERA_ADMIN', 'clinic'), '/login');

    assert.equal(resolveEmailRecipientTypeForRole('REPRESENTANTE'), 'REPRESENTANTE');
    assert.equal(resolveEmailRecipientTypeForRole('BENAVERA_COMERCIAL'), 'ATENDENTE');
    assert.equal(resolveEmailRecipientTypeForRole('BENAVERA_ADMIN'), 'ADMIN');
    assert.equal(resolveEmailRecipientTypeForRole('CLINIC_ADMIN'), 'CLINIC');
  });
});
