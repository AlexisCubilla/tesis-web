"""El paper de la Etapa 1, para leerlo en el taller.

El taller no arma el paper ni guarda una copia: lo lee del repo de la tesis, como hace con el
pipeline. Así un `git pull` de la tesis en el servidor actualiza lo que se ve, y no hay una segunda
versión del PDF que se desincronice con la primera.

Sirve la **versión de lectura** (`manuscrito_ijimai*_web.pdf`), no la que se envía a la revista:
la arma `docs/paper/construir_manuscrito.py` de la tesis sin las notas `[PENDIENTE …]` ni los datos
de autor de relleno. Las notas son trabajo interno de los autores; la versión de lectura es lo que
se muestra.

Lo ven solo quienes tienen cuenta (`_LECTURAS_PRIVADAS` en `main.py`): es un borrador que todavía no
se envió, con decisiones abiertas sobre el permiso de los datos y la autoría.
"""

from __future__ import annotations

import subprocess
from datetime import datetime, timezone
from pathlib import Path

from . import ajustes

#: Idioma → (archivo en `docs/paper/` de la tesis, nombre para mostrar, nombre al descargar).
IDIOMAS: dict[str, tuple[str, str, str]] = {
    "en": ("manuscrito_ijimai_web.pdf", "English", "paper-etapa1-en.pdf"),
    "es": ("manuscrito_ijimai_es_web.pdf", "Español", "paper-etapa1-es.pdf"),
}


def carpeta() -> Path:
    """Dónde están los PDF: `docs/paper/` del repo de la tesis."""
    return ajustes.ruta_tesis() / "docs" / "paper"


def ruta(idioma: str) -> Path | None:
    """El PDF de ese idioma, o `None` si el idioma no existe o el archivo no está.

    Que no esté es un caso normal y no un error: el repo de la tesis puede estar en un commit
    anterior a la versión de lectura.
    """
    if idioma not in IDIOMAS:
        return None
    archivo = carpeta() / IDIOMAS[idioma][0]
    return archivo if archivo.is_file() else None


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
    """Qué idiomas hay y de qué versión de la tesis sale cada uno. Lo pide la pantalla al abrir."""
    idiomas = []
    for codigo, (archivo, nombre, _) in IDIOMAS.items():
        r = ruta(codigo)
        entrada = {"idioma": codigo, "nombre": nombre, "disponible": r is not None}
        if r is not None:
            st = r.stat()
            entrada.update({
                "bytes": st.st_size,
                "modificado": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat(timespec="seconds"),
                "version": _ultimo_commit(r),
            })
        idiomas.append(entrada)
    return {"idiomas": idiomas}
