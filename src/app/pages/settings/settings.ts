import { Component, DestroyRef, inject, signal } from '@angular/core';
import type { AppInfo, ModelInfo, Settings } from '../../../../shared/contracts';
import { api, device, mobile } from '../../state/api';
import { bytes } from '../../state/format';
import { SettingsStore, Toasts } from '../../state/stores';
import { Icon, Segmented, Slider, Switch } from '../../ui/controls';

@Component({
  selector: 'app-settings', imports: [Icon, Segmented, Slider, Switch], templateUrl: './settings.html', styleUrl: '../page.scss',
  styles: `.page { max-width: 820px; } h2 { margin: 28px 0 10px; } .group { > * { padding: 14px 18px; } > * + * { border-top: 1px solid var(--line); } } .row { display: flex; align-items: center; gap: 20px; > div:first-child { flex: 1; min-width: 0; } } .row p { font-size: 12px; line-height: 16px; color: var(--text-2); margin-top: 2px; } .ctl { flex: none; width: 290px; } app-switch { display: block; }
    @media (max-width: 840px), (max-height: 480px) { .row:has(.ctl) { flex-wrap: wrap; gap: 10px; > div:first-child { flex: 1 0 100%; } } .ctl { width: 100%; } .about { flex-wrap: wrap; gap: 12px; } } .about { display: flex; align-items: center; gap: 20px; h3 { font-size: 18px; line-height: 26px; } .grow { flex: 1; } }`,
})
export class SettingsPage {
  readonly store = inject(SettingsStore);
  private readonly toasts = inject(Toasts);
  readonly s = this.store.value;
  readonly info = signal<AppInfo | undefined>(undefined);
  readonly model = signal<ModelInfo | undefined>(undefined);
  readonly mobile = mobile; readonly device = device;
  readonly bytes = bytes; readonly api = api;
  constructor() { void this.load(); inject(DestroyRef).onDestroy(api.onModel((m) => this.model.set(m))); void api.modelInfo().then((m) => this.model.set(m)); }
  private async load(): Promise<void> { this.info.set(await api.appInfo()); }
  set(patch: Partial<Settings>): void { void this.store.patch(patch); }
  async folder(): Promise<void> { const f = await api.pickFolder(); if (f) this.set({ outputMode: 'folder', outputFolder: f }); }
  mode(m: Settings['outputMode']): void { if (m === 'folder' && !this.s().outputFolder) void this.folder(); else this.set({ outputMode: m }); }
  async removeModel(): Promise<void> { const m = await api.removeModel(); this.model.set(m); if (m.status === 'missing') this.toasts.show('ok', `${bytes(m.size)} freed`); }
  async clear(): Promise<void> { const n = await api.clearTemp(); this.toasts.show('ok', n ? `${bytes(n)} freed` : 'No temporary files to remove'); await this.load(); }
}
