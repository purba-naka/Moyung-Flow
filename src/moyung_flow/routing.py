from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass

from moyung_flow.evidence import Evidence, RequestScope
from moyung_flow.multisource import is_request

PARALLEL_SAFE = frozenset(
    {
        "spawn_subagent",
        "list_files",
        "workbook_map",
        "sheet_regions",
        "render_range",
        "profile_region",
        "find_text",
        "compare_sheets",
        "formula_lineage",
        "propose_datasets",
        "node_catalog",
        "lookup_knowledge",
    }
)
READ_ONLY = PARALLEL_SAFE | {
    "get_spec",
    "validate_spec",
    "sample_data",
    "ml_candidates",
    "spec_history",
    "last_run",
    "job_summary",
    "relate_tables",
    "source_for_region",
    "pending_questions",
}
FACT_DENIED = frozenset(
    {
        "edit_spec",
        "save_spec",
        "request_run",
        "apply_ml_preprocessing",
        "rebind_sources",
        "plan_load",
        "verify_run",
        "synthesize_table",
    }
)
MIXED = re.compile(
    r"\b(?:run|execute|jalankan|eksekusi|delegate|delegasikan|subagent|explorer|builder|loader|orchestrator|simpan|save|apply|hapus|delete|versi|version|v\d+|profiling|profile|join|transform|export|ekspor)\b",
    re.IGNORECASE,
)


TAIL = r"(?:\?|\.)?(?:\s*(?:jawab angka saja|answer with the number only)[.!]?)?"
WHERE = r"(?:\s+(?:di|pada|dalam|in|of|for))?\s+(F\d+)"
PROFILE = [
    (
        "rows",
        re.compile(
            rf"(?:berapa (?:jumlah )?baris(?: data)?|how many (?:data )?rows){WHERE}{TAIL}",
            re.IGNORECASE,
        ),
    ),
    (
        "duplicates",
        re.compile(
            rf"(?:berapa (?:jumlah )?baris duplikat|how many duplicate rows){WHERE}{TAIL}",
            re.IGNORECASE,
        ),
    ),
    (
        "distinct",
        re.compile(
            rf"(?:berapa (?:jumlah )?nilai unik(?: kolom)?|how many distinct values (?:of|in)(?: column)?) (.+?){WHERE}{TAIL}",
            re.IGNORECASE,
        ),
    ),
    (
        "mean",
        re.compile(
            rf"(?:berapa (?:nilai )?rata-rata(?: kolom)?|what is the mean of(?: column)?) (.+?){WHERE}{TAIL}",
            re.IGNORECASE,
        ),
    ),
    (
        "min",
        re.compile(
            rf"(?:berapa (?:nilai )?minimum(?: kolom)?|what is the minimum of(?: column)?) (.+?){WHERE}{TAIL}",
            re.IGNORECASE,
        ),
    ),
    (
        "max",
        re.compile(
            rf"(?:berapa (?:nilai )?maksimum(?: kolom)?|what is the maximum of(?: column)?) (.+?){WHERE}{TAIL}",
            re.IGNORECASE,
        ),
    ),
]


BUILD = re.compile(
    r"(?:(?:tolong|mohon|please)\s+)?(?:tambahkan|tambah|buat|buatkan|add|create)\b.*\b(?:output|langkah|step)\b",
    re.IGNORECASE | re.DOTALL,
)
EXPLORE_ML = re.compile(
    r"(?:analisis|periksa|profilkan) (?:data )?(F[1-9][0-9]{0,5}),? (?:lalu|dan|kemudian) "
    r"(?:siapkan|buat) (?:data )?ML(?: untuk (?:memprediksi|prediksi) ([\w]+))? dari ([\w]+)"
    r" dengan (?:data )?uji ([1-9][0-9]?)%(?: dan validasi ([1-9][0-9]?)%)?"
    r"(?:[.;] kolom ([\w]+) baru tersedia setelah prediksi)?\.?",
    re.IGNORECASE,
)
EXPLORE_QUALITY = re.compile(
    r"(?:periksa|analisis|profilkan) (?:kualitas |profil )?(F[1-9][0-9]*) (?:untuk|pada) (?:tabel )?([a-z_][a-z0-9_]*),? "
    r"(?:lalu|dan|kemudian) (?:usulkan|rekomendasikan) (?:pemeriksaan|cek) (?:untuk )?(?:nilai kosong|null) dan (?:baris )?duplikat (?:yang ditemukan|berdasarkan profil)\.?",
    re.IGNORECASE,
)
EXPLORE_BUILD = re.compile(
    r"(?:periksa|baca|lihat) (?:tipe kolom|skema) (F[1-9][0-9]*),? (?:lalu|kemudian|dan) "
    r"(?:buat|tambahkan) output ([a-z_][a-z0-9_]*) (?:berisi )?hanya kolom (numerik|angka|teks) dari ([a-z_][a-z0-9_]*)\.?",
    re.IGNORECASE,
)
CONDITIONAL_LOAD = re.compile(
    r"[.;,]?\s+(?:jika|bila) (?:lolos|layak),? (?:rencanakan|siapkan rencana) load "
    r"([a-z_][a-z0-9_]*) ke (snowflake|bigquery|databricks) (?:tabel|table) ([a-z_][a-z0-9_]*) mode (append|replace)\.?$",
    re.IGNORECASE | re.ASCII,
)
WORKFLOW = re.compile(
    r"\s+(?:dan|lalu|serta|kemudian)\s+(?:(?:tambahkan|buat|pasang)\s+)?"
    r"(?:pemeriksaan|cek|check)\s+(?:row_count|jumlah baris)\s+"
    r"(?:minimal|minimum|setidaknya)\s+([1-9][0-9]{0,17})\s+baris[, ]+"
    r"(?:dengan\s+)?(?:severity\s+)?(warn|error)\s+(?:pada|untuk|di)\s+"
    r"(?:langkah|step) baru(?: untuk output (?:itu|tersebut))?\.?$",
    re.IGNORECASE,
)
BUILD_DENY = re.compile(
    r"\b(?:run|execute|jalankan|eksekusi|simpan|save|apply|terapkan|delegate|delegasikan|subagent|explorer|loader|orchestrator|cek|pemeriksaan|checks?|ml|train|load|muat|sumber|source|hapus|remove|delete)\b",
    re.IGNORECASE,
)

ML = re.compile(
    r"(?:(?:tolong|mohon|please)\s+)?(?:siapkan|buat|buatkan|susun|prepare|create|set up)\b.*\b(?:ml|machine learning|data latih|training data|train/test|split)\b",
    re.IGNORECASE | re.DOTALL,
)
ML_DENY = re.compile(
    r"\b(?:run|execute|jalankan|eksekusi|simpan|save|apply|terapkan|delegate|delegasikan|subagent|load|muat|hapus|remove|delete|cek|pemeriksaan|checks?|skor|score|latih model|train a model)\b",
    re.IGNORECASE,
)
QUALITY_LOAD = re.compile(
    r"(?:periksa|cek|evaluasi) (?:hasil )?kualitas (?:run|eksekusi) terakhir[,.]? "
    r"(?:jika|bila) (?:layak|lolos|memenuhi syarat),? (?:rencanakan|siapkan rencana) load "
    r"(?P<output>[a-z_]\w*) ke (?P<platform>snowflake|bigquery|databricks)"
    r"(?: (?:database|project|catalog) [\w-]+ (?:schema|dataset) [\w-]+(?: stage @[\w.]+)?)?\.?",
    re.IGNORECASE,
)
LOAD = re.compile(
    r"(?:(?:tolong|mohon|please)\s+)?(?:rencanakan|buat(?:kan)? rencana|siapkan rencana|plan)\b.*\b(?:load|muat|pemuatan)\b",
    re.IGNORECASE | re.DOTALL,
)
LOAD_DENY = re.compile(
    r"\b(?:run|execute|jalankan|eksekusi|simpan|save|apply|terapkan|delegate|delegasikan|subagent|hapus|remove|delete|ubah|edit|cek|verify|verifikasi)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class RequestPlan:
    scope: RequestScope
    factual: bool
    route: str = "orchestrator"
    tool: str | None = None
    file_id: str = ""
    kind: str = ""
    metric: str = ""
    column: str = ""
    source: str = ""
    output: str = ""
    test_pct: int = 0
    validation_pct: int = 0
    unavailable: str = ""

    @classmethod
    def build(
        cls,
        evidence: Evidence,
        tools: dict,
        *,
        standalone: bool,
        quality: bool,
        focused: bool,
        facts: bool = False,
        builder: bool = False,
        builder_quality: bool = False,
        builder_quality_loader: bool = False,
        multi_source: bool = False,
        explorer_builder: bool = False,
        explorer_quality: bool = False,
        explorer_ml: bool = False,
        ml: bool = False,
        load: bool = False,
        quality_loader: bool = False,
    ) -> RequestPlan:
        base = cls(evidence.scope, bool(evidence.intent or evidence.quality))
        text = evidence.request.strip()
        open_change = (
            standalone
            and not evidence.scope.no_tools
            and not evidence.scope.read_only
            and not evidence.quality
        )
        if (
            multi_source
            and open_change
            and {"edit_spec", "validate_spec", "node_catalog"} <= tools.keys()
            and is_request(text)
        ):
            return cls(base.scope, False, "multi_source", "edit_spec")
        if (
            explorer_ml
            and open_change
            and {"edit_spec", "validate_spec", "ml_candidates"} <= tools.keys()
        ):
            audit = EXPLORE_ML.fullmatch(text)
            if audit:
                return cls(
                    base.scope,
                    False,
                    "explore_ml",
                    "edit_spec",
                    file_id=audit[1].upper(),
                    column=audit[2] or "",
                    source=audit[3],
                    test_pct=int(audit[4]),
                    validation_pct=int(audit[5] or 0),
                    unavailable=audit[6] or "",
                )
        if (
            explorer_quality
            and open_change
            and {"edit_spec", "validate_spec", "workbook_map", "list_files", "profile_region"}
            <= tools.keys()
        ):
            audit = EXPLORE_QUALITY.fullmatch(text)
            if audit:
                return cls(
                    base.scope,
                    False,
                    "explore_quality",
                    "edit_spec",
                    file_id=audit[1].upper(),
                    source=audit[2],
                )
        if (
            explorer_builder
            and open_change
            and {"edit_spec", "workbook_map", "list_files", "validate_spec", "node_catalog"}
            <= tools.keys()
        ):
            selection = EXPLORE_BUILD.fullmatch(text)
            if selection:
                return cls(
                    base.scope,
                    False,
                    "explore_build",
                    "edit_spec",
                    file_id=selection[1].upper(),
                    output=selection[2],
                    metric=selection[3].lower(),
                    source=selection[4],
                )
        destination = (
            CONDITIONAL_LOAD.search(text) if builder_quality_loader and open_change else None
        )
        if destination and {"edit_spec", "validate_spec", "node_catalog"} <= tools.keys():
            base_request = text[: destination.start()]
            check = WORKFLOW.search(base_request)
            if (
                check
                and BUILD.match(base_request[: check.start()])
                and re.findall(r"\b(?i:output)\s+([a-zA-Z_]\w*)", base_request[: check.start()])
                == [destination[1]]
                and not BUILD_DENY.search(base_request[: check.start()])
            ):
                return cls(base.scope, False, "build_quality", "edit_spec", output=destination[1])
        match = WORKFLOW.search(text) if builder_quality and open_change else None
        if (
            match
            and "edit_spec" in tools
            and BUILD.match(text[: match.start()])
            and not BUILD_DENY.search(text[: match.start()])
        ):
            return cls(base.scope, False, "build_quality", "edit_spec")
        if (
            ml
            and open_change
            and "edit_spec" in tools
            and ML.match(text)
            and not ML_DENY.search(text)
        ):
            return cls(base.scope, False, "ml", "edit_spec")
        if quality_loader and open_change and {"plan_load", "last_run"} <= tools.keys():
            match = QUALITY_LOAD.fullmatch(text)
            if match:
                return cls(base.scope, False, "quality_load", "plan_load", output=match["output"])
        if (
            load
            and standalone
            and not evidence.scope.read_only
            and not evidence.scope.no_tools
            and "plan_load" in tools
            and LOAD.match(text)
            and not LOAD_DENY.search(text)
        ):
            return cls(base.scope, False, "load", "plan_load")
        if (
            builder
            and standalone
            and not evidence.scope.no_tools
            and not evidence.scope.read_only
            and not evidence.quality
            and "edit_spec" in tools
            and BUILD.match(text)
            and not BUILD_DENY.search(text)
        ):
            return cls(base.scope, False, "build", "edit_spec")
        if not standalone or evidence.scope.no_tools or MIXED.search(text):
            return base
        if quality and evidence.draft_checks and "get_spec" in tools:
            return cls(base.scope, True, "quality", "get_spec")
        if focused and facts and not evidence.intent and "profile_region" in tools:
            for metric, pattern in PROFILE:
                if match := pattern.fullmatch(text):
                    groups = match.groups()
                    column = groups[0].strip() if len(groups) == 2 else ""
                    return cls(
                        base.scope,
                        True,
                        "explorer",
                        "profile_region",
                        groups[-1].upper(),
                        "profile",
                        metric,
                        column,
                    )
        if not focused or not evidence.intent:
            return base
        patterns = {
            "filter": r"(?:apa |what is (?:the )?)?(?:kondisi filter|filter (?:condition|predicate))(?: for)? [\w-]+(?: pada spec tersimpan| in the saved spec)?",
            "outputs": r"(?:apa |tampilkan |show )?(?:input output|output inputs|input setiap output|inputs for all outputs)",
            "csv": r"(?:sebutkan |tampilkan |show )?(?:nama csv dan kolom|csv filename and columns)(?: for)? F\d+",
            "types": r"(?:apa |sebutkan |tampilkan |show )?(?:the )?(?:tipe kolom|tipe data kolom|column types)(?: for| pada| di)? F\d+",
        }
        if evidence.intent not in patterns or not re.fullmatch(
            patterns[evidence.intent] + r"[.!?]?", text, re.IGNORECASE
        ):
            return base
        role, tool = (
            ("explorer", "workbook_map")
            if evidence.intent in {"csv", "types"}
            else ("builder", "get_spec")
        )
        file_id = re.findall(r"F\d+", text, re.IGNORECASE)[-1].upper() if role == "explorer" else ""
        if tool not in tools:
            return base
        return cls(base.scope, True, role, tool, file_id, evidence.intent)

    def accepts_arguments(self, arguments: str) -> bool:
        try:
            args = json.loads(arguments)
        except ValueError:
            return False
        if not isinstance(args, dict):
            return False
        if self.file_id:
            return str(args.get("file", "")).upper() == self.file_id and args.get("offset", 0) == 0
        return args.get("version", 0) == 0

    def delegated(self, task: str) -> RequestPlan:
        child = RequestScope.parse(task)
        parent = self.scope
        return RequestPlan(
            RequestScope(
                parent.read_only or child.read_only,
                parent.no_run or child.no_run,
                parent.no_tools or child.no_tools,
            ),
            self.factual,
        )

    def allowed(self, tools: dict[str, Callable]) -> dict[str, Callable]:
        if self.scope.no_tools:
            return {}
        return {
            name: fn
            for name, fn in tools.items()
            if (not self.tool or name == self.tool)
            and (not self.factual or name not in FACT_DENIED)
            and (not self.scope.read_only or name in READ_ONLY)
            and (not self.scope.no_run or name != "request_run")
        }

    def rejects(self, names: Iterable[str], tools: dict) -> bool:
        restricted = (
            self.scope.no_tools or self.scope.no_run or self.scope.read_only or self.factual
        )
        return restricted and any(name not in tools for name in names)
