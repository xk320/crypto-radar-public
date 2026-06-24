from pydantic import BaseModel, Field

from app.schemas.project import ScoreComponent
from app.services.analysis_service import AnalysisResult


class ScoreResult(BaseModel):
    total_score: float = Field(ge=0, le=100)
    recommendation: str
    score_components: list[ScoreComponent]
    rationale: str


class ScoringService:
    DIMENSION_WEIGHTS = {
        "heat": 0.14,
        "trust": 0.12,
        "fundamental": 0.12,
        "opportunity": 0.18,
        "cost": 0.1,
        "risk": 0.14,
        "timing": 0.1,
        "capital_efficiency": 0.1,
    }

    def score(self, analysis: AnalysisResult) -> ScoreResult:
        opportunity_count = len(analysis.opportunities)
        risk_count = len(analysis.risks)
        has_airdrop = any(item.opportunity_type == "airdrop" for item in analysis.opportunities)
        has_testnet = any(item.opportunity_type == "testnet" for item in analysis.opportunities)

        raw_scores = {
            "heat": 60 + opportunity_count * 10,
            "trust": 55 + len(analysis.citations) * 6,
            "fundamental": 62,
            "opportunity": 50 + opportunity_count * 16,
            "cost": 78 if has_testnet else 65,
            "risk": 78 - risk_count * 22,
            "timing": 82 if has_testnet or has_airdrop else 60,
            "capital_efficiency": 84 if has_airdrop or has_testnet else 62,
        }
        normalized_scores = {key: max(0, min(100, value)) for key, value in raw_scores.items()}
        components = [
            ScoreComponent(
                dimension=dimension,
                score=round(score, 2),
                weight=weight,
                rationale=_rationale_for(dimension=dimension, score=score),
                confidence=analysis.confidence,
            )
            for dimension, weight in self.DIMENSION_WEIGHTS.items()
            for score in [normalized_scores[dimension]]
        ]
        total_score = round(
            sum(component.score * component.weight for component in components),
            2,
        )

        return ScoreResult(
            total_score=total_score,
            recommendation=_recommendation_for(total_score=total_score, risk_score=normalized_scores["risk"]),
            score_components=components,
            rationale=f"Score based on {opportunity_count} opportunities, {risk_count} risks, and {len(analysis.citations)} citations.",
        )


def _recommendation_for(*, total_score: float, risk_score: float) -> str:
    if total_score >= 75 and risk_score >= 55:
        return "do_today"
    if total_score >= 55:
        return "watch"
    return "reject"


def _rationale_for(*, dimension: str, score: float) -> str:
    return f"{dimension} score is {round(score, 2)} based on deterministic MVP rules."
