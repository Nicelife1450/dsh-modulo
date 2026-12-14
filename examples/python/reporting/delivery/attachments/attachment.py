from dataclasses import dataclass


@dataclass(frozen=True)
class Attachment:
    filename: str
    content: str
