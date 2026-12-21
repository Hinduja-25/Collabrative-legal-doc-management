import { describe, it, expect } from 'vitest';
import { ROLES, ACTIONS, roleAllows } from '@legal-ws/shared';

describe('role permissions (README: Roles and permissions)', () => {
  it('only partners may approve, merge and manage members', () => {
    for (const action of [ACTIONS.APPROVE, ACTIONS.MERGE, ACTIONS.MANAGE_MEMBERS]) {
      expect(roleAllows(ROLES.PARTNER, action)).toBe(true);
      expect(roleAllows(ROLES.EDITOR, action)).toBe(false);
      expect(roleAllows(ROLES.INVITED_REVIEWER, action)).toBe(false);
    }
  });

  it('editors edit, branch, request review and prepare merges', () => {
    for (const action of [ACTIONS.EDIT, ACTIONS.CREATE_BRANCH, ACTIONS.REQUEST_REVIEW, ACTIONS.PREPARE_MERGE]) {
      expect(roleAllows(ROLES.EDITOR, action)).toBe(true);
    }
  });

  it('invited reviewers can only read, comment and review', () => {
    expect(roleAllows(ROLES.INVITED_REVIEWER, ACTIONS.READ)).toBe(true);
    expect(roleAllows(ROLES.INVITED_REVIEWER, ACTIONS.COMMENT)).toBe(true);
    expect(roleAllows(ROLES.INVITED_REVIEWER, ACTIONS.REVIEW)).toBe(true);
    for (const action of [ACTIONS.EDIT, ACTIONS.UPLOAD, ACTIONS.CREATE_BRANCH, ACTIONS.AI_APPLY]) {
      expect(roleAllows(ROLES.INVITED_REVIEWER, action)).toBe(false);
    }
  });

  it('unknown roles get nothing', () => {
    expect(roleAllows('guest', ACTIONS.READ)).toBe(false);
    expect(roleAllows(undefined, ACTIONS.READ)).toBe(false);
  });
});
