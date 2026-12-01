import { Directive, effect, inject, TemplateRef, ViewContainerRef } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';

@Directive({
  selector: '[appPanelAdmin]',
})
export class PanelAdminDirective {
  private readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
  private readonly viewContainer = inject(ViewContainerRef);
  private readonly auth = inject(AuthService);

  private vistaCreada = false;

  constructor() {
    effect(() => {
      const puedeVer = this.auth.puedeAccederPanelAdmin();

      if (puedeVer && !this.vistaCreada) {
        this.viewContainer.createEmbeddedView(this.templateRef);
        this.vistaCreada = true;
      } else if (!puedeVer && this.vistaCreada) {
        this.viewContainer.clear();
        this.vistaCreada = false;
      }
    });
  }
}