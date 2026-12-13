from typing import Protocol, TypeVar


T = TypeVar("T", contravariant=True)


class Exporter(Protocol[T]):
    def export(self, item: T) -> str: ...
