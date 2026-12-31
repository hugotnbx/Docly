import { Component, computed, input, output } from '@angular/core';
import { api } from '../../state/api';
import { nameOf } from '../../state/format';
import type { ToolState } from '../../state/tool-state';
import { Icon, PasswordField, Segmented, Slider, Switch } from '../../ui/controls';

@Component({ selector: 'app-tool-options', imports: [Segmented, Slider, Switch, Icon, PasswordField], templateUrl: './tool-options.html', styles: `
  :host { display: contents; } .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .row { display: flex; gap: 8px; align-items: center; } .row .input { flex: 1; min-width: 0; }
  .levels { display: grid; gap: 8px; } .level { display: grid; grid-template-columns: 1fr auto; gap: 0 8px; padding: 10px 12px; text-align: left; border: 1px solid var(--line-strong); border-radius: var(--r); background: var(--field); transition: border-color .12s, background .12s; }
  .level small { grid-column: 1 / -1; font-size: 12px; line-height: 16px; color: var(--text-2); } .level:hover { border-color: var(--text-3); } .level.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: var(--accent-softer); } .level app-icon { color: var(--accent-text); }
  .anchors { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; padding: 6px; width: 108px; height: 132px; border: 1px solid var(--line-strong); border-radius: var(--r); background: var(--sunken); }
  .anchors button { border: 0; border-radius: 4px; background: var(--press); } .anchors button:hover:not(:disabled) { background: var(--line-strong); } .anchors button.on { background: var(--accent); } .anchors button:disabled { opacity: 0; }` })
export class ToolOptions {
  readonly tool = input.required<string>();
  readonly state = input.required<ToolState>();
  readonly canPick = input(false);
  readonly pick = output<void>();
  readonly o = computed(() => this.state().options());
  readonly name = nameOf;
  readonly levels = [
    { id: 'light', title: 'High quality', text: 'Slightly smaller. Best for printing.' }, { id: 'balanced', title: 'Balanced', text: 'Good quality at a much smaller size.' }, { id: 'strong', title: 'Smallest file', text: 'Photos lose detail. Best for email.' },
  ];
  readonly anchors = ['top-left', 'top-center', 'top-right', 'middle-left', 'center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'];
  readonly formats = [['{n}', '1'], ['{n} / {total}', '1 / 12'], ['Page {n}', 'Page 1'], ['Page {n} of {total}', 'Page 1 of 12'], ['- {n} -', '- 1 -']];
  readonly hasSheets = computed(() => { const i = this.state().items(); return !i.length || i.some((x) => /\.(xlsx?|ods|csv)$/i.test(x.file.name)); });
  readonly hasGif = computed(() => this.state().items().some((x) => /\.gif$/i.test(x.file.name)));
  set(patch: Record<string, unknown>): void { this.state().set(patch); }
  value(key: string, v: string): void { this.set({ values: { ...this.o()['values'], [key]: v } }); }
  part(which: 'header' | 'footer', i: number, v: string): void { const l = [...this.o()[which]]; l[i] = v; this.set({ [which]: l }); }
  range(i: number, v: string): void { const l = [...this.o()['ranges']]; l[i] = v; this.set({ ranges: l }); }
  addRange(): void { this.set({ ranges: [...this.o()['ranges'], ''] }); }
  dropRange(i: number): void { this.set({ ranges: this.o()['ranges'].filter((_: string, n: number) => n !== i) }); }
  anchorOff(a: string): boolean { return a.startsWith('middle') || (a === 'center' && this.tool() === 'page-numbers'); }
  async image(): Promise<void> { const [f] = await api.pickFiles(['image'], false); if (f && !f.error) this.set({ imagePath: f.path }); }
  pct(v: number): number { return Math.round(v * 100); }
  clampInt(v: string, min: number, max: number): number { return Math.min(max, Math.max(min, Math.round(Number(v) || min))); }
}
