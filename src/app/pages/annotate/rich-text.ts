import { Component, ElementRef, HostListener, effect, input, output, signal, untracked, viewChild } from '@angular/core';
import type { TextRun, TextStyle } from '../../../../shared/contracts';
import { LINE_HEIGHT } from '../../../../shared/annotation-shapes';
import { family } from './fonts';
import { replace, restyle, slice, styleAt, textOf } from './runs';

type Range2 = [anchor: number, focus: number];
interface Step { runs: TextRun[]; at: Range2 }

/**
 * Text editor in which any part of the text can have its own style.
 * The runs are the truth: every edit changes them, and the page is drawn again from them.
 */
@Component({
  selector: 'app-rich-text',
  template: `<div #root class="text-editor" contenteditable="plaintext-only" role="textbox" aria-multiline="true" aria-label="Text" spellcheck="false"
    (beforeinput)="before($event)" (compositionstart)="composing = true" (compositionend)="composed()" (keydown)="key($event)" (copy)="copy($event)" (cut)="copy($event, true)" (paste)="paste($event)" (drop)="$event.preventDefault()" (dragstart)="$event.preventDefault()" (focus)="focused(true)" (blur)="focused(false)"></div>`,
  // Without a font size of its own, the box adds no height to lines of small text.
  styles: `.text-editor { min-width: 2px; font-size: 0; line-height: 0; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; cursor: text; font-kerning: none; font-variant-ligatures: none; text-rendering: geometricPrecision; outline: 1.5px dashed var(--accent); outline-offset: 3px; border-radius: 0; }`,
})
export class RichText {
  readonly scale = input.required<number>();
  readonly changed = output<TextRun[]>();
  readonly finished = output<'commit' | 'save'>();
  /** Style of the selection, or of the next letter typed. */
  readonly style = signal<TextStyle | undefined>(undefined);
  private readonly root = viewChild.required<ElementRef<HTMLElement>>('root');
  private runs: TextRun[] = [];
  private at: Range2 = [0, 0];
  private typing?: TextStyle;
  private undoStack: (Step & { typed: boolean })[] = [];
  private redoStack: Step[] = [];

  constructor() { effect(() => { this.scale(); untracked(() => { if (this.runs.length) this.draw(document.activeElement === this.root().nativeElement); }); }); }
  private get el(): HTMLElement { return this.root().nativeElement; }

  /** Starts editing with the caret at a point of the screen, or at the end. */
  begin(runs: TextRun[], x?: number, y?: number): void {
    this.runs = runs; this.undoStack = []; this.redoStack = []; this.typing = undefined;
    const end = textOf(runs).length;
    this.at = [end, end]; this.draw(true);
    if (x !== undefined && y !== undefined) { const p = this.pointAt(x, y); if (p !== undefined) this.select(p, p); }
  }
  /** Follows a drag that began outside the browser's own selection handling. */
  extendTo(x: number, y: number): void { const p = this.pointAt(x, y); if (p !== undefined) this.select(this.at[0], p); }
  selectWord(): void { const s = getSelection()!; s.modify('move', 'backward', 'word'); s.modify('extend', 'forward', 'word'); }
  private pointAt(x: number, y: number): number | undefined {
    const box = this.el.getBoundingClientRect();
    const r = document.caretRangeFromPoint(Math.min(box.right - 1, Math.max(box.left + 1, x)), Math.min(box.bottom - 1, Math.max(box.top + 1, y)));
    return r && this.el.contains(r.startContainer) ? this.offset(r.startContainer, r.startOffset) : undefined;
  }

  /** Styles the selected part. With only a caret, the next letters typed get the style. */
  apply(patch: Partial<TextStyle>, focus: boolean): void {
    this.sync();
    const [a, b] = this.range(), empty = !textOf(this.runs);
    if (a === b && !empty) { this.typing = { ...(this.typing ?? styleAt(this.runs, a)), ...patch }; this.style.set(this.typing); if (focus) this.draw(true); return; }
    this.remember(false);
    this.runs = empty ? [{ ...this.runs[0], ...patch }] : restyle(this.runs, a, b, patch);
    this.update(focus);
  }

  private range(): Range2 { const [a, b] = this.at; return a < b ? [a, b] : [b, a]; }
  private edit(from: number, to: number, text: string, typed = false, caret?: number): void {
    this.remember(typed && from === to, caret);
    this.runs = replace(this.runs, from, to, text, this.typing ?? styleAt(this.runs, from === to ? from : from + 1));
    this.typing = undefined; this.at = [from + text.length, from + text.length];
    this.update(true);
  }
  private remember(typed: boolean, caret?: number): void {
    // Letters typed in a row are undone together.
    if (!(typed && this.undoStack.at(-1)?.typed)) this.undoStack.push({ runs: this.runs, at: caret === undefined ? this.at : [caret, caret], typed });
    this.redoStack = [];
  }
  private step(from: Step[], to: Step[]): void {
    const s = from.pop();
    if (!s) return;
    to.push({ runs: this.runs, at: this.at, typed: false } as Step);
    this.runs = s.runs; this.at = s.at; this.typing = undefined; this.update(true);
  }
  private update(focus: boolean): void { this.draw(focus); this.changed.emit(this.runs); }

  private draw(focus: boolean): void {
    const spans = this.runs.map((r) => {
      const s = document.createElement('span'), k = this.scale();
      Object.assign(s.style, { fontFamily: `"${family(r.font)}"`, fontSize: `${r.size * k}px`, lineHeight: String(LINE_HEIGHT), fontWeight: r.bold ? '700' : '400', fontStyle: r.italic ? 'italic' : 'normal', color: r.color });
      if (r.text) s.append(r.text);
      return s;
    });
    // The browser shows an empty last line only when something follows it.
    if (/(^|\n)$/.test(textOf(this.runs))) spans.at(-1)!.append(document.createElement('br'));
    this.el.replaceChildren(...spans);
    if (focus) { this.el.focus({ preventScroll: true }); this.select(...this.at); } else this.mark();
    this.style.set(this.typing ?? styleAt(this.runs, this.range()[0] === this.range()[1] ? this.range()[0] : this.range()[0] + 1));
  }
  private select(anchor: number, focus: number): void { this.at = [anchor, focus]; getSelection()!.setBaseAndExtent(...this.locate(anchor), ...this.locate(focus)); }
  private offset(node: Node, offset: number): number { const r = document.createRange(); r.setStart(this.el, 0); r.setEnd(node, offset); return r.toString().length; }
  private locate(at: number): [Node, number] {
    const br = this.el.querySelector('br');
    if (br && at >= textOf(this.runs).length) return [br.parentNode!, [...br.parentNode!.childNodes].indexOf(br)];
    const walk = document.createTreeWalker(this.el, NodeFilter.SHOW_TEXT);
    let last: Node = this.el, n = 0;
    while (walk.nextNode()) { last = walk.currentNode; n = last.textContent!.length; if (at <= n) return [last, at]; at -= n; }
    return [last, last === this.el ? 0 : n];
  }
  /** Reads where the browser's selection is. Its event comes late, so every edit asks first: keys can follow each other faster. */
  @HostListener('document:selectionchange') sync(): void {
    const s = getSelection();
    if (document.activeElement !== this.el || !s?.anchorNode || !this.el.contains(s.anchorNode) || !this.el.contains(s.focusNode)) return;
    const next: Range2 = [this.offset(s.anchorNode, s.anchorOffset), this.offset(s.focusNode!, s.focusOffset)];
    if (next[0] === this.at[0] && next[1] === this.at[1]) return;
    this.at = next; this.typing = undefined;
    const [a, b] = this.range();
    this.style.set(styleAt(this.runs, a === b ? a : a + 1));
    if (this.undoStack.length) this.undoStack.at(-1)!.typed = false;
  }
  /** Keeps the selected part visible while a field in the toolbar has the keyboard. */
  focused(on: boolean): void { if (on) CSS.highlights.delete('docly-selection'); else this.mark(); }
  private mark(): void {
    const [a, b] = this.range();
    if (a === b) { CSS.highlights.delete('docly-selection'); return; }
    const r = document.createRange(); r.setStart(...this.locate(a)); r.setEnd(...this.locate(b));
    CSS.highlights.set('docly-selection', new Highlight(r));
  }

  before(e: InputEvent): void {
    if (e.isComposing || e.inputType === 'insertCompositionText') return; // Read back when the composition ends.
    e.preventDefault();
    this.sync();
    const [a, b] = this.range();
    if (e.inputType === 'insertText' || e.inputType === 'insertReplacementText') this.edit(a, b, e.data ?? e.dataTransfer?.getData('text/plain') ?? '', true);
    else if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') this.edit(a, b, '\n');
    else if (e.inputType.startsWith('delete')) {
      // With only a caret, the browser finds the letter, word or line to delete.
      if (a === b) getSelection()!.modify('extend', /Forward$/.test(e.inputType) ? 'forward' : 'backward', /Word/.test(e.inputType) ? 'word' : /Line/.test(e.inputType) ? 'lineboundary' : 'character');
      this.sync();
      const [from, to] = this.range();
      if (from !== to) this.edit(from, to, '', false, a);
    } else if (e.inputType === 'historyUndo') this.step(this.undoStack, this.redoStack);
    else if (e.inputType === 'historyRedo') this.step(this.redoStack, this.undoStack);
  }
  protected composing = false;
  /** Takes over a word that a screen keyboard is still building. */
  flush(): void { if (this.composing) this.composed(); }
  /** Accents and other characters built from several keys are written by the browser first. Screen keyboards do this for every word. */
  composed(): void {
    this.composing = false;
    const text = this.el.textContent ?? '', old = textOf(this.runs);
    let from = 0, tail = 0;
    while (from < Math.min(text.length, old.length) && text[from] === old[from]) from++;
    while (tail < Math.min(text.length, old.length) - from && text.at(-1 - tail) === old.at(-1 - tail)) tail++;
    this.edit(from, old.length - tail, text.slice(from, text.length - tail), true);
  }
  copy(e: ClipboardEvent, cut = false): void {
    e.preventDefault(); e.stopPropagation(); this.sync();
    const [a, b] = this.range();
    if (a === b) return;
    e.clipboardData!.setData('text/plain', textOf(slice(this.runs, a, b)));
    if (cut) this.edit(a, b, '');
  }
  paste(e: ClipboardEvent): void { e.preventDefault(); this.sync(); const text = e.clipboardData!.getData('text/plain').replace(/\r\n?/g, '\n'); if (text) this.edit(...this.range(), text); }
  key(e: KeyboardEvent): void {
    const k = e.key.toLowerCase(), run = (f: () => void) => { e.preventDefault(); f(); };
    e.stopPropagation();
    if (e.isComposing) return;
    if (k === 'escape' || (e.ctrlKey && k === 'enter')) run(() => this.finished.emit('commit'));
    else if (e.ctrlKey && k === 's') run(() => this.finished.emit('save'));
    else if (e.ctrlKey && k === 'b') run(() => this.apply({ bold: !this.style()!.bold }, true));
    else if (e.ctrlKey && k === 'i') run(() => this.apply({ italic: !this.style()!.italic }, true));
    else if (e.ctrlKey && k === 'z' && !e.shiftKey) run(() => this.step(this.undoStack, this.redoStack));
    else if (e.ctrlKey && (k === 'y' || k === 'z')) run(() => this.step(this.redoStack, this.undoStack));
  }
}
