"""La sección Papers: la leen los que tienen cuenta, nadie sin ella, y sirve los PDF de la tesis.

Lo que importa fijar es la frontera. El resto del taller se mira sin cuenta (`test_modo_lectura`), y
un GET nuevo nace PÚBLICO por la regla de `_necesita_sesion`: si alguien saca `/papers` o
`/api/papers` de `_LECTURAS_PRIVADAS`, los borradores sin enviar quedan a la vista de cualquiera.

Y que el manifiesto lo escribe otro repo: sus rutas terminan en un `FileResponse`, así que una ruta
que sale del repo de la tesis o no es un PDF se descarta, no se sirve.
"""

import importlib
import json

import pytest

from conftest import olvidar_backend

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

PDF_EN = b"%PDF-1.7\n% en\n%%EOF\n"
PDF_ES = b"%PDF-1.7\n% es\n%%EOF\n"


def _manifiesto(tesis, papers):
    (tesis / "docs").mkdir(exist_ok=True)
    (tesis / "docs" / "publicaciones.json").write_text(json.dumps({"papers": papers}), encoding="utf-8")


@pytest.fixture()
def taller(tmp_path, monkeypatch):
    """Un taller vacío con un administrador conocido y un repo de tesis de mentira con un paper."""
    datos = tmp_path / "datos"
    tesis = tmp_path / "tesis"
    (tesis / "docs" / "paper").mkdir(parents=True)
    datos.mkdir()
    (tesis / "docs" / "paper" / "en.pdf").write_bytes(PDF_EN)
    (tesis / "docs" / "paper" / "es.pdf").write_bytes(PDF_ES)
    (tmp_path / "secreto.pdf").write_bytes(b"%PDF fuera del repo")
    _manifiesto(tesis, [{
        "id": "ijimai-etapa1",
        "titulo": {"es": "Título", "en": "Title"},
        "estado": {"es": "Borrador", "en": "Draft"},
        "destino": "IJIMAI",
        "pdf": {"es": "docs/paper/es.pdf", "en": "docs/paper/en.pdf"},
    }])
    monkeypatch.setenv("DIR_DATOS", str(datos))
    monkeypatch.setenv("ADMIN_USUARIO", "jefa")
    monkeypatch.setenv("ADMIN_CONTRASENA", "contrasena-larga")
    monkeypatch.setenv("OO_URL_INTERNA", "")
    monkeypatch.setenv("OO_URL_DEL_TALLER", "")
    monkeypatch.setenv("COOKIE_SEGURA", "0")  # ver test_modo_lectura: TestClient habla http

    olvidar_backend()
    main = importlib.import_module("backend.main")
    monkeypatch.setattr(main.papers, "raiz_tesis", lambda: tesis)

    with TestClient(main.app) as cliente:
        yield cliente, tesis

    olvidar_backend()


def _entrar_como_revisor(cliente):
    """Un revisor, no el administrador: los papers no son cosa de un rol."""
    cliente.post("/api/sesion", json={"usuario": "jefa", "contrasena": "contrasena-larga"})
    r = cliente.post("/api/usuarios", json={"nombre": "ana", "contrasena": "otra-contrasena-larga",
                                            "rol": "revisor", "experiencia": 2})
    assert r.status_code == 200, r.text
    cliente.post("/api/sesion/salir")
    r = cliente.post("/api/sesion", json={"usuario": "ana", "contrasena": "otra-contrasena-larga"})
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("ruta", ["/api/papers", "/api/papers/ijimai-etapa1/es.pdf",
                                  "/api/papers/ijimai-etapa1/en.pdf?descargar=1"])
def test_sin_cuenta_la_api_contesta_401(taller, ruta):
    cliente, _ = taller
    assert cliente.get(ruta, follow_redirects=False).status_code == 401


def test_sin_cuenta_la_pantalla_manda_al_ingreso_y_vuelve(taller):
    cliente, _ = taller
    r = cliente.get("/papers?id=ijimai-etapa1", follow_redirects=False)
    assert r.status_code == 303
    assert r.headers["location"] == "login?destino=papers%3Fid%3Dijimai-etapa1"


def test_un_revisor_ve_la_lista_con_los_dos_idiomas_y_el_espanol_primero(taller):
    cliente, _ = taller
    _entrar_como_revisor(cliente)
    assert cliente.get("/papers").status_code == 200
    info = cliente.get("/api/papers").json()
    assert list(info["idiomas"]) == ["es", "en"]  # el primero es el de por defecto
    assert info["problemas"] == []
    (p,) = info["papers"]
    assert p["id"] == "ijimai-etapa1"
    assert p["titulo"] == {"es": "Título", "en": "Title"}
    assert p["idiomas"]["es"]["disponible"] and p["idiomas"]["es"]["bytes"] == len(PDF_ES)
    # Las rutas del disco no salen a la pantalla.
    assert "pdf" not in p and "docs/paper" not in json.dumps(info)


def test_el_pdf_se_ve_en_linea_y_se_descarga_con_nombre(taller):
    cliente, _ = taller
    _entrar_como_revisor(cliente)

    r = cliente.get("/api/papers/ijimai-etapa1/es.pdf")
    assert r.status_code == 200
    assert r.content == PDF_ES
    assert r.headers["content-type"] == "application/pdf"
    assert r.headers["content-disposition"].startswith("inline")
    # Depende de la sesión: ningún proxy intermedio lo puede guardar para otro.
    assert "private" in r.headers["cache-control"]

    r = cliente.get("/api/papers/ijimai-etapa1/en.pdf?descargar=1")
    assert r.content == PDF_EN
    assert r.headers["content-disposition"].startswith("attachment")
    assert "ijimai-etapa1-en.pdf" in r.headers["content-disposition"]


def test_lo_que_no_esta_da_404(taller):
    cliente, tesis = taller
    _entrar_como_revisor(cliente)
    assert cliente.get("/api/papers/otro/es.pdf").status_code == 404
    assert cliente.get("/api/papers/ijimai-etapa1/fr.pdf").status_code == 404

    (tesis / "docs" / "paper" / "en.pdf").unlink()
    assert cliente.get("/api/papers/ijimai-etapa1/en.pdf").status_code == 404
    idiomas = cliente.get("/api/papers").json()["papers"][0]["idiomas"]
    assert idiomas["en"]["disponible"] is False and idiomas["es"]["disponible"] is True


def test_el_manifiesto_no_puede_servir_nada_fuera_de_la_tesis(taller):
    cliente, tesis = taller
    _manifiesto(tesis, [
        {"id": "fuera", "pdf": {"es": "../secreto.pdf"}},
        {"id": "no-pdf", "pdf": {"es": "docs/publicaciones.json"}},
        {"id": "Mal Id", "pdf": {"es": "docs/paper/es.pdf"}},
        {"id": "bueno", "pdf": {"es": "docs/paper/es.pdf", "fr": "docs/paper/en.pdf"}},
        {"id": "bueno", "pdf": {"es": "docs/paper/en.pdf"}},
    ])
    _entrar_como_revisor(cliente)
    info = cliente.get("/api/papers").json()
    assert [p["id"] for p in info["papers"]] == ["bueno"]
    # Cada entrada descartada queda explicada (una ruta mala suma además «ningún PDF válido»).
    problemas = " | ".join(info["problemas"])
    for motivo in ("fuera:", "no-pdf:", "'Mal Id'", "repetido ('bueno')"):
        assert motivo in problemas, motivo
    assert cliente.get("/api/papers/fuera/es.pdf").status_code == 404
    assert cliente.get("/api/papers/no-pdf/es.pdf").status_code == 404
    # El duplicado no pisa al primero.
    assert cliente.get("/api/papers/bueno/es.pdf").content == PDF_ES


def test_sin_manifiesto_la_lista_esta_vacia_y_no_falla(taller):
    cliente, tesis = taller
    (tesis / "docs" / "publicaciones.json").unlink()
    _entrar_como_revisor(cliente)
    r = cliente.get("/api/papers")
    assert r.status_code == 200
    assert r.json()["papers"] == []


def test_un_idioma_oculto_no_se_ofrece_ni_se_sirve(taller):
    """`ocultar` deja el PDF en la tesis pero fuera del taller: ni en la lista ni por URL directa.

    Y si ningún paper lo tiene, la pantalla no lo ofrece: `idiomas` queda con uno solo y el selector
    no se dibuja. Publicarlo después es borrar la línea del manifiesto, sin tocar el taller.
    """
    cliente, tesis = taller
    _manifiesto(tesis, [{
        "id": "ijimai-etapa1",
        "titulo": {"es": "Título", "en": "Title"},
        "pdf": {"es": "docs/paper/es.pdf", "en": "docs/paper/en.pdf"},
        "ocultar": ["en"],
    }])
    _entrar_como_revisor(cliente)
    info = cliente.get("/api/papers").json()
    assert info["idiomas"] == {"es": "Español"}
    assert info["problemas"] == []
    (p,) = info["papers"]
    assert p["idiomas"]["en"] == {"disponible": False}
    assert cliente.get("/api/papers/ijimai-etapa1/en.pdf").status_code == 404
    assert cliente.get("/api/papers/ijimai-etapa1/en.pdf?descargar=1").status_code == 404
    assert cliente.get("/api/papers/ijimai-etapa1/es.pdf").content == PDF_ES

    # Si otro paper sí lo tiene publicado, el idioma vuelve a ofrecerse.
    _manifiesto(tesis, [
        {"id": "ijimai-etapa1", "pdf": {"es": "docs/paper/es.pdf", "en": "docs/paper/en.pdf"},
         "ocultar": ["en"]},
        {"id": "otro", "pdf": {"en": "docs/paper/en.pdf"}},
    ])
    assert list(cliente.get("/api/papers").json()["idiomas"]) == ["es", "en"]
    assert cliente.get("/api/papers/ijimai-etapa1/en.pdf").status_code == 404


def test_ocultar_mal_escrito_se_avisa_y_no_oculta_nada(taller):
    cliente, tesis = taller
    _manifiesto(tesis, [{"id": "x", "pdf": {"es": "docs/paper/es.pdf", "en": "docs/paper/en.pdf"},
                         "ocultar": "en"}])
    _entrar_como_revisor(cliente)
    info = cliente.get("/api/papers").json()
    assert any("ocultar" in m for m in info["problemas"])
    assert list(info["idiomas"]) == ["es", "en"]
