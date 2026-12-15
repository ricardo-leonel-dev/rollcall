import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  IS_ACTIVE_INVALID,
  optionalBoolean,
  requiredName,
} from './common.schema';

const NAME_REQUIRED = 'El nombre de la institución es obligatorio';
const NAME_TOO_LONG = 'El nombre de la institución no puede superar 200 caracteres';
const COLOR_INVALID = 'El color debe tener formato #RRGGBB';
const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

const color = () =>
  z.string({ error: COLOR_INVALID }).regex(HEX_COLOR, { error: COLOR_INVALID }).nullable().optional();

const name = () => requiredName(NAME_REQUIRED, { length: 200, message: NAME_TOO_LONG });

export const institutionCreate = z.object(
  {
    primaryColor: color(),
    secondaryColor: color(),
    name: name(),
  },
  { error: BODY_NOT_OBJECT },
);

export const institutionUpdate = z.object(
  {
    primaryColor: color(),
    secondaryColor: color(),
    name: name().optional(),
    isActive: optionalBoolean(IS_ACTIVE_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export type InstitutionCreate = z.infer<typeof institutionCreate>;
export type InstitutionUpdate = z.infer<typeof institutionUpdate>;
