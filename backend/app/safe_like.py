LIKE_ESCAPE = "\\"


def like_pattern(value: str) -> str:
    escaped = str(value).replace(LIKE_ESCAPE, LIKE_ESCAPE * 2)
    escaped = escaped.replace("%", LIKE_ESCAPE + "%")
    escaped = escaped.replace("_", LIKE_ESCAPE + "_")
    return f"%{escaped}%"
