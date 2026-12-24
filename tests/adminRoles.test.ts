import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAssignAdminRole,
  hasAdminRole,
  normalizeAdminRole,
} from '../server/adminRoles';

test('admin role hierarchy separates staff, manager and super_admin', () => {
  assert.equal(hasAdminRole('staff', 'staff'), true);
  assert.equal(hasAdminRole('staff', 'manager'), false);
  assert.equal(hasAdminRole('staff', 'super_admin'), false);
  assert.equal(hasAdminRole('manager', 'staff'), true);
  assert.equal(hasAdminRole('manager', 'manager'), true);
  assert.equal(hasAdminRole('manager', 'super_admin'), false);
  assert.equal(hasAdminRole('super_admin', 'manager'), true);
  assert.equal(hasAdminRole(null, 'staff'), false);
});

test('unknown admin roles are rejected instead of defaulting to manager', () => {
  assert.equal(normalizeAdminRole('staff'), 'staff');
  assert.equal(normalizeAdminRole('manager'), 'manager');
  assert.equal(normalizeAdminRole('super_admin'), 'super_admin');
  assert.equal(normalizeAdminRole('owner'), null);
  assert.equal(normalizeAdminRole(undefined), null);
});

test('staff and managers cannot assign admin roles', () => {
  for (const actorRole of ['staff', 'manager'] as const) {
    const result = canAssignAdminRole({
      actorRole,
      actorIsRoot: false,
      actorUid: 'actor',
      targetUid: 'target',
      targetRole: 'staff',
      targetActive: true,
    });
    assert.equal(result.allowed, false);
  }
});

test('super_admin can delegate manager/staff but cannot mint a peer or edit self', () => {
  assert.equal(
    canAssignAdminRole({
      actorRole: 'super_admin',
      actorIsRoot: false,
      actorUid: 'actor',
      targetUid: 'target',
      targetRole: 'manager',
      targetActive: true,
    }).allowed,
    true
  );

  assert.equal(
    canAssignAdminRole({
      actorRole: 'super_admin',
      actorIsRoot: false,
      actorUid: 'actor',
      targetUid: 'target',
      targetRole: 'super_admin',
      targetActive: true,
    }).allowed,
    false
  );

  assert.equal(
    canAssignAdminRole({
      actorRole: 'super_admin',
      actorIsRoot: false,
      actorUid: 'actor',
      targetUid: 'actor',
      targetRole: 'manager',
      targetActive: true,
    }).allowed,
    false
  );
});

test('root owner can create a super_admin', () => {
  assert.equal(
    canAssignAdminRole({
      actorRole: 'super_admin',
      actorIsRoot: true,
      actorUid: 'root',
      targetUid: 'target',
      targetRole: 'super_admin',
      targetActive: true,
    }).allowed,
    true
  );
});
