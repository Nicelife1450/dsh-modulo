from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class Order:
    number: str
    total: Decimal
