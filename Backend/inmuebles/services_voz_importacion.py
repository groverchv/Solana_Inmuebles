"""Integración con sponsors IA: ElevenLabs (voz) y Firecrawl (scraping de portales)."""
import hashlib
import os

import requests
from django.conf import settings

ELEVENLABS_API_KEY = os.getenv('ELEVENLABS_API_KEY', '')
FIRECRAWL_API_KEY = os.getenv('FIRECRAWL_API_KEY', '')

# Voz premade gratuita 'Eric' — con eleven_multilingual_v2 narra en español nativo
VOZ_DEFAULT = 'cjVigY5qzO86Huf0OWal'


class SponsorError(Exception):
    """Error controlado de un proveedor externo."""
    pass


def texto_para_voz(inmueble):
    """Construye la narración en español de la ficha del inmueble."""
    partes = [inmueble.titulo or 'Propiedad']
    dir_ = getattr(inmueble, 'direccion', None)
    if dir_:
        ubicacion = ', '.join(filter(None, [
            getattr(dir_, 'zona', ''), getattr(dir_, 'ciudad', '')
        ]))
        if ubicacion:
            partes.append(f'Ubicada en {ubicacion}.')
    if inmueble.tipo:
        partes.append(f'Tipo: {inmueble.tipo.nombre}.')
    for campo, etiqueta in [('habitaciones', 'habitaciones'), ('banos', 'baños'), ('superficie', 'metros cuadrados')]:
        valor = getattr(inmueble, campo, None)
        if valor:
            if campo == 'superficie':
                partes.append(f'{valor} {etiqueta}.')
            else:
                partes.append(f'{valor} {etiqueta}.')
    if inmueble.descripcion:
        desc = inmueble.descripcion.strip()
        if len(desc) > 600:
            desc = desc[:600].rsplit(' ', 1)[0] + '…'
        partes.append(desc)
    return ' '.join(partes)


def generar_voz_inmueble(inmueble):
    """Genera (o reutiliza cache) el audio mp3 de la descripción del inmueble.

    Devuelve la ruta relativa en MEDIA del archivo. Lanza SponsorError si falla.
    """
    if not ELEVENLABS_API_KEY:
        raise SponsorError('ElevenLabs no configurado en el servidor.')

    texto = texto_para_voz(inmueble)
    huella = hashlib.md5(texto.encode('utf-8')).hexdigest()[:10]
    nombre = f'voz/inmueble_{inmueble.id}_{huella}.mp3'
    ruta_abs = os.path.join(settings.MEDIA_ROOT, nombre)

    if os.path.exists(ruta_abs):
        return nombre

    os.makedirs(os.path.dirname(ruta_abs), exist_ok=True)
    resp = requests.post(
        f'https://api.elevenlabs.io/v1/text-to-speech/{VOZ_DEFAULT}',
        headers={
            'xi-api-key': ELEVENLABS_API_KEY,
            'Content-Type': 'application/json',
            'Accept': 'audio/mpeg',
        },
        json={
            'text': texto,
            'model_id': 'eleven_multilingual_v2',
            'voice_settings': {'stability': 0.5, 'similarity_boost': 0.75},
        },
        timeout=60,
    )
    if resp.status_code != 200 or not resp.content.startswith((b'ID3', b'\xff')):
        detalle = resp.text[:200] if resp.headers.get('content-type', '').startswith('application/json') else f'HTTP {resp.status_code}'
        raise SponsorError(f'ElevenLabs rechazó la síntesis: {detalle}')

    with open(ruta_abs, 'wb') as fh:
        fh.write(resp.content)
    return nombre


ESQUEMA_EXTRACCION = {
    'type': 'object',
    'properties': {
        'titulo': {'type': 'string', 'description': 'Título del aviso inmobiliario'},
        'descripcion': {'type': 'string', 'description': 'Descripción completa del inmueble'},
        'precio': {'type': 'number', 'description': 'Precio numérico, sin símbolo de moneda'},
        'moneda': {'type': 'string', 'description': 'BOB, USD u otra moneda detectada'},
        'ciudad': {'type': 'string', 'description': 'Ciudad boliviana'},
        'zona': {'type': 'string', 'description': 'Zona o barrio'},
        'tipo_inmueble': {'type': 'string', 'description': 'casa, departamento, terreno, oficina, local, etc.'},
        'habitaciones': {'type': 'number'},
        'banos': {'type': 'number'},
        'superficie': {'type': 'number', 'description': 'Superficie en metros cuadrados'},
        'tipo_oferta': {'type': 'string', 'description': 'venta, alquiler o anticretico'},
    },
    'required': ['titulo'],
}


def importar_desde_portal(url):
    """Scrapea un aviso inmobiliario con Firecrawl y extrae campos estructurados."""
    if not FIRECRAWL_API_KEY:
        raise SponsorError('Firecrawl no configurado en el servidor.')
    if not url or not url.startswith(('http://', 'https://')):
        raise SponsorError('URL inválida — debe empezar con http(s)://')

    resp = requests.post(
        'https://api.firecrawl.dev/v1/scrape',
        headers={
            'Authorization': f'Bearer {FIRECRAWL_API_KEY}',
            'Content-Type': 'application/json',
        },
        json={
            'url': url,
            'formats': ['extract'],
            'extract': {
                'prompt': 'Extrae los datos del aviso inmobiliario de esta página.',
                'schema': ESQUEMA_EXTRACCION,
            },
            'onlyMainContent': True,
            'timeout': 30000,
        },
        timeout=75,
    )
    if resp.status_code != 200:
        raise SponsorError(f'Firecrawl respondió HTTP {resp.status_code}: {resp.text[:200]}')

    cuerpo = resp.json()
    if not cuerpo.get('success'):
        raise SponsorError(f"Firecrawl falló: {str(cuerpo)[:200]}")

    datos = (cuerpo.get('data') or {}).get('extract') or (cuerpo.get('data') or {}).get('json') or {}
    if not datos.get('titulo'):
        raise SponsorError('No se pudieron extraer datos del aviso — ¿es un portal inmobiliario válido?')

    return {
        'titulo': datos.get('titulo', ''),
        'descripcion': datos.get('descripcion', ''),
        'precio': datos.get('precio'),
        'moneda': datos.get('moneda', ''),
        'ciudad': datos.get('ciudad', ''),
        'zona': datos.get('zona', ''),
        'tipo_inmueble': datos.get('tipo_inmueble', ''),
        'habitaciones': datos.get('habitaciones'),
        'banos': datos.get('banos'),
        'superficie': datos.get('superficie'),
        'tipo_oferta': datos.get('tipo_oferta', ''),
        'fuente_url': url,
    }
