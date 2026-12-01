import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AdminPropuestasComponent } from './admin-propuestas.component';

describe('AdminPropuestasComponent', () => {
  let component: AdminPropuestasComponent;
  let fixture: ComponentFixture<AdminPropuestasComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AdminPropuestasComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminPropuestasComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
