"""Preview an email with a receipt and a CSV attachment, entirely offline."""

from decimal import Decimal

from reporting.delivery.email_draft import EmailDraft
from reporting.order import Order
from reporting.receipt import Receipt


def main() -> None:
    receipt = Receipt(Order("A-1042", Decimal("42.50")))
    draft = EmailDraft("buyer@example.com", receipt)
    print(draft.preview(), end="")


if __name__ == "__main__":
    main()
