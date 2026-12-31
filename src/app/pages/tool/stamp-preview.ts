import { Component, computed, input } from '@angular/core';
import type { PdfInfo } from '../../../../shared/contracts';
import { imageUrl, pageUrl, stem } from '../../state/format';

const MM = 72 / 25.4;
interface Mark { x: number; y: number; size: number; text: string; anchor: 'start' | 'middle' | 'end'; bold: boolean }

/** Live preview on the first page. Uses the same geometry as the engine (Arial matches the embedded font's widths). */
@Component({
  selector: 'app-stamp-preview',
  template: `<div class="card"><h3>Preview</h3><svg [attr.viewBox]="'0 0 ' + page().width + ' ' + page().height" [style.aspect-ratio]="page().width + '/' + page().height">
      <image [attr.href]="url()" [attr.width]="page().width" [attr.height]="page().height" />
      @for (m of stamps(); track $index) { <g [attr.transform]="'translate(' + m.cx + ' ' + m.cy + ') rotate(' + -options()['angle'] + ')'" [attr.opacity]="options()['opacity']">
        @if (options()['type'] === 'text') { <text text-anchor="middle" [attr.y]="m.size * 0.36" [attr.font-size]="m.size" font-weight="700" [attr.fill]="options()['color']">{{ options()['text'] }}</text> }
        @else if (options()['imagePath']) { <image [attr.href]="image()" [attr.x]="-m.w / 2" [attr.y]="-m.w / 2" [attr.width]="m.w" [attr.height]="m.w" /> }</g> }
      @for (t of marks(); track $index) { <text [attr.x]="t.x" [attr.y]="t.y" [attr.font-size]="t.size" [attr.text-anchor]="t.anchor" [attr.fill]="options()['color']">{{ t.text }}</text> }
    </svg></div>`,
  styles: `.card { padding: 14px 16px 18px; display: grid; justify-items: center; gap: 10px; } h3 { justify-self: start; } svg { max-width: 100%; width: auto; height: 380px; background: #fff; box-shadow: var(--shadow-2); font-family: Arial, 'Liberation Sans', sans-serif; }`,
})
export class StampPreview {
  readonly kind = input.required<string>();
  readonly pdf = input.required<PdfInfo>();
  readonly options = input.required<Record<string, any>>();
  private readonly index = computed(() => (this.kind() === 'page-numbers' && this.options()['skipFirst'] && this.pdf().pages.length > 1 ? 1 : 0));
  readonly page = computed(() => this.pdf().pages[this.index()]);
  readonly url = computed(() => pageUrl(this.pdf().docId, this.index(), 420));
  readonly image = computed(() => imageUrl(this.options()['imagePath'], 400));
  private static readonly ctx = document.createElement('canvas').getContext('2d')!;
  private width(text: string): number { StampPreview.ctx.font = 'bold 100px Arial'; return StampPreview.ctx.measureText(text || ' ').width / 100; }

  readonly stamps = computed(() => {
    if (this.kind() !== 'watermark') return [];
    const o = this.options(), p = this.page();
    const w = (p.width * o['scale']) / 100;
    const size = w / this.width(o['text']);
    const h = o['type'] === 'text' ? size * 0.72 : w;
    const a = (o['angle'] * Math.PI) / 180;
    const bw = Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)), bh = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a));
    if (o['position'] === 'tile') {
      const out = [], sx = Math.max(40, bw * 1.25), sy = Math.max(40, bh * 1.4);
      for (let y = sy / 2; y < p.height + sy; y += sy) for (let x = sx / 2; x < p.width + sx; x += sx) out.push({ cx: x, cy: p.height - y, size, w });
      return out;
    }
    const m = 10 * MM, pos: string = o['position'];
    return [{ size, w, cx: pos.endsWith('left') ? m + bw / 2 : pos.endsWith('right') ? p.width - m - bw / 2 : p.width / 2, cy: pos.startsWith('top') ? m + bh / 2 : pos.startsWith('bottom') ? p.height - m - bh / 2 : p.height / 2 }];
  });
  readonly marks = computed((): Mark[] => {
    const o = this.options(), p = this.page(), total = this.pdf().pages.length;
    const place = (pos: string, text: string): Mark => {
      const m = o['marginMm'] * MM, size = o['fontSize'];
      return { text, size, bold: false, anchor: pos.endsWith('left') ? 'start' : pos.endsWith('right') ? 'end' : 'middle', x: pos.endsWith('left') ? m : pos.endsWith('right') ? p.width - m : p.width / 2, y: pos.startsWith('top') ? m + size * 0.72 : p.height - m };
    };
    if (this.kind() === 'page-numbers') {
      const skip = o['skipFirst'] ? 1 : 0;
      return [place(o['position'], o['format'].replaceAll('{n}', String(this.index() - skip + o['startAt'])).replaceAll('{total}', String(total - skip + o['startAt'] - 1)))];
    }
    if (this.kind() === 'header-footer') {
      const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date());
      const fill = (t: string) => t.replaceAll('{page}', '1').replaceAll('{total}', String(total)).replaceAll('{date}', date).replaceAll('{file}', stem(this.pdf().path));
      return (['header', 'footer'] as const).flatMap((w) => ['left', 'center', 'right'].map((side, i) => place(`${w === 'header' ? 'top' : 'bottom'}-${side}`, fill(o[w][i])))).filter((m) => m.text.trim());
    }
    return [];
  });
}
