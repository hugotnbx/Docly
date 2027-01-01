import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { openLogo } from '../../electron/engine/operations/edit-logo';
import { expectError, workspace } from '../helpers';
// Only on the desktop. On Android the page draws such files, which the phone tests check.
const ws = workspace();
it('an SVG from another program is separated too, without loading what it points to', async () => {
  const file = path.join(ws.dir, 'other.svg'); await writeFile(file, '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40"><style>.a{fill:#1d4ed8}</style><g transform="translate(5 5)"><rect class="a" width="20" height="20"/><circle cx="40" cy="10" r="8" fill="#dc2626"/></g><image href="file:///C:/Windows/win.ini" width="5" height="5"/><script>throw 1</script></svg>');
  const logo = await openLogo(file, 3); expect(logo.width).toBe(1600); expect(logo.items.map((i) => (i.fill.kind === 'solid' ? i.fill.color : i.fill.kind)).sort()).toEqual(['#1d4ed8', '#dc2626']);
  // A height that is no whole number of pixels leaves half see-through lines at the top and bottom.
  await writeFile(file, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400"><rect width="600" height="400" fill="#ffffff"/><circle cx="150" cy="200" r="110" fill="#1d4ed8"/></svg>'); expect((await openLogo(file, 3)).items.map((i) => i.name)).toEqual(['Background', 'Shape 1']);
  await writeFile(file, '<svg xmlns="http://www.w3.org/2000/svg"><rect</svg>'); await expectError(openLogo(file, 3), 'corrupted');
});
