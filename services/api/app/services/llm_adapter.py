from typing import Any, Protocol

from pydantic import BaseModel, Field

from app.core.config import settings
from app.schemas.analysis import PROMPT_VERSION, SCHEMA_VERSION, AnalysisResult
from app.services.analysis_service import (
    DeterministicAnalyzer,
    stable_hash,
)


class ProviderClient(Protocol):
    def analyze(self, payload: dict[str, Any]) -> dict[str, Any]:
        ...


class LLMAdapterConfig(BaseModel):
    provider: str = "disabled"
    model_name: str = "local-rules"
    timeout_seconds: int = Field(default=30, gt=0)
    max_input_chars: int = Field(default=12000, gt=0)
    prompt_version: str = PROMPT_VERSION
    schema_version: str = SCHEMA_VERSION


class LLMAdapter:
    def __init__(
        self,
        *,
        config: LLMAdapterConfig | None = None,
        provider_client: ProviderClient | None = None,
        deterministic_analyzer: DeterministicAnalyzer | None = None,
    ) -> None:
        self.config = config or LLMAdapterConfig(
            provider=settings.ai_provider or "disabled",
            model_name=settings.ai_model or "local-rules",
            timeout_seconds=settings.ai_timeout_seconds,
            max_input_chars=settings.ai_max_input_chars,
        )
        self.provider_client = provider_client
        self.deterministic_analyzer = deterministic_analyzer or DeterministicAnalyzer()

    def analyze(self, evidence: list[dict[str, Any]]) -> AnalysisResult:
        if self.config.provider == "disabled" or self.provider_client is None:
            return self._deterministic(evidence, provider="disabled", model_name="local-rules")

        payload = self._provider_payload(evidence)
        try:
            provider_result = self.provider_client.analyze(payload)
        except Exception as exc:
            result = self._deterministic(evidence, provider="fallback", model_name="local-rules")
            result.confidence = min(result.confidence, 0.59)
            result.fallback_used = True
            result.fallback_reason = "provider_error"
            result.provider_error = exc.__class__.__name__
            result.output_hash = stable_hash(result.model_dump(exclude={"output_hash"}))
            return result

        confidence = max(0.0, min(1.0, float(provider_result.get("confidence") or 0.0)))
        return AnalysisResult(
            summary=str(provider_result.get("summary") or ""),
            opportunities=provider_result.get("opportunities") or [],
            risks=provider_result.get("risks") or [],
            citations=provider_result.get("citations") or [],
            confidence=confidence,
            input_hash=stable_hash(evidence),
            output_hash=stable_hash(provider_result),
            model_provider=self.config.provider,
            model_name=self.config.model_name,
            prompt_version=self.config.prompt_version,
            schema_version=self.config.schema_version,
            review_status="ai_only",
        )

    def _deterministic(self, evidence: list[dict[str, Any]], *, provider: str, model_name: str) -> AnalysisResult:
        result = self.deterministic_analyzer.analyze(evidence)
        result.model_provider = provider
        result.model_name = model_name
        result.prompt_version = self.config.prompt_version
        result.schema_version = self.config.schema_version
        result.review_status = "ai_only"
        result.output_hash = stable_hash(result.model_dump(exclude={"output_hash"}))
        return result

    def _provider_payload(self, evidence: list[dict[str, Any]]) -> dict[str, Any]:
        evidence_text = "\n".join(str(item.get("quote_text") or item.get("claim") or "") for item in evidence)
        return {
            "prompt_version": self.config.prompt_version,
            "schema_version": self.config.schema_version,
            "timeout_seconds": self.config.timeout_seconds,
            "model_name": self.config.model_name,
            "evidence_text": evidence_text[: self.config.max_input_chars],
            "evidence": evidence,
        }
