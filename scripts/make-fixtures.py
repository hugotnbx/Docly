"""Development only: creates the sample files in tests/fixtures. Needs Pillow, pillow-heif, python-docx, openpyxl and python-pptx. Usage: python make-fixtures.py <folder>"""
import math, os, sys
from PIL import Image, ImageDraw
import pillow_heif, docx, openpyxl, pptx
from docx.shared import Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from openpyxl.styles import Font, PatternFill
from pptx.util import Inches
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
p = lambda n: os.path.join(out, n)

# Quadrants: red top-left, green top-right, blue bottom-left, yellow bottom-right.
def quad(w, h):
    im = Image.new('RGB', (w, h)); d = ImageDraw.Draw(im)
    for c, x, y in (((220,30,30),0,0),((30,180,60),1,0),((30,60,220),0,1),((240,210,40),1,1)):
        d.rectangle([x*w//2, y*h//2, (x+1)*w//2, (y+1)*h//2], fill=c)
    return im
q = quad(640, 400)
q.save(p('quad.jpg'), quality=92); q.save(p('quad.png')); q.save(p('quad.webp'), quality=90); q.save(p('quad.bmp'))
pillow_heif.register_heif_opener(); q.save(p('quad.heic'), quality=90)
quad(400, 640).save(p('portrait.jpg'), quality=92)
ex = Image.Exif(); ex[0x0112] = 6; q.save(p('rotated-exif.jpg'), exif=ex, quality=92)
q.convert('CMYK').save(p('cmyk.jpg'), quality=92)
a = Image.new('RGBA', (300, 300), (0,0,0,0)); ImageDraw.Draw(a).ellipse([50,50,250,250], fill=(200,0,120,255)); a.save(p('alpha.png'))
fr = [Image.new('RGB', (120, 80), c) for c in ('red','lime','blue')]
fr[0].save(p('animated.gif'), save_all=True, append_images=fr[1:], duration=200)
fr[0].save(p('multipage.tiff'), save_all=True, append_images=fr[1:])
ph = Image.new('RGB', (2400, 1800)); px = ph.load()
for y in range(1800):
    for x in range(2400):
        px[x, y] = (int(127+90*math.sin(x/170)+30*math.sin(y*x/9000)), int(127+100*math.cos(y/140)), int(127+80*math.sin((x+y)/220)))
ph.save(p('photo.jpg'), quality=96)

D = docx.Document()
D.add_heading('Quarterly report', 0); D.add_heading('Results', 1)
t = D.add_paragraph('Revenue grew by '); r = t.add_run('twelve percent'); r.bold = True; t.add_run(' in the north region, with '); r = t.add_run('café and naïve'); r.italic = True; t.add_run(' accents kept.')
for s in ('First point', 'Second point', 'Third point'): D.add_paragraph(s, style='List Bullet')
T = D.add_table(rows=3, cols=3); T.style = 'Table Grid'
for i, row in enumerate((('Region','Sales','Share'),('North','1200','60%'),('South','800','40%'))):
    for j, v in enumerate(row): T.cell(i, j).text = v
D.add_picture(p('quad.png'), width=docx.shared.Inches(3)); D.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
D.add_page_break(); D.add_heading('Second page', 1); D.add_paragraph('Closing words of the sample document.')
D.save(p('report.docx')); D.save(p('Été & naïve – 漢字 (v1).docx'))

W = openpyxl.Workbook(); s = W.active; s.title = 'Sales'
for row in (['Month','Units','Price','Total'],['January',10,2.5,'=B2*C2'],['February',20,2.5,'=B3*C3'],['Total','=SUM(B2:B3)','','=SUM(D2:D3)']): s.append(row)
for c in s[1]: c.font = Font(bold=True); c.fill = PatternFill('solid', fgColor='4F6BED')
s2 = W.create_sheet('Notes'); s2['A1'] = 'Second sheet content'; W.save(p('sales.xlsx'))
P = pptx.Presentation()
for title, body in (('Docly slides','Opening slide body'),('Second slide','Closing slide body')):
    sl = P.slides.add_slide(P.slide_layouts[1]); sl.shapes.title.text = title; sl.placeholders[1].text = body
P.slides[1].shapes.add_picture(p('quad.png'), Inches(5), Inches(4), width=Inches(2)); P.save(p('slides.pptx'))
open(p('notes-utf8.txt'), 'w', encoding='utf8', newline='\n').write('Plain text file\nAccents: é è ü ñ\nLast line\n')
open(p('notes-ansi.txt'), 'wb').write('Texte français : déjà vu\r\n'.encode('cp1252'))
open(p('data.csv'), 'w', encoding='utf8').write('name;city\nAnaïs;Liège\nBob;Gent\n')
open(p('empty.pdf'), 'wb').close(); open(p('empty.docx'), 'wb').close()
open(p('fake.pdf'), 'w').write('this is not a pdf at all')
open(p('fake.docx'), 'w').write('not a real word document ' * 40)
open(p('fake.jpg'), 'wb').write(b'\xff\xd8\xff\xe0' + b'garbage' * 100)
b = open(p('report.docx'), 'rb').read(); open(p('truncated.docx'), 'wb').write(b[:len(b)//2])
