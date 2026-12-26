import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity('citation_notices')
export class CitationNotice {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'citation_id', type: 'integer' })
  citationId!: number;

  @CreateDateColumn({ name: 'notified_at' })
  notifiedAt!: Date;

  @Column({ name: 'notified_by_user_id', type: 'integer', nullable: true })
  notifiedByUserId!: number | null;
}
