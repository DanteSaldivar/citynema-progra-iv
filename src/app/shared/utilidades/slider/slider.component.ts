import { Component, ElementRef, input, viewChild } from '@angular/core';

@Component({
  imports: [],
  selector: 'app-slider',
  styleUrl: './slider.component.css',
  templateUrl: './slider.component.html',
})
export class SliderComponent {
  slider = viewChild<ElementRef<HTMLDivElement>>('slider');

  desplazamiento = input<number>(0.8);

  deslizar(direccion: 'izquierda' | 'derecha'): void {
    const elemento = this.slider()?.nativeElement;
    if (!elemento) return;

    const primerHijo = elemento.firstElementChild as HTMLElement | null;
    if (!primerHijo) return;

    const estilos = getComputedStyle(elemento);
    const gap = parseFloat(estilos.gap) || 0;
    const paso = primerHijo.getBoundingClientRect().width + gap;

    const totalCards = elemento.children.length;
    const cardsVisibles = 4;
    const ultimoIndice = Math.max(0, totalCards - cardsVisibles);

    const indiceActual = Math.round(elemento.scrollLeft / paso);

    const nuevoIndice = Math.max(
      0,
      Math.min(
        ultimoIndice,
        indiceActual + (direccion === 'derecha' ? 2 : -2)
      )
    );

    elemento.scrollTo({
      left: nuevoIndice * paso,
      behavior: 'smooth',
    });
  }
}