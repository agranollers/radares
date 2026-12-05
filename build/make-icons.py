# Iconos de la app: panel azul de carretera con una cámara de radar blanca y ondas.
from PIL import Image, ImageDraw
import os
OUT = os.path.join(os.path.dirname(__file__), '..', 'app', 'icons')
os.makedirs(OUT, exist_ok=True)
BLUE = (29, 95, 191); WHITE = (255, 255, 255); RED = (226, 35, 26)

def draw(size, scale, rounded):
    S = 1024
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if rounded:
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=200, fill=BLUE)
    else:
        d.rectangle([0, 0, S, S], fill=BLUE)
    c = S / 2
    k = scale
    def R(x0, y0, x1, y1):
        return [c + (x0 - c) * k, c + (y0 - c) * k, c + (x1 - c) * k, c + (y1 - c) * k]
    # cuerpo de la cámara
    d.rounded_rectangle(R(250, 390, 640, 650), radius=int(46 * k), fill=WHITE)
    # visera
    d.polygon([(c + (x - c) * k, c + (y - c) * k) for x, y in [(640, 455), (790, 395), (790, 645), (640, 585)]], fill=WHITE)
    # objetivo
    d.ellipse(R(355, 430, 535, 610), fill=BLUE)
    d.ellipse(R(405, 480, 485, 560), fill=WHITE)
    # piloto rojo
    d.ellipse(R(282, 418, 330, 466), fill=RED)
    # poste
    d.rounded_rectangle(R(420, 650, 470, 800), radius=int(14 * k), fill=WHITE)
    return im.resize((size, size), Image.LANCZOS)

draw(512, 1.0, True).save(os.path.join(OUT, 'icon-512.png'))
draw(192, 1.0, True).save(os.path.join(OUT, 'icon-192.png'))
draw(512, 0.72, False).save(os.path.join(OUT, 'maskable-512.png'))
print('ok')
