import { Entity, PrimaryColumn, Column, UpdateDateColumn } from 'typeorm';

// One row per user, one typed column per UI preference. Kept out of `users`
// so a preference change never looks like an edit of the user record.
@Entity('user_preferences')
export class UserPreference {
  @PrimaryColumn({ name: 'user_id', type: 'integer' })
  userId!: number;

  @Column({ name: 'absence_register_mode', type: 'varchar', length: 10 })
  absenceRegisterMode!: 'search' | 'roster';

  @Column({ name: 'absence_register_course_id', type: 'integer', nullable: true })
  absenceRegisterCourseId!: number | null;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
