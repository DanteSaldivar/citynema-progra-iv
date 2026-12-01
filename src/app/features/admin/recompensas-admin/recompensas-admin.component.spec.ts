import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RecompensasAdminComponent } from './recompensas-admin.component';

describe('RecompensasAdminComponent', () => {
  let component: RecompensasAdminComponent;
  let fixture: ComponentFixture<RecompensasAdminComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RecompensasAdminComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(RecompensasAdminComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
