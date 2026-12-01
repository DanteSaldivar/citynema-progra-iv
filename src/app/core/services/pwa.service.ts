import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs';
import { ToastService } from './toast.service';

@Injectable({
    providedIn: 'root',
})
export class PwaService {
    private readonly swUpdate = inject(SwUpdate, { optional: true });
    private readonly toast = inject(ToastService);
    private readonly destroyRef = inject(DestroyRef);

    readonly online = signal<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
    readonly actualizacionDisponible = signal<boolean>(false);

    constructor() {
        if (typeof window !== 'undefined') {
            const onOnline = () => this.online.set(true);
            const onOffline = () => this.online.set(false);
            window.addEventListener('online', onOnline);
            window.addEventListener('offline', onOffline);
            this.destroyRef.onDestroy(() => {
                window.removeEventListener('online', onOnline);
                window.removeEventListener('offline', onOffline);
            });
        }

        if (this.swUpdate?.isEnabled) {
            const sub = this.swUpdate.versionUpdates
                .pipe(filter((evt): evt is VersionReadyEvent => evt.type === 'VERSION_READY'))
                .subscribe(() => {
                    this.actualizacionDisponible.set(true);
                    this.toast.info('Hay una nueva versión de cityNema disponible. Actualizá la página para aplicarla.');
                });

            this.destroyRef.onDestroy(() => sub.unsubscribe());
        }
    }

    async aplicarActualizacion(): Promise<void> {
        if (!this.swUpdate?.isEnabled) {
            window.location.reload();
            return;
        }
        await this.swUpdate.activateUpdate();
        window.location.reload();
    }
}