import { AfterContentInit, Directive, ElementRef, Injector, Input, OnDestroy, OnInit, Renderer2, inject } from '@angular/core';
import { AbstractControl, NgControl, ValidationErrors } from '@angular/forms';

import { Observable, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

import { keys, values } from 'lodash-es';

import {
  VALIDATE_MESSAGES,
  VALIDATE_MESSAGE_PROVIDER,
} from '../../providers/validate-messages.provider';
import { FsFormDirective } from '../form/form.directive';


const resolvedPromise = Promise.resolve();

/**
 * The element of the control each drawn message belongs to. One field can hold several
 * controls (two inputs side by side, a number and its unit picker), so a control that is
 * valid takes away only its own message, never the one another control in the field drew
 * (CC-T4547). The directives on one element share its control, and so its message.
 */
const messageOwners = new WeakMap<Element, Element>();


export interface FsControlDirective {
  validate?(control: AbstractControl): ValidationErrors | null;
  validateAsync?(control: AbstractControl): Promise<ValidationErrors | null> | Observable<ValidationErrors | null>;
}


@Directive({
  selector: '[fsFormControl]',
  providers: [
    VALIDATE_MESSAGE_PROVIDER,
  ],
  standalone: true,
})
export class FsControlDirective implements OnInit, AfterContentInit, OnDestroy {

  @Input() public wrapperSelector: string | false;
  @Input() public messageSelector: string | false;
  @Input() public hintSelector: string | false;
  @Input() public labelSelector: string | false;
  @Input() public appendMessageClass: string;
  @Input() public appendErrorClass: string;
  @Input() public appendHintClass: string;

  @Input()
  public set validateMessages(messages: Record<string, string>) {
    this._validateMessages = {
      ...this._validateMessages,
      ...messages,
    };
  }

  public errors = [];

  protected _elementRef = inject(ElementRef);
  protected _renderer2 = inject(Renderer2);
  protected _injector = inject(Injector);
  protected _validateMessages = inject(VALIDATE_MESSAGES, { self: true });
  protected _ngControl = inject(NgControl, { optional: true });
  protected _formDirective = inject<FsFormDirective>(FsFormDirective, { optional: true });

  private _destroy$ = new Subject();
  private _statusChanges$ = new Subject<void>();
  private _boundControl: AbstractControl;

  constructor() {
    if (!this._ngControl) {
      console.error('The element does not have a valid ngModel', this._elementRef.nativeElement);
    }
  }

  /**
   * Always read the control through the directive rather than caching it.
   *
   * NgForm.addControl() runs in a microtask and reassigns dir.control to
   * whatever FormGroup.registerControl() returns — and registerControl() hands
   * back the EXISTING control when the name is already taken (two fields
   * sharing a name, or lazily created content re-registering). A control
   * captured in the constructor is then an orphan: it never emits again, so
   * statusChanges never fires and the validation message is never rendered.
   */
  protected get _control(): AbstractControl {
    return this._ngControl?.control;
  }

  public ngOnInit() {
    this._setupValidators();
  }

  public ngOnDestroy() {
    this._statusChanges$.complete();
    this._destroy$.next(null);
    this._destroy$.complete();
  }

  public ngAfterContentInit() {
    this._subscribeToStatusChagnes();
  }

  public getMessageSelector(): string {
    if (this.messageSelector === false) {
      return '';
    }

    if (this.messageSelector) {
      return this.messageSelector;

    } else if (this._formDirective?.messageSelector) {
      return this._formDirective.messageSelector;
    }
  }

  public getHintWrapper(): HTMLElement | null {
    return  this._elementRef.nativeElement.querySelector(this.getHintWrapperSelector());
  }

  public getHintWrapperSelector(): string | null {
    if (this.hintSelector === false) {
      return '';
    }

    if (this.hintSelector) {
      return this.hintSelector;

    } else if (this._formDirective?.hintSelector) {
      return this._formDirective.hintSelector;
    }
  }

  public getWrapperSelector(): string {
    if (this.wrapperSelector === false) {
      return '';
    }

    if (this.wrapperSelector) {
      return this.wrapperSelector;

    } else if (this._formDirective?.wrapperSelector) {
      return this._formDirective.wrapperSelector;
    }
  }

  public getlabelSelector(): string {

    if (this.labelSelector === false) {
      return '';
    }

    if (this.labelSelector) {
      return this.labelSelector;

    } else if (this._formDirective?.labelSelector) {
      return this._formDirective.labelSelector;
    }
  }

  public getWrapperElement() {
    const wrapper = this._getWrapper(this._elementRef.nativeElement);

    if (wrapper) {
      return wrapper;
    }

    return this._elementRef.nativeElement;
  }

  /*
    <mat-form-field class="mat-form-field">  <-- Field Wrapper Class. Look for parents from the native element with the matching wrapperSelector. If not found defaults to native element.
      <input>
      <div class="fs-form-message"> <-- Message Selector. Look for the element with class .fs-form-message or messageSelector
        <div class="fs-form-message"></div>
        <div class="fs-form-hint"></div> <-- Hint Selector. Look for the element with class .fs-form-hint or hintSelector
      </div>
    </mat-form-field>
  */

  private get _shouldErrorBeRendered() {
    return this._ngControl.invalid
      && (this._ngControl.dirty || this._formDirective?.ngForm?.submitted);
  }

  public render() {
    if (this._ngControl) {
      const renderer = this._renderer2;
      const wrapper = this.getWrapperElement();
      const error = this._ngControl.dirty ? this._getError(this._ngControl) : null;
      // The field keeps showing another control's message, so it stays invalid and its hint stays hidden
      const otherMessage = this._isOtherControlMessage(wrapper.querySelector('.fs-form-error'));

      if (this._shouldErrorBeRendered && error) {
        wrapper.classList.add('ng-invalid', 'ng-dirty');
      } else if (!otherMessage) {
        wrapper.classList.remove('ng-invalid');
      }

      if (!this.getMessageSelector()) {
        return;
      }

      const messageWrapper = wrapper.querySelector(this.getMessageSelector());
   
      if (!messageWrapper) {
        return console
          .warn(`Failed to locate ${  this.getMessageSelector()}`, this._elementRef.nativeElement);
      }

      renderer.addClass(messageWrapper, 'fs-form-message');

      if (this.appendMessageClass) {
        renderer.addClass(messageWrapper, this.appendMessageClass);
      }

      this._renderHint(error || otherMessage, messageWrapper);
      this._renderError(wrapper, messageWrapper, error);
    }
  }

  protected _renderHint(error, messageWrapper) {
    const hints = [
      ...messageWrapper.querySelectorAll('.mat-mdc-form-field-hint'),
    ];

    const hintWrapper: HTMLElement = this.getHintWrapper();
    if (hintWrapper) {
      hintWrapper.classList.add('fs-form-hint-wrapper');
    }

    hints.forEach((hint) => {
      this._renderer2.setStyle(hint, 'display', error ? 'none' : 'block');

      if (this.appendHintClass) {
        this._renderer2.addClass(hint, 'fs-form-hint');
        if(this.appendHintClass) {
          this._renderer2.addClass(hint, this.appendHintClass);
        }
      }
    });
  }

  protected _renderError(wrapper, messageWrapper, error) {
    const shown = this._shouldErrorBeRendered && error;
    let errorWrapper = wrapper.querySelector('.fs-form-error');

    // Another control's message stays unless this control has its own to show in its place
    if (errorWrapper && (shown || !this._isOtherControlMessage(errorWrapper))) {
      errorWrapper.remove();
    }

    if (!shown) {
      return;
    }

    errorWrapper = this._renderer2.createElement('div');
    this._renderer2.addClass(errorWrapper, 'fs-form-error');
    this._renderer2.addClass(errorWrapper, `fs-form-error-${error.name}`);

    if(this.appendErrorClass) {
      this._renderer2.addClass(errorWrapper, this.appendErrorClass);
      this._renderer2.addClass(errorWrapper, `${this.appendErrorClass}-${error.name}`);
    }
    
    const errorText = this._renderer2.createText(error.message);

    this._renderer2.appendChild(errorWrapper, errorText);
    messageOwners.set(errorWrapper, this._elementRef.nativeElement);

    const hintWrapper: HTMLElement = messageWrapper.querySelector(this.getHintWrapperSelector());
    if (hintWrapper) {
      hintWrapper.prepend(errorWrapper);
    }
  }

  protected _subscribeToStatusChagnes():void {
    // Registration is deferred to a microtask by NgForm.addControl(), so wait
    // for it to settle before binding — otherwise we subscribe to the control
    // that is about to be replaced.
    resolvedPromise
      .then(() => this._bindStatusChanges());
  }

  /**
   * Whether this directive renders messages for the control. Asked once NgForm has registered
   * the control, which is when its validators, its own NG_VALIDATORS included, are in place.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected _shouldBind(control: AbstractControl): boolean {
    return true;
  }

  private _bindStatusChanges(): void {
    const control = this._control;

    if (!control || control === this._boundControl || !this._shouldBind(control)) {
      return;
    }

    this._boundControl = control;
    this._statusChanges$.next();

    control.statusChanges
      .pipe(
        takeUntil(this._statusChanges$),
        takeUntil(this._destroy$),
      )
      .subscribe(() => {
        // The control can still be swapped out from under us (a sibling with
        // the same name registering later), so re-bind before rendering.
        if (this._control !== this._boundControl) {
          this._bindStatusChanges();
        }

        this.render();
      });

    this.render();
  }

  protected _getWrapper(node, count = 0) {
    if (!node || count > 10) {
      return null;
    }

    if (node.parentNode && node.parentNode.querySelector(this.getWrapperSelector())) {
      return node;
    }

    return this._getWrapper(node.parentNode, ++count);
  }

  protected _parseErrorMessage(message, args): string {
    values(args)
      .forEach((name) => {
        message = message.replace(/\$\(\d\)/, name);
      });

    return message;
  }

  protected _getError(controlRef): { name: string, message: string } {

    const name = keys(controlRef.control.errors)[0];

    if (!name) {
      return null;
    }

    let message = controlRef.control.errors[name];

    if (this._validateMessages[name]) {
      message = this._parseErrorMessage(this._validateMessages[name], message);
    }

    return { name: name, message: message };
  }

  private _setupValidators(): void {
    const control = this._control;

    if (this.validate) {
      const validators = control.validator
        ? [control.validator, this.validate.bind(this)]
        : this.validate.bind(this);

      control.setValidators(validators);
    }

    if (this.validateAsync) {
      const asyncValidators = control.asyncValidator
        ? [control.asyncValidator, this.validateAsync.bind(this)]
        : this.validateAsync.bind(this);

      control.setAsyncValidators(asyncValidators);
    }

    control.updateValueAndValidity();
  }

  // Whether a message in the field was drawn for another control still on the page; one
  // whose control has gone (an input swapped for another) belongs to nobody and is cleared
  private _isOtherControlMessage(message: Element | null): boolean {
    const owner = message ? messageOwners.get(message) : null;

    return !!owner && owner !== this._elementRef.nativeElement && owner.isConnected;
  }

}
