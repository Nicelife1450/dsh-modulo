from dataclasses import dataclass

from .document import Document
from .order import Order


@dataclass(frozen=True)
class Receipt(Document):
    order: Order

    def render(self) -> str:
        title = self.heading(f"Receipt {self.order.number}")
        return f"{title}\nTotal USD {self.order.total:.2f}"
