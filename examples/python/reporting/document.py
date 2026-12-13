class Document:
    def heading(self, title: str) -> str:
        return f"{title}\n{'-' * len(title)}"
