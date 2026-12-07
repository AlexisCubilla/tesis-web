"""El taller reconoce una tabla cruda anterior a la lectura corregida de la tesis.

POR QUÉ EXISTE. La tabla cruda es un archivo local que se genera una vez (ADR A4). Cuando la tesis
cambió cómo lee el Excel (ADR-0015 y ADR-0019, 2026-12-06), el taller siguió corriendo sobre la
tabla vieja sin un solo error: 24.138 filas limpias en vez de 24.995 y 40 eventos en vez de 49. El
aviso de arriba del taller sale de esta función (decisión A20).
"""

from __future__ import annotations

import joblib
import pandas as pd

from backend import almacen


def _guardar(ruta, columnas):
    joblib.dump(pd.DataFrame({c: [0] for c in columnas}), ruta)
    return ruta


def test_sin_las_columnas_de_adr_0019_es_vieja(tmp_path):
    ruta = _guardar(tmp_path / "crudo.joblib", ["Vbat (V)", "Ibatt(mA)", "Tbatt (℃)", "SheetName"])
    assert almacen.tabla_cruda_vieja(ruta) is True


def test_con_las_columnas_de_adr_0019_no_es_vieja(tmp_path):
    ruta = _guardar(tmp_path / "crudo.joblib",
                    ["Vbat (V)", "Ibatt(mA)", "Tbatt (℃)", "SheetName", "paquete_repetido", "cola_copiada"])
    assert almacen.tabla_cruda_vieja(ruta) is False


def test_si_no_hay_tabla_no_se_la_llama_vieja(tmp_path):
    """Falta de tabla es otro aviso («Faltan los datos base»): no hay que dar los dos."""
    assert almacen.tabla_cruda_vieja(tmp_path / "no_existe.joblib") is False
