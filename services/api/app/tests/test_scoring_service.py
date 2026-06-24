from app.services.analysis_service import DeterministicAnalyzer
from app.services.scoring_service import ScoringService


def test_scoring_service_returns_stable_dimensions_and_total() -> None:
    analysis = DeterministicAnalyzer().analyze(
        [{"id": "ev-1", "quote_text": "testnet airdrop no KYC", "source_url": "https://example.invalid"}]
    )

    result = ScoringService().score(analysis)

    assert set(component.dimension for component in result.score_components) == {
        "heat",
        "trust",
        "fundamental",
        "opportunity",
        "cost",
        "risk",
        "timing",
        "capital_efficiency",
    }
    assert 0 <= result.total_score <= 100
    assert result.recommendation in {"do_today", "watch", "reject"}
    assert result.rationale


def test_scoring_service_penalizes_kyc_risk() -> None:
    no_kyc = DeterministicAnalyzer().analyze([{"id": "ev-1", "quote_text": "testnet airdrop", "source_url": None}])
    with_kyc = DeterministicAnalyzer().analyze([{"id": "ev-1", "quote_text": "testnet airdrop KYC", "source_url": None}])

    no_kyc_score = ScoringService().score(no_kyc)
    with_kyc_score = ScoringService().score(with_kyc)

    assert with_kyc_score.total_score < no_kyc_score.total_score
