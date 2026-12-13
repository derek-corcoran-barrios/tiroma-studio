"""Generate fictional names from portable naming traditions."""
from __future__ import annotations

import ast
import json
import random
import re
import unicodedata
from itertools import product
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, RootModel, StringConstraints, ValidationError, model_validator

from .storage import Library, StudioError

MAX_RULE_BYTES = 128 * 1024
MAX_RULE_FILES = 12

Part = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Parts = Annotated[list[Part], Field(min_length=1, max_length=120)]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Patterns = Annotated[dict[Label, Parts], Field(min_length=1, max_length=20)]


class Rules(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stem: Parts


class PersonRules(Rules):
    position: Literal["prefix", "suffix"]
    marker: Patterns


class PlaceRules(Rules):
    ending: Patterns


class Tradition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    person: PersonRules | None = None
    place: PlaceRules | None = None

    @model_validator(mode="after")
    def require_pattern(self) -> Tradition:
        if self.person is None and self.place is None:
            raise ValueError("A tradition needs a person or place pattern.")
        return self


class NameBank(RootModel[dict[Label, Tradition]]):
    root: dict[Label, Tradition] = Field(max_length=100)


class NameRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    culture: Label
    kind: Literal["person", "place"]
    variant: Label
    count: Annotated[int, Field(strict=True, ge=1, le=100)] = 10
    avoid_existing: bool = True


_TOKEN = re.compile(
    r"""(?P<space>\s+|\#[^\r\n]*)|(?P<string>"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')"""
    r"|(?P<word>[A-Za-z_.][A-Za-z_.0-9]*)|(?P<symbol>[(),=])|(?P<invalid>.)",
    re.DOTALL,
)
_BANK_ASSIGNMENT = re.compile(r"^[ \t]*name_bank[ \t]*(?:<-|=)", re.MULTILINE)


class RBankReader:
    """Read the literal data in name_bank without running an R expression."""

    def __init__(self, source: str):
        assignment = _BANK_ASSIGNMENT.search(source)
        if assignment is None:
            raise ValueError("Expected a name_bank assignment.")
        self.tokens = (
            (match.lastgroup, match.group()) for match in _TOKEN.finditer(source, assignment.end())
            if match.lastgroup != "space"
        )
        self.current = next(self.tokens, ("end", ""))

    def take(self) -> tuple[str | None, str]:
        token = self.current
        self.current = next(self.tokens, ("end", ""))
        return token

    def expect(self, value: str) -> None:
        if self.take()[1] != value:
            raise ValueError(f"Expected {value}.")

    @staticmethod
    def read_string(token: tuple[str | None, str]) -> str:
        if token[0] != "string":
            raise ValueError("Expected a quoted string.")
        return ast.literal_eval(token[1])

    def read_value(self, depth: int = 0) -> dict | list:
        if depth > 8:
            raise ValueError("The naming rules are nested too deeply.")
        container = self.take()
        if container not in {("word", "list"), ("word", "c")}:
            raise ValueError("Expected a literal list() or c().")
        self.expect("(")
        result = {} if container[1] == "list" else []
        while self.current[1] != ")":
            if isinstance(result, list):
                result.append(self.read_string(self.take()))
            else:
                token = self.take()
                name = token[1] if token[0] == "word" else self.read_string(token)
                if name in result:
                    raise ValueError("Duplicate field in the naming rules.")
                self.expect("=")
                result[name] = self.read_string(self.take()) if self.current[0] == "string" else self.read_value(depth + 1)
            if self.current[1] == ")":
                break
            self.expect(",")
        self.expect(")")
        return result


def validated_bank(values: object) -> NameBank:
    try:
        return NameBank.model_validate(values)
    except ValidationError as error:
        issue = error.errors(include_context=False, include_input=False, include_url=False)[0]
        field = " → ".join(str(part) for part in issue["loc"])
        message = f"{field}: {issue['msg']}" if field else issue["msg"]
        raise StudioError(f"Invalid naming rules. {message}", 422) from error


def read_bank(filename: str, data: bytes) -> dict:
    if len(data) > MAX_RULE_BYTES:
        raise StudioError("Each naming rules file must be 128 KB or smaller.", 413)
    suffix = Path(filename).suffix.lower()
    if suffix not in {".r", ".json"}:
        raise StudioError("Choose an R naming rules file or a JSON naming bank.", 422)
    try:
        source = data.decode("utf-8-sig")
        raw = json.loads(source) if suffix == ".json" else RBankReader(source).read_value()
    except (ValueError, SyntaxError, RecursionError) as error:
        raise StudioError("The file could not be read as a literal naming bank.", 422) from error
    if isinstance(raw, dict):
        raw = {
            label: {"person": {"position": "suffix", "stem": rules["start"], "marker": {"default": rules["end"]}}}
            if isinstance(rules, dict) and set(rules) == {"start", "end"} else rules
            for label, rules in raw.items()
        }
    bank = validated_bank(raw)
    if not bank.root:
        raise StudioError("The naming bank has no traditions.", 422)
    return bank.model_dump(exclude_none=True)


def import_banks(library: Library, universe: str, banks: list[dict], *, replace: bool = False) -> list[str]:
    with library.lock(universe):
        project = library.load(universe)
        existing = project.get("name_traditions", {})
        merged = dict(existing)
        for bank in banks:
            for label, rules in bank.items():
                if label in merged and merged[label] != rules and not replace:
                    raise StudioError(f"“{label}” already has different rules. Select Replace matching traditions to update it.", 409)
                merged[label] = rules
        new_rules = validated_bank(merged).model_dump(exclude_none=True)
        if new_rules != existing:
            project["name_traditions"] = new_rules
            library.save_manifest(project)
    return list(new_rules)


def variants(tradition: Tradition) -> dict[str, list[str]]:
    result = {}
    if tradition.person:
        markers = list(tradition.person.marker)
        if {"male", "female"}.issubset(markers) and "mixed" not in markers:
            markers.insert(0, "mixed")
        result["person"] = markers
    if tradition.place:
        result["place"] = list(tradition.place.ending)
    return result


def options(project: dict) -> dict[str, dict[str, list[str]]]:
    return {name: variants(tradition) for name, tradition in validated_bank(project.get("name_traditions", {})).root.items()}


def normalize(name: str) -> str:
    return unicodedata.normalize("NFC", name).strip().casefold()


def generate(project: dict, request: NameRequest) -> list[str]:
    tradition = validated_bank(project.get("name_traditions", {})).root.get(request.culture)
    if not tradition:
        raise StudioError("Choose a naming tradition in this universe.", 404)
    if request.variant not in variants(tradition).get(request.kind, []):
        raise StudioError("Choose a pattern available for this naming tradition.", 422)
    if request.kind == "person":
        person = tradition.person
        assert person is not None
        markers = person.marker.get(request.variant)
        if markers is None:
            markers = person.marker["male"] + person.marker["female"]
        parts = (markers, person.stem) if person.position == "prefix" else (person.stem, markers)
    else:
        place = tradition.place
        assert place is not None
        parts = (place.stem, place.ending[request.variant])
    taken = set()
    if request.avoid_existing:
        for node in project["nodes"].values():
            if node["kind"] == "entry":
                aliases = node["meta"].get("aliases", [])
                taken.add(normalize(node["title"]))
                if isinstance(aliases, list):
                    taken.update(normalize(name) for name in aliases if isinstance(name, str))
    candidates = {}
    for pair in product(*parts):
        name = "".join(pair)
        key = normalize(name)
        if key not in taken:
            candidates.setdefault(key, name)
    if len(candidates) < request.count:
        raise StudioError(f"Only {len(candidates)} unique names are available with these choices.", 422)
    return random.sample(list(candidates.values()), request.count)
