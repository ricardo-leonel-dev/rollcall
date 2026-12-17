import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  IS_ACTIVE_INVALID,
  emptyAsMissing,
  idListParam,
  nullableText,
  optionalBoolean,
  optionalQueryId,
  positiveId,
} from './common.schema';

export const enrollmentListQuery = z.object({
  course_id: optionalQueryId('course_id'),
  academic_year_id: optionalQueryId('academic_year_id'),
  student_id: optionalQueryId('student_id'),
  course_ids: z.preprocess(emptyAsMissing, idListParam('course_ids inválidos').optional()),
});

const guardianId = () => positiveId('guardianId debe ser un entero positivo').nullable().optional();

const enrollmentTextFields = {
  studentPhone: nullableText('El teléfono del estudiante debe ser texto', {
    length: 20,
    message: 'El teléfono del estudiante no puede superar 20 caracteres',
  }),
  studentEmail: nullableText('El correo del estudiante debe ser texto', {
    length: 150,
    message: 'El correo del estudiante no puede superar 150 caracteres',
  }),
};

export const enrollmentCreateBody = z.object(
  {
    studentId: positiveId('studentId debe ser un entero positivo'),
    courseId: positiveId('courseId debe ser un entero positivo'),
    academicYearId: positiveId('academicYearId debe ser un entero positivo'),
    guardianId: guardianId(),
    ...enrollmentTextFields,
  },
  { error: BODY_NOT_OBJECT },
);

export const enrollmentUpdateBody = z.object(
  { guardianId: guardianId(), ...enrollmentTextFields, isActive: optionalBoolean(IS_ACTIVE_INVALID) },
  { error: BODY_NOT_OBJECT },
);

export type EnrollmentListQuery = z.infer<typeof enrollmentListQuery>;
export type EnrollmentCreateBody = z.infer<typeof enrollmentCreateBody>;
export type EnrollmentUpdateBody = z.infer<typeof enrollmentUpdateBody>;
