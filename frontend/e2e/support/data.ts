/**
 * Default fixture data for the mocked project. Keep shapes identical to
 * src/app/core/models/index.ts — a fixture that drifts from the real API makes
 * a green test meaningless. Feature-specific data belongs in the spec itself
 * (api.on(...)), not here.
 */

export const INSTITUTION = {
  id: 1,
  name: 'Unidad Educativa de Prueba',
  primaryColor: '#6366f1',
  secondaryColor: '#8b5cf6',
};

export const LONG_INSTITUTION_NAME = 'Unidad Educativa Particular San Francisco de Asis Numero Uno';

export const INSTITUTIONS = [
  { ...INSTITUTION, logoUrl: null, isActive: true },
  {
    id: 2,
    name: LONG_INSTITUTION_NAME,
    logoUrl: null,
    primaryColor: '#0f766e',
    secondaryColor: '#115e59',
    isActive: true,
  },
  {
    id: 3,
    name: 'Institución inactiva',
    logoUrl: null,
    primaryColor: '#b45309',
    secondaryColor: null,
    isActive: false,
  },
];

export const ALL_MODULES = [
  'dashboard',
  'absences',
  'calendar',
  'justifications',
  'students',
  'enrollments',
  'admin',
  'citations',
  'student-report',
];

export interface MockUser {
  id: number;
  username: string;
  fullName: string;
  email: string | null;
  roleName: string;
  roleId: number;
  institutionId: number | null;
  avatarUrl: string | null;
  title: string | null;
  signatureLabel: string | null;
  institution: typeof INSTITUTION | null;
  moduleKeys: string[] | null;
}

export const ADMIN: MockUser = {
  id: 1,
  username: 'e2e-admin',
  fullName: 'Admin de Prueba',
  email: null,
  roleName: 'admin',
  roleId: 1,
  institutionId: 1,
  avatarUrl: null,
  title: null,
  signatureLabel: null,
  institution: INSTITUTION,
  moduleKeys: ALL_MODULES,
};

export const SUPERADMIN: MockUser = {
  id: 99,
  username: 'e2e-superadmin',
  fullName: 'Superadmin de Prueba',
  email: null,
  roleName: 'superadmin',
  roleId: 0,
  institutionId: null,
  avatarUrl: null,
  title: null,
  signatureLabel: null,
  institution: null,
  moduleKeys: ALL_MODULES,
};

export const ACADEMIC_YEARS = [
  {
    id: 1,
    name: 'Año Lectivo 2026',
    startDate: '2026-01-01',
    endDate: '2026-12-20',
    isActive: true,
    institutionId: 1,
  },
  {
    id: 2,
    name: 'Año Lectivo 2025',
    startDate: '2025-01-01',
    endDate: '2025-12-20',
    isActive: false,
    institutionId: 1,
  },
];

export const QUARTERS = [
  {
    id: 1,
    academicYearId: 1,
    name: 'T1',
    sequenceNumber: 1,
    startDate: '2026-01-05',
    endDate: '2026-03-20',
    description: null,
  },
  {
    id: 2,
    academicYearId: 1,
    name: 'T2',
    sequenceNumber: 2,
    startDate: '2026-04-15',
    endDate: '2026-09-30',
    description: null,
  },
  {
    id: 3,
    academicYearId: 1,
    name: 'T3',
    sequenceNumber: 3,
    startDate: '2026-10-01',
    endDate: '2026-12-15',
    description: null,
  },
];

export const PERMISSIONS_ALL = [
  'absences',
  'students',
  'enrollments',
  'justifications',
  'citations',
  'courses',
  'academic-years',
  'users',
  'roles',
  'withdrawal-reasons',
  'student-withdrawals',
  'audit-events',
].map((resource) => ({
  resource,
  canRead: true,
  canCreate: true,
  canUpdate: true,
  canDelete: true,
}));

export const COURSES = [
  {
    id: 1,
    name: '5° A',
    fullName: 'Quinto de Básica A',
    section: 'A',
    shift: 'Matutina',
    isActive: true,
  },
  {
    id: 2,
    name: '5° B',
    fullName: 'Quinto de Básica B',
    section: 'B',
    shift: 'Matutina',
    isActive: true,
  },
];
