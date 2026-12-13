import json

import pytest
from fastapi.testclient import TestClient

from studio.api import create_app

REGIONAL = b'''
# The importer reads this data table.
name_bank <- list(
  "Cloud Coast" = list(
    person = list(
      position = "prefix",
      stem = c("l\xc3\xa1vi", "seno"),
      marker = list(male = c("Ru"), female = c("Te"), neutral = c("On"))
    ),
    place = list(stem = c("Arv", "Mek"), ending = list(bay = c("oon"), river = c("es")))
  )
)
generate_names <- function(...) stop("This code must not run.")
'''
LEGACY = b'name_bank <- list(Wold = list(start = c("Fey", "Rin"), end = c("n", "ra")))'


@pytest.fixture
def local(tmp_path):
    with TestClient(create_app(tmp_path, sample=False, background=False)) as client:
        project = client.post("/api/universes", json={"title": "Writing tests"}).json()
        yield client, "/api/universes/" + project["id"]


def test_import_both_r_formats_and_generate_exact_unique_names(local):
    client, base = local
    assert client.get(base + "/naming").json() == {}
    state = client.post(base + "/naming/import", files=[
        ("files", ("regional.R", REGIONAL)),
        ("files", ("basic.R", LEGACY)),
    ])
    assert state.json() == {"traditions": ["Cloud Coast", "Wold"]}
    assert client.get(base + "/naming").json()["Cloud Coast"] == {
        "person": ["mixed", "male", "female", "neutral"],
        "place": ["bay", "river"],
    }

    def generate(culture, kind, variant, count, avoid_existing=True):
        return client.post(base + "/naming/generate", json={
            "culture": culture, "kind": kind, "variant": variant, "count": count, "avoid_existing": avoid_existing,
        })

    assert set(generate("Cloud Coast", "person", "mixed", 4).json()["names"]) == {"Rulávi", "Ruseno", "Telávi", "Teseno"}
    assert set(generate("Cloud Coast", "place", "bay", 2).json()["names"]) == {"Arvoon", "Mekoon"}
    assert set(generate("Wold", "person", "default", 4).json()["names"]) == {"Feyn", "Feyra", "Rinn", "Rinra"}
    response = generate("Wold", "person", "default", 5)
    assert response.status_code == 422 and "Only 4" in response.json()["detail"]
    assert client.get(base).json()["nodes"] == {}
    client.post(base + "/nodes", json={"title": "Keeper", "kind": "entry", "meta": {"aliases": ["rula\u0301vi"]}})
    assert set(generate("Cloud Coast", "person", "male", 1).json()["names"]) == {"Ruseno"}
    assert len(generate("Cloud Coast", "person", "male", 2, avoid_existing=False).json()["names"]) == 2


def test_import_refuses_code_inside_rules_and_merges_only_after_validation(local):
    client, base = local
    client.post(base + "/naming/import", files={"files": ("legacy.R", LEGACY)})
    change = {"Wold": {"person": {"position": "suffix", "stem": ["Rin"], "marker": {"default": ["a"]}}}}
    response = client.post(base + "/naming/import", files={"files": ("update.json", json.dumps(change).encode())})
    assert response.status_code == 409
    blocked = client.post(base + "/naming/import", files=[
        ("files", ("update.json", json.dumps(change).encode())),
        ("files", ("expression.R", b'name_bank <- list(Wold = system("should never run"))')),
    ], data={"replace": "true"})
    assert blocked.status_code == 422
    assert client.get(base).json()["name_traditions"]["Wold"]["person"]["stem"] == ["Fey", "Rin"]
    assert client.post(base + "/naming/import", files={"files": ("update.json", json.dumps(change).encode())},
                       data={"replace": "true"}).status_code == 200
    assert client.get(base).json()["name_traditions"]["Wold"]["person"]["stem"] == ["Rin"]


def test_naming_rules_restore_with_a_universe_backup(local):
    client, base = local
    client.post(base + "/naming/import", files={"files": ("legacy.R", LEGACY)})
    filename = client.post(base + "/backup").json()["name"]
    data = client.get(base + "/backup/" + filename).content
    restored = client.post("/api/import", files={"files": (filename, data)})
    assert restored.status_code == 200
    project = restored.json()["project"]
    response = client.get("/api/universes/" + project["id"] + "/naming")
    assert response.json() == {"Wold": {"person": ["default"]}}
