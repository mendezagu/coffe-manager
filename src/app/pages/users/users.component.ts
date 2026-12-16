import { ConfirmService } from 'src/app/components/confirm-dialog/confirm-dialog.component';
import { MatDialog } from '@angular/material/dialog';
import { PlanLimitDialogComponent, isPlanLimitError } from 'src/app/components/plan-limit-dialog/plan-limit-dialog.component';
import { Component, EventEmitter, OnInit, Output } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { AppRole, AppUser, ROLE_LABELS, UserService } from 'src/app/services/user.service';
import { SettingsService } from 'src/app/services/settings.service';

@Component({
  selector: 'app-users',
  templateUrl: './users.component.html',
})
export class UsersComponent implements OnInit {
  users: AppUser[] = [];
  loading = true;
  saving = false;
  currentUserId: string | null = null;

  // Los roles "Cocina" y "Barra" solo tienen sentido si el negocio usa la pantalla de cocina
  get roles() {
    const kitchen = !!this.settings.value.kitchenEnabled;
    return (Object.keys(ROLE_LABELS) as AppRole[])
      .filter((value) => kitchen || (value !== 'kitchen' && value !== 'bar'))
      .map((value) => ({ value, label: ROLE_LABELS[value] }));
  }
  // Sin esto el listado de roles (que se arma de nuevo en cada revisión) recrea las opciones y el select vuelve siempre a la primera: "Administrador"
  trackRole = (_: number, r: { value: AppRole }) => r.value;
  roleLabel = (role: AppRole) => ROLE_LABELS[role];

  form = { name: '', email: '', password: '', role: 'waiter' as AppRole };

  // Avisa al panel de administración que cambió la lista (para actualizar el contador de la tarjeta)
  @Output() changed = new EventEmitter<void>();

  constructor(private userService: UserService, private snackBar: MatSnackBar, public settings: SettingsService, private dialog: MatDialog, private confirmDialog: ConfirmService) {}

  // ---- Código del local ----
  editingCode = false;
  codeDraft = '';
  savingCode = false;

  get loginCode(): string {
    return this.settings.value.loginCode ?? '';
  }

  copyCode() {
    const code = this.loginCode;
    if (!code) return;
    const done = () => this.notify('Código copiado');
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(code).then(done, done);
    else done();
  }

  startEditCode() {
    this.codeDraft = this.loginCode;
    this.editingCode = true;
  }

  saveCode() {
    const code = this.codeDraft.trim().toLowerCase();
    if (!code || this.savingCode) return;
    if (code === this.loginCode) {
      this.editingCode = false;
      return;
    }
    this.savingCode = true;
    this.settings.update({ loginCode: code }).subscribe({
      next: () => {
        this.savingCode = false;
        this.editingCode = false;
        this.notify('Código actualizado. Avisale a tu personal: en cada dispositivo van a tener que escribirlo de nuevo.');
      },
      error: (err) => {
        this.savingCode = false;
        this.notify(this.errorMessage(err, 'No se pudo cambiar el código'));
      },
    });
  }

  ngOnInit() {
    this.userService.getAuthState().subscribe((u) => (this.currentUserId = u?.id ?? null));
    this.load();
  }

  load() {
    this.loading = true;
    this.userService.listUsers().subscribe({
      next: (users) => {
        this.users = users;
        this.loading = false;
      },
      error: (err) => {
        this.loading = false;
        this.notify(this.errorMessage(err, 'No se pudieron cargar los usuarios'));
      },
    });
  }

  create() {
    if (this.saving) return;
    this.saving = true;
    this.userService.createUser({ ...this.form }).subscribe({
      next: () => {
        this.saving = false;
        this.form = { name: '', email: '', password: '', role: 'waiter' };
        this.notify('Usuario creado');
        this.load();
        this.changed.emit();
      },
      error: (err) => {
        this.saving = false;
        if (isPlanLimitError(err)) {
          PlanLimitDialogComponent.open(this.dialog, 'users');
          return;
        }
        this.notify(this.errorMessage(err, 'No se pudo crear el usuario'));
      },
    });
  }

  changeRole(user: AppUser, role: AppRole) {
    this.update(user, { role }, 'Rol actualizado');
  }

  toggleActive(user: AppUser) {
    this.update(user, { active: !user.active }, user.active ? 'Usuario desactivado' : 'Usuario activado');
  }

  resetPassword(user: AppUser) {
    this.confirmDialog
      .prompt({ title: 'Cambiar contraseña', message: `Elegí la nueva contraseña de ${user.name}.`, confirmText: 'Guardar', icon: 'lock', input: { label: 'Nueva contraseña (mínimo 8 caracteres)', type: 'password', minLength: 8 } })
      .subscribe((password) => {
        if (password !== null) this.update(user, { password }, 'Contraseña actualizada');
      });
  }

  remove(user: AppUser) {
    this.confirmDialog
      .ask({ title: 'Eliminar usuario', message: `¿Querés eliminar a ${user.name}? No se puede deshacer.`, confirmText: 'Eliminar', tone: 'danger', icon: 'person_remove' })
      .subscribe((ok) => {
        if (!ok) return;
        this.userService.deleteUser(user.id).subscribe({
          next: () => {
            this.notify('Usuario eliminado');
            this.load();
            this.changed.emit();
          },
          error: (err) => this.notify(this.errorMessage(err, 'No se pudo eliminar el usuario')),
        });
      });
  }

  private update(user: AppUser, data: Parameters<UserService['updateUser']>[1], okMessage: string) {
    this.userService.updateUser(user.id, data).subscribe({
      next: () => {
        this.notify(okMessage);
        this.load();
        this.changed.emit();
      },
      error: (err) => {
        this.notify(this.errorMessage(err, 'No se pudo actualizar el usuario'));
        this.load();
      },
    });
  }

  private errorMessage(err: any, fallback: string): string {
    const msg = err?.error?.message;
    return Array.isArray(msg) ? msg.join('. ') : msg || fallback;
  }

  private notify(message: string) {
    this.snackBar.open(message, 'Cerrar', { duration: 3500 });
  }
}
