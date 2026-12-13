"""Print a receipt and export the same order as CSV."""

from decimal import Decimal

from reporting.csv_exporter import CsvExporter
from reporting.exporter import Exporter
from reporting.order import Order
from reporting.receipt import Receipt


def main() -> None:
    receipt = Receipt(Order("A-1042", Decimal("42.50")))
    exporter: Exporter[Order] = CsvExporter()
    print(receipt.render())
    print()
    print(exporter.export(receipt.order), end="")


if __name__ == "__main__":
    main()
