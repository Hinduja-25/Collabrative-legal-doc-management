// Role -> action map lives in shared/constants.js (ROLE_PERMISSIONS) so the
// client can hide buttons. The SERVER enforces it via requireCaseAccess().
export { ROLES, ACTIONS, ROLE_PERMISSIONS, roleAllows } from '@legal-ws/shared';
