import { Component, computed, effect, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { FileInfo, FileKind, RecentItem } from '../../../../shared/contracts';
import { api, device, mobile } from '../../state/api';
import { ago, bytes, plural } from '../../state/format';
import { Handoff, SettingsStore, Toasts } from '../../state/stores';
import { TOOLS, hasOwnPage, toolById, toolLink, type Tool } from '../../state/tools';
import { DropTarget, Icon, sortFiles, whySkipped } from '../../ui/controls';

const QUICK = mobile ? ['images-to-pdf', 'sign', 'annotate', 'editor', 'merge', 'compress', 'edit-logo', 'qr-code'] : ['images-to-pdf', 'office-to-pdf', 'annotate', 'sign', 'editor', 'merge', 'compress', 'remove-background', 'edit-logo', 'qr-code'];
const SUGGEST: Record<FileKind, string[]> = {
  pdf: ['annotate', 'sign', 'editor', 'merge', 'compress', 'split', 'pdf-to-docx', 'pdf-to-images', 'watermark', 'protect'], image: ['images-to-pdf', 'remove-background', 'edit-logo'], drawing: ['edit-logo'], office: ['office-to-pdf'], unsupported: [],
};

@Component({ selector: 'app-home', imports: [RouterLink, Icon, DropTarget], templateUrl: './home.html', styleUrls: ['../page.scss', './home.scss'] })
export class Home {
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  readonly handoff = inject(Handoff);
  readonly settings = inject(SettingsStore);
  readonly mobile = mobile; readonly device = device;
  readonly quick = QUICK.map((id) => toolById(id)!);
  readonly link = toolLink;
  readonly toolById = toolById;
  readonly bytes = bytes;
  readonly ago = ago;
  readonly files = computed(() => sortFiles(this.handoff.files(), []).good);
  readonly summary = computed(() => { const f = this.files(); return f.length === 1 ? f[0].name : plural(f.length, 'file'); });
  readonly suggestions = computed(() => {
    const kinds = [...new Set(this.files().map((f) => f.kind))];
    return [...new Set(kinds.flatMap((k) => SUGGEST[k]))].flatMap((id) => toolById(id) ?? []).filter((t) => !(t.id === 'merge' && this.files().filter((f) => f.kind === 'pdf').length < 2) && !(hasOwnPage(t) && this.files().filter((f) => f.kind === 'pdf').length > 1));
  });
  readonly recents = computed(() => (this.settings.value().showRecents ? this.settings.recents().slice(0, 6) : []));

  constructor() {
    // Files come from the button or from another app, and some of them may be of no use here.
    effect(() => { const { good, rejected } = sortFiles(this.handoff.files(), []); if (rejected.length) { this.handoff.files.set(good); this.toasts.show('bad', whySkipped(rejected)); } });
  }
  receive(files: FileInfo[]): void { this.handoff.files.set(files); }
  async browse(): Promise<void> { const f = await api.pickFiles(['pdf', 'image', 'office', 'drawing'], true); if (f.length) this.receive(f); }
  use(tool: Tool): void {
    this.handoff.files.set(this.files().filter((f) => tool.accepts.includes(f.kind)));
    void this.router.navigateByUrl(toolLink(tool));
  }
  clear(): void { this.handoff.files.set([]); }
  async open(r: RecentItem): Promise<void> { const error = await api.openPath(r.path); if (error) this.toasts.show('bad', error); }
  reveal(r: RecentItem): void { void api.showInFolder(r.path); }
  title(r: RecentItem): string { return TOOLS.find((t) => t.id === r.operation)?.title ?? 'Page editor'; }
  icon(r: RecentItem) { return TOOLS.find((t) => t.id === r.operation)?.icon ?? 'grid'; }
}
