import { AppDataSource } from '../data-source';
import { Guardian } from '../entities/Guardian';
import { ILike, IsNull } from 'typeorm';
import { GuardianCreateBody, GuardianUpdateBody } from '../schemas/guardian.schema';

const repo = () => AppDataSource.getRepository(Guardian);

// The only fields a request may write; the WhatsApp link, institution,
// deletion and timestamps are set by the service itself.
const CREATE_FIELDS = ['name', 'idNumber', 'phone', 'email'] as const;
const UPDATE_FIELDS = [...CREATE_FIELDS, 'isActive'] as const;

function pickDefined<T extends object, K extends keyof T>(data: T, keys: readonly K[]): Partial<Pick<T, K>> {
  const picked: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    if (data[key] !== undefined) picked[key] = data[key];
  }
  return picked;
}

// Derived from phone, not user-editable directly — keeps the WhatsApp deep
// link in sync whenever the phone number changes (Ecuador mobile numbers:
// drop the leading 0, prefix the 593 country code).
export function buildWhatsappLink(phone?: string | null): string | null {
  if (!phone) return null;
  return `https://wa.me/593${phone.replace(/^0/, '')}`;
}

export async function findAll(institutionId: number, search?: string) {
  const where: any = { institutionId, deletedAt: IsNull() };
  if (search) where.name = ILike(`%${search}%`);
  return repo().find({ where, order: { name: 'ASC' } });
}

export async function findById(institutionId: number, id: number) {
  const g = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!g) throw Object.assign(new Error('Representante no encontrado'), { status: 404 });
  return g;
}

export async function create(institutionId: number, data: GuardianCreateBody) {
  const g = repo().create({ ...pickDefined(data, CREATE_FIELDS), institutionId, name: data.name.toUpperCase(), whatsappLink: buildWhatsappLink(data.phone) });
  return repo().save(g);
}

export async function update(institutionId: number, id: number, data: GuardianUpdateBody) {
  const g = await findById(institutionId, id);
  if (data.name) data.name = data.name.toUpperCase();
  Object.assign(g, pickDefined(data, UPDATE_FIELDS));
  if (data.phone !== undefined) g.whatsappLink = buildWhatsappLink(data.phone);
  return repo().save(g);
}

export async function remove(institutionId: number, id: number) {
  const g = await findById(institutionId, id);
  g.deletedAt = new Date();
  g.isActive = false;
  await repo().save(g);
}
