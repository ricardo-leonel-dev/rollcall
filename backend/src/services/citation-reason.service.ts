import { IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { CitationReason } from '../entities/CitationReason';
import { CitationReasonCreate, CitationReasonUpdate } from '../schemas/citation-reason.schema';

const repo = () => AppDataSource.getRepository(CitationReason);

async function findOwned(institutionId: number, id: number): Promise<CitationReason> {
  const r = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!r) throw Object.assign(new Error('Motivo de citación no encontrado'), { status: 404 });
  return r;
}

export async function findAll(institutionId: number, _courseIds: number[] | null) {
  return repo().find({ where: { institutionId, deletedAt: IsNull() }, order: { name: 'ASC' } });
}

export async function create(institutionId: number, _courseIds: number[] | null, data: CitationReasonCreate) {
  const r = repo().create({
    institutionId,
    name: data.name,
    severity: data.severity,
    description: data.description,
    isActive: true,
  });
  return repo().save(r);
}

export async function update(institutionId: number, _courseIds: number[] | null, id: number, data: CitationReasonUpdate) {
  const r = await findOwned(institutionId, id);
  if (data.name !== undefined) r.name = data.name;
  if (data.severity !== undefined) r.severity = data.severity;
  if (data.description !== undefined) r.description = data.description;
  return repo().save(r);
}

export async function remove(institutionId: number, _courseIds: number[] | null, id: number): Promise<void> {
  await findOwned(institutionId, id);
  await repo().update({ id }, { deletedAt: new Date(), isActive: false });
}
