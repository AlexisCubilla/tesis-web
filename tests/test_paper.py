"""El visor del paper: lo lee cualquiera con cuenta, nadie sin ella, y sirve el PDF de la tesis.

Lo que importa fijar es la frontera. El resto del taller se mira sin cuenta (`test_modo_lectura`), y
un GET nuevo nace PÚBLICO por la regla de `_necesita_sesion`: si alguien saca `/paper` o `/api/paper`
de `_LECTURAS_PRIVADAS`, el borrador sin enviar queda a la vista de cualquiera y nada más avisa.
"""

import importlib

import pytest

from conftest import olvidar_backend

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

PDF_EN = b"%PDF-1.7\n% en\n%%EOF\n"
PDF_ES = b"%PDF-1.7\n% es\n%%EOF\n"


@pytest.fixture()
def taller(tmp_path, monkeypatch):
    """Un taller vacío con un administrador conocido y una carpeta `docs/paper` de mentira."""
    datos = tmp_path / "datos"
    papel = tmp_path / "paper"
    datos.mkdir()
    papel.mkdir()
    (papel / "manuscrito_ijimai_web.pdf").write_bytes(PDF_EN)
    (papel / "manuscrito_ijimai_es_web.pdf").write_bytes(PDF_ES)
    monkeypatch.setenv("DIR_DATOS", str(datos))
    monkeypatch.setenv("ADMIN_USUARIO", "jefa")
    monkeypatch.setenv("ADMIN_CONTRASENA", "contrasena-larga")
    monkeypatch.setenv("OO_URL_INTERNA", "")
    monkeypatch.setenv("OO_URL_DEL_TALLER", "")
    monkeypatch.setenv("COOKIE_SEGURA", "0")  # ver test_modo_lectura: TestClient habla http

    olvidar_backend()
    main = importlib.import_module("backend.main")
    monkeypatch.setattr(main.paper, "carpeta", lambda: papel)

    with TestClient(main.app) as cliente:
        yield cliente, papel

    olvidar_backend()


def _entrar_como_revisor(cliente):
    """Un revisor, no el administrador: el paper no es cosa de un rol."""
    cliente.post("/api/sesion", json={"usuario": "jefa", "contrasena": "contrasena-larga"})
    r = cliente.post("/api/usuarios", json={"nombre": "ana", "contrasena": "otra-contrasena-larga",
                                            "rol": "revisor"})
    assert r.status_code == 200, r.text
    cliente.post("/api/sesion/salir")
    r = cliente.post("/api/sesion", json={"usuario": "ana", "contrasena": "otra-contrasena-larga"})
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("ruta", ["/api/paper", "/api/paper/en.pdf", "/api/paper/es.pdf?descargar=1"])
def test_sin_cuenta_la_api_del_paper_contesta_401(taller, ruta):
    cliente, _ = taller
    assert cliente.get(ruta, follow_redirects=False).status_code == 401


def test_sin_cuenta_la_pantalla_manda_al_ingreso_y_vuelve(taller):
    cliente, _ = taller
    r = cliente.get("/paper", follow_redirects=False)
    assert r.status_code == 303
    assert r.headers["location"] == "login?destino=paper"


def test_un_revisor_ve_la_pantalla_y_el_informe(taller):
    cliente, _ = taller
    _entrar_como_revisor(cliente)
    assert cliente.get("/paper").status_code == 200
    info = cliente.get("/api/paper").json()
    idiomas = {i["idioma"]: i for i in info["idiomas"]}
    assert set(idiomas) == {"en", "es"}
    assert idiomas["en"]["disponible"] and idiomas["en"]["bytes"] == len(PDF_EN)


def test_el_pdf_se_ve_en_linea_y_se_descarga_con_nombre(taller):
    cliente, _ = taller
    _entrar_como_revisor(cliente)

    r = cliente.get("/api/paper/es.pdf")
    assert r.status_code == 200
    assert r.content == PDF_ES
    assert r.headers["content-type"] == "application/pdf"
    assert r.headers["content-disposition"].startswith("inline")
    # Depende de la sesión: ningún proxy intermedio lo puede guardar para otro.
    assert "private" in r.headers["cache-control"]

    r = cliente.get("/api/paper/en.pdf?descargar=1")
    assert r.content == PDF_EN
    assert r.headers["content-disposition"].startswith("attachment")
    assert "paper-etapa1-en.pdf" in r.headers["content-disposition"]


def test_un_idioma_que_no_existe_o_que_falta_da_404(taller):
    cliente, papel = taller
    _entrar_como_revisor(cliente)
    assert cliente.get("/api/paper/fr.pdf").status_code == 404
    # Un nombre armado para salir de la carpeta tampoco: solo se sirven los dos archivos conocidos.
    assert cliente.get("/api/paper/..%2F..%2Fetc%2Fpasswd.pdf").status_code == 404

    (papel / "manuscrito_ijimai_es_web.pdf").unlink()
    assert cliente.get("/api/paper/es.pdf").status_code == 404
    idiomas = {i["idioma"]: i for i in cliente.get("/api/paper").json()["idiomas"]}
    assert idiomas["es"]["disponible"] is False
    assert idiomas["en"]["disponible"] is True
