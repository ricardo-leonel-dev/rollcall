import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  IS_ACTIVE_INVALID,
  optionalBoolean,
  optionalQueryId,
  optionalText,
  positiveId,
} from './common.schema';

export const courseAcademicYearListQuery = z.object({
  course_id: optionalQueryId('course_id'),
  academic_year_id: optionalQueryId('academic_year_id'),
});

export const courseAcademicYearCreate = z.object(
  {
    courseId: positiveId('El curso es obligatorio'),
    academicYearId: positiveId('El año lectivo es obligatorio'),
    teacher: optionalText('El docente debe ser texto'),
  },
  { error: BODY_NOT_OBJECT },
);

export const courseAcademicYearUpdate = z.object(
  {
    teacher: optionalText('El docente debe ser texto'),
    isActive: optionalBoolean(IS_ACTIVE_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export type CourseAcademicYearListQuery = z.infer<typeof courseAcademicYearListQuery>;
export type CourseAcademicYearCreate = z.infer<typeof courseAcademicYearCreate>;
export type CourseAcademicYearUpdate = z.infer<typeof courseAcademicYearUpdate>;
