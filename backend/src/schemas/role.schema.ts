import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  IS_ACTIVE_INVALID,
  idParam,
  optionalBoolean,
  optionalText,
  requiredName,
} from './common.schema';

export const ROLE_NAME_REQUIRED = 'El nombre del rol es obligatorio';
const ROLE_NAME_TOO_LONG = 'El nombre del rol no puede superar 50 caracteres';
const PERMISSIONS_NOT_LIST = 'El cuerpo de la solicitud debe ser una lista de permisos';

const roleName = z
  .string({ error: ROLE_NAME_REQUIRED })
  .trim()
  .toLowerCase()
  .min(1, { error: ROLE_NAME_REQUIRED })
  .max(50, { error: ROLE_NAME_TOO_LONG });

const description = optionalText('La descripción debe ser texto');
const flag = (name: string) => z.boolean({ error: `${name} debe ser true o false` });

export const roleCreateBody = z.object(
  {
    name: roleName,
    description,
  },
  { error: BODY_NOT_OBJECT },
);

export const roleUpdateBody = z.object(
  {
    name: roleName.optional(),
    description,
    isActive: optionalBoolean(IS_ACTIVE_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export const rolePermissionsBody = z.array(
  z.object({
    resource: requiredName('El recurso es obligatorio', { length: 100, message: 'El recurso no puede superar 100 caracteres' }),
    canRead: flag('canRead'),
    canCreate: flag('canCreate'),
    canUpdate: flag('canUpdate'),
    canDelete: flag('canDelete'),
  }),
  { error: PERMISSIONS_NOT_LIST },
);

export const roleIdParams = z.object({ roleId: idParam() });

export type RoleCreateBody = z.infer<typeof roleCreateBody>;
export type RoleUpdateBody = z.infer<typeof roleUpdateBody>;
export type RolePermissionsBody = z.infer<typeof rolePermissionsBody>;
export type RoleIdParams = z.infer<typeof roleIdParams>;
