import { Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NavbarComponent } from './shared/ui/navbar/navbar.component';
import { ToastContainerComponent } from './shared/ui/toast-container/toast-container.component';
import { AuthService } from './core/auth/auth.service';
import { PwaService } from './core/services/pwa.service';
import { ModalHostComponent } from './shared/utilidades/modal-host/modal-host.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, NavbarComponent, ToastContainerComponent, ModalHostComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
readonly auth = inject(AuthService);
  readonly pwa = inject(PwaService);
  protected readonly title = signal('citynema-progra-iv');
}