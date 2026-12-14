from dataclasses import dataclass

from ..receipt import Receipt
from .attachments.order_csv import order_csv


@dataclass(frozen=True)
class EmailDraft:
    recipient: str
    receipt: Receipt

    def preview(self) -> str:
        attachment = order_csv(self.receipt)
        return (
            f"To: {self.recipient}\n"
            f"Subject: Your receipt for {self.receipt.order.number}\n\n"
            f"{self.receipt.render()}\n\n"
            f"Attachment: {attachment.filename}\n{attachment.content}"
        )
