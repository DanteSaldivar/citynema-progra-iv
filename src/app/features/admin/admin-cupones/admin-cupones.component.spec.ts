import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AdminCuponesComponent } from './admin-cupones.component';

describe('AdminCuponesComponent', () => {
  let component: AdminCuponesComponent;
  let fixture: ComponentFixture<AdminCuponesComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AdminCuponesComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminCuponesComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
