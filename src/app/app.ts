import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { api, mobile } from './state/api';
import { Handoff, JobsStore, SettingsStore, Toasts } from './state/stores';
import { toolById } from './state/tools';
import { Icon } from './ui/controls';
import type { IconName } from './ui/icons';

interface NavItem { label: string; link: string; icon: IconName; key: string }

@Component({ selector: 'app-root', imports: [RouterOutlet, RouterLink, Icon], templateUrl: './app.html', styleUrl: './app.scss' })
export class App {
  private readonly router = inject(Router);
  private readonly handoff = inject(Handoff);
  readonly jobs = inject(JobsStore);
  readonly toasts = inject(Toasts);
  readonly ready = signal(false);
  readonly nav = ([
    { label: 'Home', link: '/', icon: 'home', key: 'home' },
    { label: 'Convert', link: '/category/convert', icon: 'convert', key: 'convert' },
    { label: mobile ? 'Organize' : 'Organize PDF', link: '/category/organize', icon: 'organize', key: 'organize' },
    { label: 'Annotate', link: '/annotate', icon: 'pen', key: 'annotate' },
    { label: 'Sign', link: '/sign', icon: 'signature', key: 'sign' },
    { label: 'Optimize', link: '/tool/compress', icon: 'optimize', key: 'optimize' },
    { label: mobile ? 'More' : 'More tools', link: '/category/tools', icon: 'tools', key: 'tools' },
  ] satisfies NavItem[]).filter((n) => !(mobile && n.key === 'optimize'));
  private readonly url = toSignal(inject(Router).events.pipe(filter((e) => e instanceof NavigationEnd), map((e) => e.urlAfterRedirects)), { initialValue: '/' });
  /** Tools highlight the section they belong to. */
  readonly section = computed(() => {
    const [, a, b] = this.url().split('?')[0].split('/');
    if (!a) return 'home';
    if (a === 'editor') return 'organize';
    if (a === 'qr-code' || a === 'remove-background' || a === 'edit-logo') return 'tools';
    if (a === 'tool') return toolById(b)?.category ?? '';
    return a === 'category' ? b : a;
  });
  readonly activeCount = computed(() => this.jobs.active().length);

  constructor() {
    void inject(SettingsStore).ready.finally(() => this.ready.set(true));
    api.onOpenFiles((files) => { this.handoff.files.set(files); void this.router.navigateByUrl('/'); });
  }
  // A file dropped outside a drop area must not replace the interface.
  @HostListener('window:dragover', ['$event']) over(e: DragEvent): void { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } }
  @HostListener('window:drop', ['$event']) drop(e: DragEvent): void { e.preventDefault(); }
}
