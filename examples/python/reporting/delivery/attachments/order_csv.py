from ...csv_exporter import CsvExporter
from ...receipt import Receipt
from .attachment import Attachment


def order_csv(receipt: Receipt) -> Attachment:
    order = receipt.order
    content = CsvExporter().export(order)
    return Attachment(f"order-{order.number}.csv", content)
