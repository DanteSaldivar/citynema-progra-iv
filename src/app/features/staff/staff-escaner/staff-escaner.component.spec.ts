import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StaffEscanerComponent } from './staff-escaner.component';

describe('StaffEscanerComponent', () => {
  let component: StaffEscanerComponent;
  let fixture: ComponentFixture<StaffEscanerComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StaffEscanerComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(StaffEscanerComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
