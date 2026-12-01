// Departments.
import type { DepartmentDto } from '../api.ts';
import { tx } from '../db/pool.ts';
import { departmentRepo, type DepartmentRow } from '../db/repositories/department.repo.ts';
import { conflict, notFound } from '../http/errors.ts';
import type { Svc } from '../types.ts';
import { diff, record } from './audit.service.ts';
import { departmentDto } from './mappers.ts';

export async function listDepartments(): Promise<DepartmentDto[]> {
  return (await departmentRepo.list()).map(departmentDto);
}

async function requireDepartment(id: number): Promise<DepartmentRow> {
  const department = await departmentRepo.findById(id);
  if (!department) throw notFound('This department does not exist.');
  return department;
}

export async function createDepartment(svc: Svc, input: { code: string; name: string }): Promise<DepartmentDto> {
  return tx(async () => {
    const id = await departmentRepo.insert({ code: input.code, name: input.name, now: svc.now });
    await record(svc, { action: 'create', entityType: 'department', entityId: id, entityLabel: input.name, summary: `Added the ${input.name} department (${input.code})` });
    return departmentDto(await requireDepartment(id));
  });
}

export async function updateDepartment(svc: Svc, id: number, patch: { code?: string; name?: string; isActive?: boolean }): Promise<DepartmentDto> {
  return tx(async () => {
    const before = await requireDepartment(id);
    if (patch.isActive === false && before.is_active && before.active_count > 0) {
      const people = before.active_count === 1 ? '1 active employee' : `${before.active_count} active employees`;
      throw conflict(`${before.name} still has ${people}. Move them to another department before deactivating it.`, 'in_use');
    }
    await departmentRepo.update(id, { code: patch.code, name: patch.name, is_active: patch.isActive }, svc.now);
    const after = await requireDepartment(id);
    const changes = diff(before, after, { code: 'Code', name: 'Name', is_active: 'Active' });
    if (Object.keys(changes).length > 0) {
      await record(svc, { action: 'update', entityType: 'department', entityId: id, entityLabel: after.name, summary: `Updated the ${after.name} department`, changes });
    }
    return departmentDto(after);
  });
}
