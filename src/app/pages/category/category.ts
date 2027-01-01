import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TOOLS, toolLink } from '../../state/tools';
import { Icon } from '../../ui/controls';

const TEXT: Record<string, [string, string]> = {
  convert: ['Convert', 'Move between PDF, images, Office documents and plain text.'],
  organize: ['Organize PDF', 'Arrange pages and documents exactly the way you want them.'],
  tools: ['More tools', 'Stamp, label and protect PDFs, edit logos, and make QR codes.'],
};
@Component({
  selector: 'app-category', imports: [RouterLink, Icon],
  template: `<div class="page"><h1>{{ text()[0] }}</h1><p class="lead">{{ text()[1] }}</p>
    <div class="tiles">@for (t of tools(); track t.id) {
      <a class="card tool-card" [class.wide]="t.id === 'editor'" [routerLink]="link(t)"><span class="tile"><app-icon [name]="t.icon" /></span>
        <div><h3>{{ t.title }}</h3><p>{{ t.text }}</p>@if (t.category === 'convert' && t.formats !== 'PDF') { <small>{{ t.formats }}</small> }</div></a>
    }</div></div>`,
  styleUrl: '../page.scss',
  styles: `.tiles { margin-top: 24px; } small { display: block; margin-top: 8px; font-size: 11px; line-height: 14px; color: var(--text-3); letter-spacing: .02em; }
    @media (max-width: 840px), (max-height: 480px) { .tiles { margin-top: 16px; } } .wide { grid-column: 1 / -1; padding: 24px; background: radial-gradient(70% 160% at 100% 0, #8b5cf024, transparent 70%), radial-gradient(60% 160% at 0 100%, #4fa6f71f, transparent 70%), var(--card); .tile { width: 52px; height: 52px; color: #fff; background: var(--brand); } h3 { font-size: 18px; line-height: 26px; } p { font-size: 14px; } }`,
})
export class CategoryPage {
  readonly category = input.required<string>();
  readonly text = computed(() => TEXT[this.category()] ?? ['Tools', '']);
  readonly tools = computed(() => TOOLS.filter((t) => t.category === this.category()));
  readonly link = toolLink;
}
