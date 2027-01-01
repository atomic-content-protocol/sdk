"""Check the receipts of Atomic Content Objects. Python standard library only, written from the spec:
https://www.atomiccontentprotocol.org/spec/implement/
"""

import hashlib
import re
import unicodedata
from datetime import datetime

# The characters trimmed before hashing. str.strip() alone trims a different set.
WHITESPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
    "\u2028\u2029\u202f\u205f\u3000\ufeff"
)


def normalise(text):
    return unicodedata.normalize("NFC", text.replace("\r\n", "\n").replace("\r", "\n").strip(WHITESPACE))


def content_hash(text):
    return "sha256:" + hashlib.sha256(normalise(text).encode("utf-8")).hexdigest()


def units(text):
    """Length in UTF-16 code units, which is what receipt offsets count."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def cut(text, start, end):
    """The text between two UTF-16 offsets."""
    return text.encode("utf-16-le", "surrogatepass")[start * 2 : end * 2].decode("utf-16-le", "surrogatepass")


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _offsets_fit(receipt):
    quote, start, end = receipt.get("quote"), receipt.get("start"), receipt.get("end")
    return (
        isinstance(quote, str)
        and quote != ""
        and _is_int(start)
        and _is_int(end)
        and start >= 0
        and end - start == units(quote)
    )


def _is_timestamp(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)", value, re.ASCII
    ):
        return False
    try:
        datetime.fromisoformat(value[:19])
    except ValueError:
        return False
    return True


def is_well_formed(receipt):
    return (
        isinstance(receipt, dict)
        and _offsets_fit(receipt)
        and units(receipt["quote"]) <= 600
        and isinstance(receipt.get("url"), str)
        and re.fullmatch(r"https?://\S+", receipt["url"], re.IGNORECASE) is not None
        and _is_timestamp(receipt.get("read_at"))
        and isinstance(receipt.get("extractor"), str)
        and receipt["extractor"] != ""
        and isinstance(receipt.get("content_hash"), str)
        and re.fullmatch(r"sha256:[0-9a-f]{64}", receipt["content_hash"]) is not None
    )


def verify(receipt, source_text):
    """Check a receipt against the text it was made from."""
    text = normalise(source_text)
    if not _offsets_fit(receipt) or receipt["end"] > units(text) or not isinstance(receipt.get("content_hash"), str):
        return "malformed"
    if content_hash(source_text) != receipt["content_hash"]:
        return "hash_mismatch"
    if cut(text, receipt["start"], receipt["end"]) != receipt["quote"]:
        return "quote_mismatch"
    return "ok"


def _states(quote, text):
    """The exact quote is in the text, and the match does not cut a number in half."""
    before = r"(?<!\d)(?<!\d[.,'\u2019])" if re.match(r"\d", quote) else ""
    after = r"(?![.,'\u2019]?\d)" if re.search(r"\d\Z", quote) else ""
    return re.search(before + re.escape(quote) + after, text) is not None


def recheck(receipt, page):
    """Check a receipt against its page read now. `page` is None when the page could not be read or judged,
    otherwise a dict with `text`, `extractor` and, when only part of the page was read, `truncated`."""
    if not is_well_formed(receipt) or page is None:
        return "cannot_check"
    same_extractor = receipt["extractor"] == page["extractor"]
    if same_extractor and verify(receipt, page["text"]) == "ok":
        return "verified"
    if _states(receipt["quote"], normalise(page["text"])):
        return "still_stated"
    if page.get("truncated") or not same_extractor:
        return "cannot_check"
    return "gone"


def _words(text):
    """Runs of letters, numbers and marks, joined by inner apostrophes, folded for comparison."""
    words, word = [], ""
    text = normalise(text)
    for i, char in enumerate(text):
        if unicodedata.category(char)[0] in "LNM":
            word += char
        elif char in "'\u2019" and word and i + 1 < len(text) and unicodedata.category(text[i + 1])[0] in "LNM":
            word += char
        elif word:
            words.append(word)
            word = ""
    if word:
        words.append(word)
    return [unicodedata.normalize("NFKC", w).lower().replace("\u2019", "'") for w in words]


def is_stated_in(value, quote):
    """Every word and number of a fact's value is in its quote."""
    words = _words(value)
    return bool(words) and set(words) <= set(_words(quote))
