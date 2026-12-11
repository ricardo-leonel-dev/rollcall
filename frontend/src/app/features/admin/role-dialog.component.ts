import { Component, ChangeDetectionStrategy, signal, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { firstValueFrom } from 'rxjs';
import { Role } from '../../core/models/index';
import { NotificationService } from '../../core/services/notification.service';
import {
  PROTECTED_ROLE_NAME_HINT,
  isProtectedRoleName,
  roleFailureMessage,
  rolePayload,
} from '../../shared/utils/role-permissions.util';

export interface RoleDialogData {
  mode: 'create' | 'edit';
  role?: Role;
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule],
  template: `
    <h2 mat-dialog-title style="font-family:'Nunito',sans-serif">
      {{ data.mode === 'edit' ? 'Editar rol' : 'Nuevo rol' }}
    </h2>
    <mat-dialog-content>
      <mat-form-field appearance="outline" style="width:100%;margin-top:4px">
        <mat-label>Nombre</mat-label>
        <input
          matInput
          [(ngModel)]="name"
          placeholder="Ej: inspector_bloque"
          [disabled]="isProtectedRole"
        />
        @if (isProtectedRole) {
          <mat-hint>{{ protectedNameHint }}</mat-hint>
        }
      </mat-form-field>
      <mat-form-field appearance="outline" style="width:100%">
        <mat-label>Descripción (opcional)</mat-label>
        <input matInput [(ngModel)]="description" />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button (click)="dialogRef.close(false)">Cancelar</button>
      <button mat-flat-button color="primary" (click)="save()" [disabled]="!name || saving()">
        {{ data.mode === 'edit' ? 'Guardar' : 'Crear' }}
      </button>
    </mat-dialog-actions>
  `,
})
export class RoleDialogComponent {
  readonly dialogRef = inject(MatDialogRef<RoleDialogComponent, Role | false>);
  readonly data: RoleDialogData = inject(MAT_DIALOG_DATA);
  private readonly http = inject(HttpClient);
  private readonly notify = inject(NotificationService);

  name = this.data.role?.name ?? '';
  description = this.data.role?.description ?? '';
  readonly saving = signal(false);
  // The superadmin role cannot be renamed: its name is locked and the
  // description, which the backend does allow, stays editable.
  readonly isProtectedRole = isProtectedRoleName(this.data.role?.name);
  readonly protectedNameHint = PROTECTED_ROLE_NAME_HINT;

  async save(): Promise<void> {
    if (!this.name) return;
    this.saving.set(true);
    try {
      let saved: Role;
      if (this.data.mode === 'edit') {
        const body = rolePayload(this.name, this.description || null, this.isProtectedRole);
        saved = await firstValueFrom(this.http.put<Role>(`/api/roles/${this.data.role!.id}`, body));
        this.notify.success('Rol actualizado');
      } else {
        saved = await firstValueFrom(
          this.http.post<Role>(
            '/api/roles',
            rolePayload(this.name, this.description || null, false),
          ),
        );
        this.notify.success('Rol creado');
      }
      this.dialogRef.close(saved);
    } catch (err) {
      this.notify.error(roleFailureMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
