-- Database-level guards. The API already checks these rules; the triggers below make the database
-- refuse a rule-breaking change even if it arrives some other way (a bug, a script, a SQL console).
--
--   PL001  a locked, approved or released run (or anything inside it) cannot be edited or deleted
--   PL002  the audit log is append-only
--   PL003  a run can only move between stages along the allowed workflow

create function payrolllite_is_frozen(p_status text) returns boolean
language sql immutable as $$
  select p_status in ('locked', 'approved', 'released')
$$;

-- Runs: only the allowed stage moves, and no figure changes once the run is locked.
create function payrolllite_guard_runs() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'A payroll run must start as a draft.' using errcode = 'PL003';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if payrolllite_is_frozen(old.status) then
      raise exception 'Payroll run % is % and cannot be deleted.', old.id, old.status using errcode = 'PL001';
    end if;
    return old;
  end if;

  if payrolllite_is_frozen(old.status) and (
       new.period is distinct from old.period
    or new.days_in_month is distinct from old.days_in_month
    or new.employee_count is distinct from old.employee_count
    or new.gross_paise is distinct from old.gross_paise
    or new.reimbursement_paise is distinct from old.reimbursement_paise
    or new.deduction_paise is distinct from old.deduction_paise
    or new.net_paise is distinct from old.net_paise
    or new.fingerprint is distinct from old.fingerprint
  ) then
    raise exception 'Payroll run % is % and its figures cannot be changed.', old.id, old.status using errcode = 'PL001';
  end if;

  if new.status is distinct from old.status and not (
       (old.status = 'draft'    and new.status = 'preview')
    or (old.status = 'preview'  and new.status in ('draft', 'locked'))
    or (old.status = 'locked'   and new.status in ('preview', 'approved'))
    or (old.status = 'approved' and new.status in ('preview', 'released'))
  ) then
    raise exception 'A payroll run cannot move from % to %.', old.status, new.status using errcode = 'PL003';
  end if;

  return new;
end;
$$;

create trigger payroll_runs_guard
  before insert or update or delete on payroll_runs
  for each row execute function payrolllite_guard_runs();

-- Attendance, adjustments and payslips: no change while the parent run is locked, approved or released.
-- When a draft run is deleted its rows are removed by cascade; the parent row is already gone then,
-- so the status lookup finds nothing and the delete is allowed.
create function payrolllite_guard_run_rows() returns trigger
language plpgsql as $$
declare
  v_status text;
begin
  if tg_op <> 'INSERT' then
    select status into v_status from payroll_runs where id = old.run_id;
    if payrolllite_is_frozen(v_status) then
      raise exception 'Payroll run % is % and cannot be edited.', old.run_id, v_status using errcode = 'PL001';
    end if;
  end if;

  if tg_op <> 'DELETE' then
    select status into v_status from payroll_runs where id = new.run_id;
    if payrolllite_is_frozen(v_status) then
      raise exception 'Payroll run % is % and cannot be edited.', new.run_id, v_status using errcode = 'PL001';
    end if;
    return new;
  end if;

  return old;
end;
$$;

create trigger payroll_attendance_guard
  before insert or update or delete on payroll_attendance
  for each row execute function payrolllite_guard_run_rows();

create trigger payroll_adjustments_guard
  before insert or update or delete on payroll_adjustments
  for each row execute function payrolllite_guard_run_rows();

create trigger payslips_guard
  before insert or update or delete on payslips
  for each row execute function payrolllite_guard_run_rows();

-- Payslip lines: the same rule, found through the payslip.
create function payrolllite_guard_payslip_lines() returns trigger
language plpgsql as $$
declare
  v_status text;
begin
  if tg_op <> 'INSERT' then
    select r.status into v_status
      from payslips p join payroll_runs r on r.id = p.run_id
     where p.id = old.payslip_id;
    if payrolllite_is_frozen(v_status) then
      raise exception 'This payslip belongs to a payroll run that is % and cannot be edited.', v_status using errcode = 'PL001';
    end if;
  end if;

  if tg_op <> 'DELETE' then
    select r.status into v_status
      from payslips p join payroll_runs r on r.id = p.run_id
     where p.id = new.payslip_id;
    if payrolllite_is_frozen(v_status) then
      raise exception 'This payslip belongs to a payroll run that is % and cannot be edited.', v_status using errcode = 'PL001';
    end if;
    return new;
  end if;

  return old;
end;
$$;

create trigger payslip_lines_guard
  before insert or update or delete on payslip_lines
  for each row execute function payrolllite_guard_payslip_lines();

-- Audit log: entries can be added, never changed or removed.
create function payrolllite_audit_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'The audit log is append-only: entries cannot be changed or deleted.' using errcode = 'PL002';
end;
$$;

create trigger audit_log_append_only
  before update or delete on audit_log
  for each row execute function payrolllite_audit_append_only();
