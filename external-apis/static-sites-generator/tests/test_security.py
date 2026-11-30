import unittest
from fastapi.testclient import TestClient

from src.main import app
import importlib
router_module = importlib.import_module("src.adapters.driving.router")
from src.adapters.driven.local_storage_adapter import LocalStorageAdapter


class TestGeneratorSecurity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_page_id_con_traversal_es_rechazado(self):
        res = self.client.post(
            "/api/v1/pages",
            json={"document_id": "d", "slug": "s", "page_id": "../../evil"},
        )
        self.assertEqual(res.status_code, 422)

    def test_almacenamiento_no_sale_de_su_carpeta(self):
        storage = LocalStorageAdapter()
        with self.assertRaises(ValueError):
            storage.save_artifact("../../evil", "index.html", b"x")

    def test_api_key_requerida_cuando_esta_configurada(self):
        original = router_module.API_KEY
        router_module.API_KEY = "clave-test"
        try:
            sin = self.client.get("/api/v1/pages/no-existe")
            self.assertEqual(sin.status_code, 401)
            con = self.client.get("/api/v1/pages/no-existe", headers={"X-API-Key": "clave-test"})
            self.assertEqual(con.status_code, 404)
            self.assertEqual(self.client.get("/health").status_code, 200)
        finally:
            router_module.API_KEY = original


if __name__ == "__main__":
    unittest.main()
