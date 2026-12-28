SET LOCAL lock_timeout = '5s';

-- A separate release batch scans existing rows under SHARE UPDATE EXCLUSIVE.
alter table patreon_roles.memberships validate constraint memberships_last_error_check;
