from pydantic import BaseModel


class SourceObservation(BaseModel):
    source_type: str
    url: str | None = None
    title: str
    content_text: str


class SourceConnector:
    def collect(self, *, query_text: str, entry_url: str | None = None) -> list[SourceObservation]:
        raise NotImplementedError
