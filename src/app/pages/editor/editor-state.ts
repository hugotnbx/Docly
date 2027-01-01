import { Injectable, computed, effect, inject, signal } from '@angular/core';
import type { InputFile, JobError, PageRef, PdfInfo, Rotation } from '../../../../shared/contracts';
import { api, compact } from '../../state/api';
import { JobsStore, Unsaved } from '../../state/stores';

export interface EditorPage { uid: number; source: number; index: number; rotate: Rotation; width: number; height: number; blank: boolean }
interface Source { info: PdfInfo; password?: string }
interface Snapshot { pages: EditorPage[]; label: string }

/** The document being arranged. Nothing touches the disk until the user saves. */
@Injectable({ providedIn: 'root' })
export class EditorState {
  private readonly jobs = inject(JobsStore);
  private next = 1;
  readonly sources = signal<Source[]>([]);
  readonly pages = signal<EditorPage[]>([]);
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly zoom = signal(compact() ? 116 : 168);
  private readonly undoStack = signal<Snapshot[]>([]);
  private readonly redoStack = signal<Snapshot[]>([]);
  private readonly saved = signal<EditorPage[]>([]);
  readonly undoLabel = computed(() => this.undoStack().at(-1)?.label);
  readonly redoLabel = computed(() => this.redoStack().at(-1)?.label);
  readonly dirty = computed(() => this.pages() !== this.saved());
  readonly main = computed(() => this.sources()[0]?.info);
  readonly selection = computed(() => this.pages().filter((p) => this.selected().has(p.uid)));
  private anchor?: number;

  constructor() { const unsaved = inject(Unsaved); effect(() => unsaved.set('editor', this.dirty() ? (this.main()?.name ?? '') : '')); }

  private toPages(source: number, info: PdfInfo, indexes = info.pages.map((_, i) => i)): EditorPage[] {
    return indexes.map((index) => ({ uid: this.next++, source, index, rotate: 0, blank: false, ...info.pages[index] }));
  }
  async open(path: string, password?: string): Promise<JobError | undefined> {
    const r = await api.openPdf(path, password);
    if (!r.ok) return r.error;
    this.sources.set([{ info: r.value, password }]);
    this.pages.set(this.toPages(0, r.value));
    this.saved.set(this.pages());
    this.undoStack.set([]); this.redoStack.set([]); this.selected.set(new Set()); this.anchor = undefined;
    return undefined;
  }
  close(): void { this.sources.set([]); this.pages.set([]); this.saved.set(this.pages()); this.undoStack.set([]); this.redoStack.set([]); this.selected.set(new Set()); }

  private change(label: string, pages: EditorPage[]): void {
    this.undoStack.update((s) => [...s.slice(-99), { pages: this.pages(), label }]);
    this.redoStack.set([]);
    this.pages.set(pages);
  }
  undo(): void { this.step(this.undoStack, this.redoStack); }
  redo(): void { this.step(this.redoStack, this.undoStack); }
  private step(from: typeof this.undoStack, to: typeof this.undoStack): void {
    const s = from().at(-1);
    if (!s) return;
    from.update((l) => l.slice(0, -1));
    to.update((l) => [...l, { pages: this.pages(), label: s.label }]);
    this.pages.set(s.pages);
    const alive = new Set(s.pages.map((p) => p.uid));
    this.selected.update((sel) => new Set([...sel].filter((u) => alive.has(u))));
  }

  select(uid: number, how: 'one' | 'toggle' | 'range'): void {
    if (how === 'range' && this.anchor !== undefined) {
      const l = this.pages(), a = l.findIndex((p) => p.uid === this.anchor), b = l.findIndex((p) => p.uid === uid);
      if (a >= 0) { this.selected.set(new Set(l.slice(Math.min(a, b), Math.max(a, b) + 1).map((p) => p.uid))); return; }
    }
    this.anchor = uid;
    if (how === 'toggle') this.selected.update((s) => { const n = new Set(s); if (!n.delete(uid)) n.add(uid); return n; });
    else this.selected.set(new Set([uid]));
  }
  selectAll(): void { this.selected.set(new Set(this.pages().map((p) => p.uid))); }
  selectNone(): void { this.selected.set(new Set()); }

  rotate(by: 90 | 270, uids = this.selected()): void {
    if (!uids.size) return;
    this.change('rotate', this.pages().map((p) => (uids.has(p.uid) ? { ...p, rotate: ((p.rotate + by) % 360) as Rotation } : p)));
  }
  remove(uids = this.selected()): boolean {
    const left = this.pages().filter((p) => !uids.has(p.uid));
    if (!left.length) return false;
    this.change('delete', left);
    this.selected.update((s) => new Set([...s].filter((u) => !uids.has(u))));
    return true;
  }
  duplicate(uids = this.selected()): void {
    if (uids.size) this.change('duplicate', this.pages().flatMap((p) => (uids.has(p.uid) ? [p, { ...p, uid: this.next++ }] : [p])));
  }
  /** Moves the pages in front of position `to`, keeping their order. */
  move(uids: ReadonlySet<number>, to: number): void {
    const l = this.pages(), moving = l.filter((p) => uids.has(p.uid));
    const result = [...l.slice(0, to).filter((p) => !uids.has(p.uid)), ...moving, ...l.slice(to).filter((p) => !uids.has(p.uid))];
    if (result.some((p, i) => p !== l[i])) this.change('move', result);
  }
  /** Position after the last selected page, or the end. */
  private insertAt(): number { const i = this.pages().findLastIndex((p) => this.selected().has(p.uid)); return i < 0 ? this.pages().length : i + 1; }
  insertBlank(): void {
    const at = this.insertAt(), near = this.pages()[at - 1] ?? this.pages()[0];
    const turned = near && !near.blank && near.rotate % 180 !== 0;
    const page: EditorPage = { uid: this.next++, source: -1, index: 0, rotate: 0, blank: true, width: near ? (turned ? near.height : near.width) : 595, height: near ? (turned ? near.width : near.height) : 842 };
    this.change('insert', this.pages().toSpliced(at, 0, page));
    this.selected.set(new Set([page.uid]));
  }
  addSource(info: PdfInfo, password?: string): number { this.sources.update((s) => [...s, { info, password }]); return this.sources().length - 1; }
  insertPages(source: number, indexes: number[], replace: boolean): void {
    const fresh = this.toPages(source, this.sources()[source].info, indexes);
    if (replace) {
      const first = this.pages().findIndex((p) => this.selected().has(p.uid));
      const rest = this.pages().filter((p) => !this.selected().has(p.uid));
      this.change('replace', rest.toSpliced(first, 0, ...fresh));
    } else this.change('insert', this.pages().toSpliced(this.insertAt(), 0, ...fresh));
    this.selected.set(new Set(fresh.map((p) => p.uid)));
  }

  async write(target: string, pages: EditorPage[]): Promise<JobError | undefined> {
    const used = [...new Set(pages.filter((p) => !p.blank).map((p) => p.source))];
    const inputs: InputFile[] = (used.length ? used : [0]).map((s) => ({ path: this.sources()[s].info.path, password: this.sources()[s].password }));
    const refs = pages.map((p): PageRef => (p.blank
      ? { kind: 'blank', ...(p.rotate % 180 ? { width: p.height, height: p.width } : { width: p.width, height: p.height }) }
      : { kind: 'page', source: used.indexOf(p.source), page: p.index + 1, rotate: p.rotate }));
    const job = await this.jobs.run({ operation: 'assemble', inputs, options: { pages: refs }, outputFile: target });
    if (job.status === 'done') return undefined;
    return job.error ?? { code: 'cancelled', message: 'Saving was cancelled.' };
  }
  markSaved(): void { this.saved.set(this.pages()); }
}
