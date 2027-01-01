import { Injectable, computed, effect, inject, signal } from '@angular/core';
import type { BrushStroke, FileInfo, Job, JobRequest, ModelInfo, RemoveBackgroundOptions } from '../../../../shared/contracts';
import { api } from '../../state/api';
import { pathKey } from '../../state/format';
import { JobsStore, Unsaved } from '../../state/stores';

/** `undone` can be painted again. `kept`: the strokes that were there when the photo was last saved. */
export interface Photo { uid: number; file: FileInfo; strokes: BrushStroke[]; undone: BrushStroke[]; kept: BrushStroke[] }
type Look = Omit<RemoveBackgroundOptions, 'strokes'>;

/** The photos being worked on. They stay while the user visits other pages. */
@Injectable({ providedIn: 'root' })
export class CutoutState {
  private readonly jobs = inject(JobsStore);
  private next = 1;
  readonly model = signal<ModelInfo | undefined>(undefined);
  readonly photos = signal<Photo[]>([]);
  readonly selected = signal<number | undefined>(undefined);
  readonly current = computed(() => this.photos().find((p) => p.uid === this.selected()));
  readonly look = signal<Look>({ background: 'none', color: '#ffffff', imagePath: '', format: 'png', crop: false });
  /** JPG cannot be transparent. */
  readonly format = computed(() => (this.look().format === 'jpg' && this.look().background === 'none' ? 'png' : this.look().format));

  constructor() {
    api.onModel((m) => this.model.set(m));
    void api.modelInfo().then((m) => this.model.set(m));
    const unsaved = inject(Unsaved);
    effect(() => unsaved.set('remove-background', this.photos().find((p) => p.strokes !== p.kept && p.strokes.length)?.file.name ?? ''));
  }
  add(files: FileInfo[]): void {
    const known = new Set(this.photos().map((p) => pathKey(p.file.path))), fresh = files.filter((f) => !f.error && f.kind === 'image' && !known.has(pathKey(f.path)) && known.add(pathKey(f.path)));
    const none: BrushStroke[] = [], list = fresh.map((file): Photo => ({ uid: this.next++, file, strokes: none, undone: [], kept: none }));
    this.photos.update((p) => [...p, ...list]);
    const show = list[0]?.uid ?? this.photos().find((p) => files.some((f) => pathKey(f.path) === pathKey(p.file.path)))?.uid;
    if (show) this.selected.set(show);
  }
  remove(uid: number): void {
    const at = this.photos().findIndex((p) => p.uid === uid), rest = this.photos().filter((p) => p.uid !== uid);
    this.photos.set(rest);
    if (this.selected() === uid) this.selected.set(rest[Math.min(at, rest.length - 1)]?.uid);
  }
  clear(): void { this.photos.set([]); this.selected.set(undefined); }

  private change(uid: number, f: (p: Photo) => Partial<Photo>): void { this.photos.update((l) => l.map((p) => (p.uid === uid ? { ...p, ...f(p) } : p))); }
  paint(stroke: BrushStroke): void { this.change(this.selected()!, (p) => ({ strokes: [...p.strokes, stroke], undone: [] })); }
  undo(): void { this.change(this.selected()!, (p) => (p.strokes.length ? { strokes: p.strokes.slice(0, -1), undone: [...p.undone, p.strokes.at(-1)!] } : {})); }
  redo(): void { this.change(this.selected()!, (p) => (p.undone.length ? { strokes: [...p.strokes, p.undone.at(-1)!], undone: p.undone.slice(0, -1) } : {})); }

  /** Saves photos as new files. `outputFile` is the place chosen for a single one. */
  async save(photos: Photo[], outputFile?: string): Promise<Job[]> {
    const jobs = await this.jobs.runAll(photos.map((p): JobRequest => ({ operation: 'remove-background', inputs: [{ path: p.file.path }], options: { ...this.look(), format: this.format(), strokes: p.strokes }, outputFile })));
    jobs.forEach((j, i) => { if (j.status === 'done') this.change(photos[i].uid, () => ({ kept: photos[i].strokes })); });
    return jobs;
  }
}
