from app.connectors.base import SourceConnector, SourceObservation


class DeterministicWebSourceConnector(SourceConnector):
    def __init__(self, *, source_type: str) -> None:
        self.source_type = source_type

    def collect(self, *, query_text: str, entry_url: str | None = None) -> list[SourceObservation]:
        url = entry_url or f"https://example.invalid/search?q={query_text.replace(' ', '+')}"
        return [
            SourceObservation(
                source_type=self.source_type,
                url=url,
                title=f"{query_text} public source",
                content_text=f"{query_text} mainnet public ecosystem evidence from {self.source_type}.",
            )
        ]
