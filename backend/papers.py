"""Los papers de la tesis, para leerlos en el taller (sección Papers).

El taller no arma los papers ni guarda copias: los lee del repo de la tesis, como hace con el
pipeline. La lista sale de `docs/publicaciones.json` de la tesis —una entrada por paper, con título
y estado en español e inglés y un PDF por idioma—, así que sumar un paper es un commit allá y no un
redespliegue acá.

Los PDF que se listan son las **versiones de lectura** (sin las notas `[PENDIENTE …]` de los
autores); las arma la tesis. Lo ven solo quienes tienen cuenta (`_LECTURAS_PRIVADAS` en `main.py`):
son borradores que todavía no se enviaron. Ver ADR A21.

EL MANIFIESTO NO ES DE CONFIANZA CIEGA. Lo escribe otro repo, y sus rutas terminan en un
`FileResponse`. Una entrada vale solo si su `id` es un identificador simple y cada ruta es un `.pdf`
que, resuelta, queda dentro del repo de la tesis. Lo que no cumple se descarta en silencio para el
visitante y queda en `problemas` para quien mire `/api/papers`.

UN IDIOMA SE PUEDE OCULTAR SIN BORRARLO. `"ocultar": ["en"]` en una entrada deja ese PDF afuera de la
lista y del servidor —ni se ofrece ni se sirve, aunque alguien escriba la URL a mano— mientras el
archivo sigue en la tesis. Es para una traducción que todavía no se publica: el día que sí, se borra
la línea del manifiesto y aparece, sin tocar el taller.
"""

from __future__ import annotations

import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from . import ajustes

#: Idiomas que maneja la sección, en el orden en que se ofrecen. El primero es el de por defecto.
IDIOMAS: dict[str, str] = {"es": "Español", "en": "English"}

MANIFIESTO = "docs/publicaciones.json"
_ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")


def raiz_tesis() -> Path:
    """El repo de la tesis. Función aparte para que los tests la reemplacen."""
    return ajustes.ruta_tesis()


def _ruta_segura(relativa: object) -> Path | None:
    """La ruta del manifiesto, si es un PDF dentro del repo de la tesis; si no, `None`."""
    if not isinstance(relativa, str) or not relativa.lower().endswith(".pdf"):
        return None
    raiz = raiz_tesis().resolve()
    ruta = (raiz / relativa).resolve()
    return ruta if ruta.is_relative_to(raiz) else None


def _texto(valor: object) -> dict[str, str]:
    """Un campo por idioma (`{"es": …, "en": …}`); un texto suelto vale para los dos."""
    if isinstance(valor, str):
        return {i: valor for i in IDIOMAS}
    if isinstance(valor, dict):
        return {i: str(valor[i]) for i in IDIOMAS if isinstance(valor.get(i), str)}
    return {}


def leer() -> tuple[list[dict], list[str]]:
    """Las entradas válidas del manifiesto y la lista de lo que se descartó y por qué.

    Sin manifiesto no hay papers: no es un error, es una tesis anterior a la sección.
    """
    archivo = raiz_tesis() / MANIFIESTO
    if not archivo.is_file():
        return [], []
    try:
        datos = json.loads(archivo.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        return [], [f"{MANIFIESTO} no se pudo leer: {e}"]

    entradas, problemas, vistos = [], [], set()
    for k, crudo in enumerate(datos.get("papers", []) if isinstance(datos, dict) else []):
        if not isinstance(crudo, dict):
            problemas.append(f"entrada {k}: no es un objeto")
            continue
        pid = crudo.get("id")
        if not isinstance(pid, str) or not _ID.match(pid) or pid in vistos:
            problemas.append(f"entrada {k}: id inválido o repetido ({pid!r})")
            continue
        ocultos = crudo.get("ocultar") or []
        if not isinstance(ocultos, list):
            problemas.append(f"{pid}: 'ocultar' tiene que ser una lista de idiomas; se ignora")
            ocultos = []
        pdfs = {}
        for idioma, relativa in (crudo.get("pdf") or {}).items():
            if idioma not in IDIOMAS or idioma in ocultos:
                continue
            ruta = _ruta_segura(relativa)
            if ruta is None:
                problemas.append(f"{pid}: la ruta {idioma} no es un PDF dentro del repo de la tesis")
                continue
            pdfs[idioma] = ruta
        if not pdfs:
            problemas.append(f"{pid}: no tiene ningún PDF válido")
            continue
        vistos.add(pid)
        entradas.append({
            "id": pid,
            "titulo": _texto(crudo.get("titulo")),
            "estado": _texto(crudo.get("estado")),
            "destino": crudo.get("destino") if isinstance(crudo.get("destino"), str) else "",
            "pdf": pdfs,
        })
    return entradas, problemas


def ruta(pid: str, idioma: str) -> Path | None:
    """El PDF de ese paper en ese idioma, o `None` si no está en el manifiesto o en disco."""
    for entrada in leer()[0]:
        if entrada["id"] == pid:
            archivo = entrada["pdf"].get(idioma)
            return archivo if archivo is not None and archivo.is_file() else None
    return None


def nombre_descarga(pid: str, idioma: str) -> str:
    return f"{pid}-{idioma}.pdf"


def _ultimo_commit(archivo: Path) -> dict | None:
    """El último commit de la tesis que tocó ese archivo: de qué versión del texto es el PDF.

    No es el HEAD de la tesis: el HEAD puede ser posterior y no haber cambiado el paper.
    """
    try:
        r = subprocess.run(
            ["git", "-C", str(archivo.parent), "log", "-1", "--format=%h%x09%cs", "--", archivo.name],
            capture_output=True, text=True, timeout=5,
        )
        commit, fecha = r.stdout.strip().split("\t")
        return {"commit": commit, "fecha": fecha}
    except Exception:
        return None


def informe() -> dict:
    """La lista para la pantalla: cada paper con sus idiomas, y de qué commit sale cada PDF.

    `idiomas` son los que la pantalla ofrece: los que tiene al menos un paper, en el orden de
    `IDIOMAS`. Con uno solo, la pantalla no dibuja el selector. Un idioma oculto en todos los papers
    no aparece en ningún lado. Sin ningún paper se ofrece el de por defecto, para tener en qué
    escribir el aviso de lista vacía.
    """
    entradas, problemas = leer()
    papers = []
    for e in entradas:
        idiomas = {}
        for idioma in IDIOMAS:
            archivo = e["pdf"].get(idioma)
            disponible = archivo is not None and archivo.is_file()
            idiomas[idioma] = {"disponible": disponible}
            if disponible:
                st = archivo.stat()
                idiomas[idioma].update({
                    "bytes": st.st_size,
                    "modificado": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat(timespec="seconds"),
                    "version": _ultimo_commit(archivo),
                })
        papers.append({"id": e["id"], "titulo": e["titulo"], "estado": e["estado"],
                       "destino": e["destino"], "idiomas": idiomas})
    ofrecidos = {c: n for c, n in IDIOMAS.items()
                 if any(p["idiomas"][c]["disponible"] for p in papers)}
    if not ofrecidos:
        primero = next(iter(IDIOMAS))
        ofrecidos = {primero: IDIOMAS[primero]}
    return {"idiomas": ofrecidos, "papers": papers, "problemas": problemas}
