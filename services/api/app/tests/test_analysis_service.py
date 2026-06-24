from app.services.analysis_service import DeterministicAnalyzer, stable_hash


def test_deterministic_analyzer_returns_required_contract() -> None:
    evidence = [
        {
            "id": "ev-1",
            "quote_text": "The project announced a testnet campaign and possible airdrop.",
            "source_url": "https://example.invalid/testnet",
        },
        {
            "id": "ev-2",
            "quote_text": "KYC may be required for some rewards.",
            "source_url": "https://example.invalid/kyc",
        },
    ]

    result = DeterministicAnalyzer().analyze(evidence)

    assert result.summary
    assert result.opportunities[0].opportunity_type == "testnet"
    assert {item.opportunity_type for item in result.opportunities} >= {"testnet", "airdrop"}
    assert result.risks[0].risk_type == "kyc"
    assert result.citations
    assert 0 <= result.confidence <= 1
    assert result.input_hash == stable_hash(evidence)
    assert result.output_hash


def test_deterministic_analyzer_preserves_citations() -> None:
    evidence = [{"id": "ev-1", "quote_text": "测试网任务已开放", "source_url": "https://example.invalid/cn"}]

    result = DeterministicAnalyzer().analyze(evidence)

    assert result.opportunities[0].citations == ["ev-1"]
    assert result.citations[0].source_url == "https://example.invalid/cn"


def test_deterministic_analyzer_archives_testnet_when_mainnet_is_live() -> None:
    evidence = [
        {
            "id": "ev-mainnet",
            "quote_text": "Public mainnet launched on 2025-11-24; old testnet tasks are no longer current.",
            "source_url": "https://docs.monad.xyz/",
        }
    ]

    result = DeterministicAnalyzer().analyze(evidence)

    assert {item.opportunity_type for item in result.opportunities} == {"mainnet_ecosystem"}
    assert result.opportunities[0].status == "watching"
    assert result.opportunities[0].tracking_decision == "watch"
    assert "归档测试网任务" in result.opportunities[0].recommended_action


def test_deterministic_analyzer_stops_tracking_anti_sybil_airdrop() -> None:
    evidence = [
        {
            "id": "ev-airdrop",
            "quote_text": "Airdrop settled, sybil filtered wallets received no reward and gas ROI was negative.",
            "source_url": "https://example.invalid/airdrop-settlement",
        }
    ]

    result = DeterministicAnalyzer().analyze(evidence)

    assert result.opportunities[0].opportunity_type == "airdrop"
    assert result.opportunities[0].status == "rejected"
    assert result.opportunities[0].tracking_decision == "stop_tracking"
    assert result.opportunities[0].stop_reason == "airdrop_anti_sybil_or_negative_roi"


def test_deterministic_analyzer_watches_unsettled_negative_airdrop_rumor() -> None:
    evidence = [
        {
            "id": "ev-rumor",
            "quote_text": "Community rumor: airdrop wallets may get no reward and ROI might be negative.",
            "source_url": "https://example.invalid/rumor",
        }
    ]

    result = DeterministicAnalyzer().analyze(evidence)

    assert result.opportunities[0].opportunity_type == "airdrop"
    assert result.opportunities[0].status == "watching"
    assert result.opportunities[0].tracking_decision == "watch"
    assert result.opportunities[0].stop_reason is None


def test_deterministic_analyzer_creates_mainnet_watch_without_testnet_keyword() -> None:
    evidence = [
        {
            "id": "ev-mainnet",
            "quote_text": "Monad mainnet public ecosystem evidence from official sources.",
            "source_url": "https://example.invalid/mainnet",
        }
    ]

    result = DeterministicAnalyzer().analyze(evidence)

    assert result.opportunities[0].opportunity_type == "mainnet_ecosystem"
    assert result.opportunities[0].status == "watching"
    assert result.opportunities[0].tracking_decision == "watch"
