"""Extract narration in EPUB spine order. No extraction to disk, links or active content."""

import io
import posixpath
import zipfile
import zlib
from urllib.parse import unquote, urlsplit
from xml.etree.ElementTree import ParseError

from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import fromstring


def _name(node):
    return node.tag.rsplit("}", 1)[-1].lower()


def _text(node):
    parts = []

    def visit(item):
        if _name(item) in {"nav", "aside", "script", "style", "svg", "audio", "video", "noscript"}:
            return
        parts.append(item.text or "")
        for child in item:
            if _name(child) == "br":
                parts.append(" ")
            visit(child)
            parts.append(child.tail or "")

    visit(node)
    return " ".join("".join(parts).split())


def _blocks(node):
    tag = _name(node)
    if tag in {"nav", "aside", "script", "style", "svg", "audio", "video", "noscript"}:
        return
    if tag in {"p", "li", "pre", "h1", "h2", "h3", "h4", "h5", "h6"}:
        yield tag, _text(node)
        return
    # Some EPUBs use bare divs or inline spans instead of paragraphs.
    if not any(
        _name(c) in {"p", "section", "article", "div", "ol", "ul", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"}
        for c in node
    ):
        yield "p", _text(node)
        return
    if (node.text or "").strip():
        yield "p", node.text.strip()
    for child in node:
        yield from _blocks(child)
        if (child.tail or "").strip():
            yield "p", child.tail.strip()


def _passages(paragraphs):
    # Blank lines delimit editable Studio passages. Group short paragraphs to
    # avoid a separate synthesis job and editor for every line of dialogue.
    current = ""
    for text in paragraphs:
        if current and len(current) + len(text) + 1 > 700:
            yield current
            current = ""
        current = current + "\n" + text if current else text
    if current:
        yield current


def _finish_chapter(chapters, heading, paragraphs):
    if paragraphs:
        chapters.append(
            {
                "title": heading[:120] or f"Chapter {len(chapters) + 1}",
                "text": "\n\n".join(_passages(paragraphs)),
            }
        )
        paragraphs.clear()


def parse_epub(data):
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as book:
            if len(book.infolist()) > 10000:
                raise ValueError("This EPUB has too many entries.")
            remaining = 24 * 1024 * 1024

            def xml(path):
                nonlocal remaining
                entry = book.getinfo(path)
                if entry.flag_bits & 1:
                    raise ValueError("Choose an unencrypted EPUB.")
                if entry.file_size > min(remaining, 6 * 1024 * 1024):
                    raise ValueError("EPUB text is too large. Import a smaller section.")
                chunk = book.read(entry)
                remaining -= len(chunk)
                root = fromstring(chunk)
                stack = [(root, 0)]
                while stack:
                    node, depth = stack.pop()
                    if depth > 96:
                        raise ValueError("EPUB markup is too deeply nested.")
                    stack.extend((child, depth + 1) for child in node)
                return root

            container = xml("META-INF/container.xml")
            opf = next(x.attrib["full-path"] for x in container.iter() if _name(x) == "rootfile")
            package = xml(opf)
            title = next((_text(n) for n in package.iter() if _name(n) == "title"), "")
            manifest = {n.get("id"): n for n in package.iter() if _name(n) == "item"}
            chapters = []
            for ref in package.iter():
                if _name(ref) != "itemref" or ref.get("linear") == "no":
                    continue
                item = manifest[ref.attrib["idref"]]
                if "nav" in item.get("properties", "").split():
                    continue
                if item.get("media-type") not in {"application/xhtml+xml", "text/html"}:
                    continue
                href = urlsplit(item.attrib["href"])
                if href.scheme or href.netloc:
                    raise ValueError("The book references an external chapter. Choose a self-contained EPUB.")
                path = posixpath.normpath(posixpath.join(posixpath.dirname(opf), unquote(href.path)))
                page = xml(path)
                body = next((n for n in page.iter() if _name(n) == "body"), None)
                if body is None:
                    continue
                heading = ""
                paragraphs = []

                for tag, text in _blocks(body):
                    if not text:
                        continue
                    if tag.startswith("h") and (tag in {"h1", "h2"} or not paragraphs):
                        _finish_chapter(chapters, heading, paragraphs)
                        heading = text
                    else:
                        paragraphs.append(text)
                _finish_chapter(chapters, heading, paragraphs)

            if not chapters:
                raise ValueError("No readable chapters found. Try a text-based, unencrypted EPUB.")
            return {"title": title[:200], "chapters": chapters}
    except (
        zipfile.BadZipFile,
        KeyError,
        StopIteration,
        ParseError,
        DefusedXmlException,
        RuntimeError,
        OverflowError,
        LookupError,
        EOFError,
        zlib.error,
    ) as exc:
        raise ValueError("Could not read this book. Choose a valid, unencrypted EPUB.") from exc
