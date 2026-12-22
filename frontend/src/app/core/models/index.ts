export interface AcademicYear {
  id: number;
  name: string;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
}

export interface Quarter {
  id: number;
  academicYearId: number;
  institutionId: number;
  name: string;
  sequenceNumber: number;
  startDate: string | null;
  endDate: string | null;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Course {
  id: number;
  name: string;
  fullName: string | null;
  section: string | null;
  shift: string;
  isActive: boolean;
}

export type CitationReasonSeverity = 'low' | 'medium' | 'high';

export interface CitationReason {
  id: number;
  institutionId: number;
  name: string;
  severity: CitationReasonSeverity;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface WithdrawalReason {
  id: number;
  institutionId: number;
  name: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

// How much of a withdrawn student's records keep counting in the reports.
export type StatsVisibility = 'until_withdrawal' | 'until_quarter_start' | 'whole_year';

export interface CreateStudentWithdrawalPayload {
  enrollmentId: number;
  withdrawalDate: string;
  reasonId: number;
  notes: string | null;
  statsVisibility: StatsVisibility;
}

export interface WithdrawalActor {
  id: number;
  fullName: string | null;
}

export interface WithdrawalItem {
  id: number;
  enrollmentId: number;
  studentId: number;
  studentName: string;
  idNumber: string | null;
  courseId: number;
  courseName: string;
  academicYearId: number;
  academicYear: string;
  withdrawalDate: string;
  reason: { id: number; name: string };
  notes: string | null;
  statsVisibility: StatsVisibility;
  withdrawnAt: string;
  withdrawnBy: WithdrawalActor | null;
  revertedAt: string | null;
  revertedBy: WithdrawalActor | null;
}

// How many students left the institution for each reason, and how many left
// in total.
export interface WithdrawalReasonCount {
  reasonId: number;
  reasonName: string;
  count: number;
}

export interface WithdrawalStats {
  total: number;
  byReason: WithdrawalReasonCount[];
}

export interface CourseAcademicYear {
  id: number;
  courseId: number;
  academicYearId: number;
  teacher: string | null;
  isActive: boolean;
}

export interface Guardian {
  id: number;
  name: string;
  idNumber: string | null;
  phone: string | null;
  whatsappLink: string | null;
  email: string | null;
  isActive: boolean;
}

export interface Student {
  id: number;
  idNumber: string | null;
  name: string;
  gender: string | null;
  birthDate: string | null;
  isActive: boolean;
}

export interface Enrollment {
  enrollmentId: number;
  academicYearId: number;
  academicYear: string;
  courseId: number;
  course: string;
  teacher: string | null;
  studentId: number;
  rosterNumber: number | null;
  idNumber: string | null;
  fullName: string;
  gender: string | null;
  birthDate: string | null;
  age: number | null;
  studentPhone: string | null;
  studentEmail: string | null;
  guardianId: number | null;
  guardianName: string | null;
  guardianPhone: string | null;
  whatsappLink: string | null;
  guardianEmail: string | null;
  guardianIdNumber: string | null;
  isActive: boolean;
}

export interface Absence {
  id: number;
  enrollmentId: number;
  date: string;
  type: 'F' | 'AT';
  notes: string | null;
  photoSource: string | null;
  isJustified: boolean;
  isActive: boolean;
  studentName: string;
  rosterNumber: number | null;
  course: string;
  academicYear: string;
  guardianPhone: string | null;
  whatsappLink: string | null;
  notifiedAt: string | null;
  notifiedByUserId: number | null;
  notifiedByName: string | null;
}

export interface JustificationAttachment {
  id: number;
  fileName: string;
  originalName: string;
  mimeType: string;
  url: string;
  createdAt: string;
}

export interface Justification {
  id: number;
  enrollmentId: number;
  reason: string;
  notifiedBy: string | null;
  isActive: boolean;
  absenceIds: number[];
  absenceDates: { id: number; date: string }[];
  attachments: JustificationAttachment[];
  createdAt: string;
  studentName?: string;
  courseName?: string;
  courseId?: number;
  academicYearId?: number;
}

export interface StudentHistorySummaryItem {
  id: number;
  date: string;
  createdAt: string;
  isJustified: boolean;
}

export interface StudentJustificationSummaryItem {
  id: number;
  reason: string;
  createdAt: string;
  absenceDates: string[];
}

export interface StudentCitationSummaryItem {
  id: number;
  date: string;
  time: string;
  status: 'pending' | 'closed';
  reasons: string[];
  createdAt: string;
}

export interface StudentHistorySummary {
  enrollment: {
    enrollmentId: number;
    studentName: string;
    idNumber: string | null;
    rosterNumber: number | null;
    courseId: number;
    courseName: string;
    academicYearId: number;
    academicYear: string;
  };
  absences: { total: number; items: StudentHistorySummaryItem[] };
  tardies: { total: number; items: StudentHistorySummaryItem[] };
  justifications: { total: number; items: StudentJustificationSummaryItem[] };
  citations: { total: number; items: StudentCitationSummaryItem[] };
}

export interface TimelineEvent {
  type:
    | 'enrollment'
    | 'absence'
    | 'tardy'
    | 'justification'
    | 'citation'
    | 'withdrawal'
    | 'reinstatement';
  recordedAt: string;
  occurredAt: string | null;
  title: string;
  description: string;
  createdByName: string | null;
  origin: string | null;
}

export interface AuditEventItem {
  id: number;
  eventType: string;
  entityType: string;
  entityId: number | null;
  actorUserId: number | null;
  actorUsername: string | null;
  actorName: string | null;
  payload: Record<string, unknown>;
  occurredAt: string;
}

export interface AuditEventPage {
  items: AuditEventItem[];
  nextBeforeId: number | null;
}

export interface DashboardSummary {
  totalAbsences: number;
  totalTardies: number;
  justifiedCount: number;
  unjustifiedCount: number;
  justifiedPercent: number;
  topStudents: {
    studentName: string;
    rosterNumber: number | null;
    courseId: number;
    course: string;
    enrollmentId: number;
    totalAbsences: number;
    totalTardies: number;
    totalJustified: number;
    breakdown: { date: string; type: 'F' | 'AT'; isJustified: boolean }[];
  }[];
  byCourse: {
    course: string;
    totalAbsences: number;
    totalTardies: number;
    justifiedAbsences: number;
    justifiedTardies: number;
  }[];
  absencesByDay: { date: string; count: number; absences: number; tardies: number }[];
}

// A day the institution has no classes (backend GET /api/non-school-days).
export interface NonSchoolDay {
  id: number;
  date: string;
  reason: string;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
}

export interface InstitutionBranding {
  id: number;
  name: string;
  logoUrl: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
}

// Real counts per institution, attached by the backend findAll endpoint
// (see backend_conteo_de_estudiantes_cursos_usuarios_por_instituci_n, #17).
// Optional so existing Institution-shaped call sites stay type-safe until
// the tab that actually renders them (admin Instituciones, feature 33)
// explicitly opts in by reading inst.stats.
export interface InstitutionStats {
  students: number;
  courses: number;
  users: number;
}

/** How the "Registrar" tab of the absences screen opens (backend #78). */
export type AbsenceRegisterMode = 'search' | 'roster';

export interface UserPreferences {
  absenceRegisterMode: AbsenceRegisterMode;
  absenceRegisterCourseId: number | null;
}

export interface User {
  id: number;
  username: string;
  fullName: string | null;
  email: string | null;
  roleId: number | null;
  roleName: string | null;
  institutionId: number | null;
  avatarUrl: string | null;
  isActive: boolean;
  title?: string | null;
  signatureLabel?: string | null;
  courseIds?: number[];
  moduleKeys?: string[] | null;
  institution?: InstitutionBranding | null;
}

export interface Institution extends InstitutionBranding {
  isActive: boolean;
  stats?: InstitutionStats;
}

export interface Role {
  id: number;
  name: string;
  description: string | null;
  isActive: boolean;
}

// What the caller may do on one resource: GET /api/permissions/me answers
// with these rows, without the role they come from.
export interface EffectivePermission {
  resource: string;
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

export interface RolePermission extends EffectivePermission {
  id: number;
  roleId: number;
}

export interface AuthResponse {
  token: string;
  user: {
    id: number;
    username: string;
    fullName: string | null;
    email: string | null;
    roleName: string | null;
    roleId: number | null;
    institutionId: number | null;
    avatarUrl: string | null;
    title?: string | null;
    signatureLabel?: string | null;
    institution?: InstitutionBranding | null;
    moduleKeys?: string[] | null;
  };
}

export interface StudentReportItem {
  id: number;
  studentName: string;
  rosterNumber: number | null;
  absences: number;
  tardies: number;
  justified: number;
}

export interface CourseReport {
  course: { id: number; name: string };
  students: StudentReportItem[];
}

export interface OcrResult {
  date: string;
  records_created: number;
  not_found: string[];
  total_in_photo: number;
}

export interface VoiceAbsenceResult {
  transcription: string;
  enrollmentId: number;
  studentName: string;
  type: 'F' | 'AT';
  dateFrom: string;
  dateTo: string;
  confidence: number;
}

export interface PhotoAbsenceItem {
  enrollmentId: number;
  studentName: string;
  ocrName: string;
  type: 'F' | 'AT';
  date: string;
  confidence: number;
}

export interface PhotoAbsencePreview {
  date: string;
  matched: PhotoAbsenceItem[];
  notFound: string[];
  total: number;
}

export interface RosterImportResult {
  coursesProcessed: number;
  studentsCreated: number;
  studentsUpdated: number;
  enrollmentsCreated: number;
  enrollmentsUpdated: number;
  guardiansUpdated: number;
  errors: string[];
}

export interface NotificationTemplatePlaceholder {
  key: string;
  label: string;
}

export interface NotificationTemplateItem {
  actionKey: string;
  label: string;
  description: string | null;
  placeholders: NotificationTemplatePlaceholder[];
  defaultTemplate: string;
  template: string;
  isCustom: boolean;
}

export interface CitationAttachment {
  id: number;
  fileName: string;
  originalName: string;
  mimeType: string;
  url: string;
  createdAt: string;
}

export interface Citation {
  id: number;
  date: string;
  time: string;
  guardianId: number | null;
  status: 'pending' | 'closed';
  observations: string | null;
  closedAt: string | null;
  closedByUserId: number | null;
  createdByUserId: number;
  createdAt: string;
  reasonIds: number[];
  attachments: CitationAttachment[];
}

export interface CitationRosterRow {
  enrollmentId: number;
  rosterNumber: number | null;
  studentName: string;
  guardianId: number | null;
  guardianName: string | null;
  guardianPhone: string | null;
  whatsappLink: string | null;
  citations: Citation[];
}
