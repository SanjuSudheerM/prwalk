"""Tokens and enclosing symbols of one Python source read from stdin, as JSON. Never imports or runs it.

Output: {"tokens": [[startLine, endLine, text], ...] | null, "symbols": [[name, startLine, endLine], ...]}
Comments and layout are left out of tokens; indentation is kept as bare INDENT/DEDENT markers.
"""
import ast
import io
import json
import sys
import tokenize

SKIP = {tokenize.COMMENT, tokenize.NL, tokenize.ENCODING, tokenize.ENDMARKER}


def tokens(src):
    out = []
    depth, prev = 0, None
    for t in tokenize.generate_tokens(io.StringIO(src).readline):
        name = tokenize.tok_name[t.type]
        if name == "FSTRING_START":
            depth += 1
        if t.type in SKIP:
            continue
        # Inside an f-string spacing can be output (f"{x = }"), so keep the text between tokens.
        gap = t.line[prev.end[1]:t.start[1]] if depth and prev and prev.end[0] == t.start[0] else ""
        prev = t
        if name == "FSTRING_END":
            depth -= 1
        if t.type in (tokenize.INDENT, tokenize.DEDENT, tokenize.NEWLINE):
            out.append([t.start[0], t.end[0], tokenize.tok_name[t.type]])
        else:
            out.append([t.start[0], t.end[0], gap + t.string])
    return out


def symbols(src):
    kinds = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
    return [[n.name, n.lineno, n.end_lineno] for n in ast.walk(ast.parse(src)) if isinstance(n, kinds)]


def main():
    raw = sys.stdin.buffer.read()
    result = {"tokens": None, "symbols": []}
    try:
        # Anything but plain UTF-8 could make this script and Python itself read the file differently.
        if tokenize.detect_encoding(io.BytesIO(raw).readline)[0] not in ("utf-8", "utf-8-sig"):
            raise ValueError("declared encoding")
        src = raw.decode("utf-8")
    except (ValueError, SyntaxError):
        json.dump(result, sys.stdout)
        return
    try:
        result["tokens"] = tokens(src)
    except (tokenize.TokenError, SyntaxError, IndentationError):
        pass
    try:
        result["symbols"] = symbols(src)
    except (SyntaxError, ValueError, RecursionError):
        pass
    json.dump(result, sys.stdout)


if __name__ == "__main__":
    main()
