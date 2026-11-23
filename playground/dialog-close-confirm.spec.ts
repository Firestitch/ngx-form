import { Component, Type, inject } from '@angular/core';
import { TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';

import { OverlayContainer } from '@angular/cdk/overlay';
import { MatDialog, MatDialogRef, MatDialogState } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideToastr } from 'ngx-toastr';
import { FsMessageModule } from '@firestitch/message';

import { of } from 'rxjs';

import { FsFormContainerDirective } from '../src/app/directives/form-container/form-container.directive';
import { FsFormDirective } from '../src/app/directives/form/form.directive';


/**
 * A dialog with unsaved edits closes only once the unsaved-changes confirm is
 * answered: a backdrop click or Escape asks first, "Save and continue" saves and
 * then closes, and "Review changes" leaves the dialog open with the edit in it.
 * That has to hold whoever owns the form set - a form on its own, or the forms
 * of a tabbed dialog registered into an `fsFormContainer` (CC-T4514).
 */
abstract class DialogHost {
  public name = '';
  public saves = 0;
  public dialogRef = inject(MatDialogRef);

  public save = () => {
    this.saves++;

    return of({ id: 7 });
  };
}

@Component({
  standalone: true,
  imports: [FormsModule, FsFormDirective],
  template: `
    <form fsForm [submit]="save">
      <input name="name" [(ngModel)]="name">
    </form>
  `,
})
class FormDialogComponent extends DialogHost {}

@Component({
  standalone: true,
  imports: [FormsModule, FsFormDirective, FsFormContainerDirective],
  template: `
    <div fsFormContainer>
      <form fsForm [submit]="save">
        <input name="name" [(ngModel)]="name">
      </form>
    </div>
  `,
})
class ContainerDialogComponent extends DialogHost {}

describe('Dialog close with unsaved changes', () => {
  let overlay: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NoopAnimationsModule, FsMessageModule.forRoot()],
      providers: [
        provideRouter([]),
        provideToastr(),
      ],
    }).compileComponents();

    overlay = TestBed.inject(OverlayContainer).getContainerElement();
  });

  afterEach(fakeAsync(() => {
    TestBed.inject(MatDialog).closeAll();
    flush();
  }));

  function open(component: Type<DialogHost>): {
    dialogRef: MatDialogRef<DialogHost>;
    host: DialogHost;
    closed: { result: any };
  } {
    const dialogRef = TestBed.inject(MatDialog).open(component);
    // Held here: the ref lets go of its component once the dialog closes.
    const host = dialogRef.componentInstance;
    const closed = { result: 'still open' };

    dialogRef.afterClosed()
      .subscribe((result) => {
        closed.result = result;
      });

    settle();

    return { dialogRef, host, closed };
  }

  function settle(): void {
    tick();
    TestBed.inject(MatDialog).openDialogs
      .forEach((dialogRef) => dialogRef.componentRef.changeDetectorRef.detectChanges());
    tick(500);
  }

  function edit(): void {
    const input = overlay.querySelector<HTMLInputElement>('input[name^="name"]');
    input.value = 'Changed';
    input.dispatchEvent(new Event('input'));
    settle();
  }

  function clickBackdrop(): void {
    overlay.querySelector<HTMLElement>('.cdk-overlay-backdrop').click();
    settle();
  }

  function answer(label: string): void {
    Array.from(overlay.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent.trim() === label)
      .click();
    settle();
  }

  [
    { owner: 'a form', component: FormDialogComponent },
    { owner: 'a form container', component: ContainerDialogComponent },
  ].forEach(({ owner, component }) => {
    describe(`owned by ${owner}`, () => {
      it('stops the dialog closing itself once a form is edited', fakeAsync(() => {
        const { dialogRef } = open(component);

        edit();

        expect(dialogRef.disableClose)
          .withContext('the dialog would close behind the confirm on a backdrop click or Escape')
          .toBe(true);
      }));

      it('keeps the dialog open with the edit on Review changes', fakeAsync(() => {
        const { dialogRef, host, closed } = open(component);

        edit();
        clickBackdrop();

        expect(overlay.textContent).toContain('You have unsaved changes');
        expect(dialogRef.getState()).toBe(MatDialogState.OPEN);

        answer('Review changes');

        expect(dialogRef.getState()).toBe(MatDialogState.OPEN);
        expect(closed.result).toBe('still open');
        expect(host.name).toBe('Changed');
        expect(host.saves).toBe(0);
      }));

      it('saves and then closes with the save response on Save and continue', fakeAsync(() => {
        const { host, closed } = open(component);

        edit();
        clickBackdrop();
        answer('Save and continue');

        expect(host.saves).toBe(1);
        expect(closed.result).toEqual({ id: 7 });
      }));

      it('closes without saving on Discard changes and continue', fakeAsync(() => {
        const { host, closed } = open(component);

        edit();
        clickBackdrop();
        answer('Discard changes and continue');

        expect(host.saves).toBe(0);
        expect(closed.result).toBeUndefined();
      }));
    });
  });
});
