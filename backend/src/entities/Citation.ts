import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

export type CitationOutcome = 'attended' | 'no_show' | 'rescheduled';

@Entity('citations')
export class Citation {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'institution_id', type: 'integer' })
  institutionId!: number;

  @Column({ name: 'enrollment_id', type: 'integer' })
  enrollmentId!: number;

  @Column({ name: 'guardian_id', type: 'integer', nullable: true })
  guardianId!: number | null;

  @Column({ name: 'date', type: 'date' })
  date!: string;

  @Column({ name: 'time', type: 'time' })
  time!: string;

  @Column({ type: 'varchar' })
  status!: 'pending' | 'closed';

  @Column({ type: 'varchar', nullable: true })
  outcome!: CitationOutcome | null;

  @Column({ type: 'text', nullable: true })
  observations!: string | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt!: Date | null;

  @Column({ name: 'closed_by_user_id', type: 'integer', nullable: true })
  closedByUserId!: number | null;

  @Column({ name: 'created_by_user_id', type: 'integer', nullable: true })
  createdByUserId!: number | null;

  @Column({ name: 'rescheduled_from_id', type: 'integer', nullable: true })
  rescheduledFromId!: number | null;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
