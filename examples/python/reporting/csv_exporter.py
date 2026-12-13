import csv
from io import StringIO

from .exporter import Exporter
from .order import Order


class CsvExporter(Exporter[Order]):
    def export(self, item: Order) -> str:
        buffer = StringIO()
        writer = csv.writer(buffer, lineterminator="\n")
        writer.writerow(["number", "total"])
        writer.writerow([item.number, f"{item.total:.2f}"])
        return buffer.getvalue()
