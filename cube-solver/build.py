#!/usr/bin/env python3
"""index.html と js/css/vendor を 1 つの HTML (dist/index.html) にまとめる。

公開先が単一ファイルしか受け付けない場合 (claude.ai のアーティファクトなど) 向け。
Web Worker のコードは <script type="text/plain"> に埋め込み、実行時に Blob URL で起動する。
"""
import re
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"

WORKER_FILES = [
    "js/cubemodel.js", "js/analysis.js", "vendor/cubejs/cube.js", "vendor/cubejs/solve.js",
    "js/search4.js", "js/data_b2.js", "js/solver2.js", "js/solver4.js", "js/worker.js",
]


def read(p: str) -> str:
    return (ROOT / p).read_text(encoding="utf-8")


def escape_script(s: str) -> str:
    # </script> が中に現れても壊れないようにする
    return s.replace("</script", "<\\/script")


def main() -> None:
    html = read("index.html")
    css = read("css/style.css")
    html = re.sub(r'<link rel="stylesheet" href="css/style.css">', lambda m: "<style>\n" + css + "\n</style>", html)
    # manifest は単一ファイル版では外す
    html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', "")
    # ページ側スクリプト
    page_scripts = re.findall(r'<script src="(js/[^"]+)"></script>', html)
    inline = []
    for p in page_scripts:
        inline.append("<script>\n" + escape_script(read(p)) + "\n</script>")
    worker_src = "\n".join(read(p) for p in WORKER_FILES)
    worker_tag = '<script type="text/plain" id="worker-src">\n' + escape_script(worker_src) + "\n</script>\n" \
        + "<script>window.__WORKER_SRC__ = document.getElementById('worker-src').textContent;</script>"
    html = re.sub(r'(<script src="js/[^"]+"></script>\s*)+', lambda m: worker_tag + "\n" + "\n".join(inline) + "\n", html, count=1)
    DIST.mkdir(exist_ok=True)
    (DIST / "index.html").write_text(html, encoding="utf-8")
    size = (DIST / "index.html").stat().st_size
    print(f"wrote {DIST / 'index.html'} ({size/1024:.0f} KB)")


def build_learn() -> None:
    """learn/index.html (そろえかた教室) を 1 ファイル (dist/learn.html) にまとめる。"""
    html = read("learn/index.html")
    css = read("css/style.css") + "\n" + read("learn/learn.css")
    html = re.sub(r'<link rel="stylesheet" href="\.\./css/style\.css">\s*<link rel="stylesheet" href="learn\.css">', lambda m: "<style>\n" + css + "\n</style>", html)
    scripts = re.findall(r'<script src="([^"]+)"></script>', html)
    inline = []
    for p in scripts:
        path = p[3:] if p.startswith("../") else "learn/" + p
        inline.append("<script>\n" + escape_script(read(path)) + "\n</script>")
    html = re.sub(r'(<script src="[^"]+"></script>\s*)+', lambda m: "\n".join(inline) + "\n", html, count=1)
    # 単一ファイル版では解法アプリへのリンクを公開サイトに向ける
    html = html.replace('href="../index.html"', 'href="https://y1hashimoto.github.io/temporary/"')
    DIST.mkdir(exist_ok=True)
    (DIST / "learn.html").write_text(html, encoding="utf-8")
    size = (DIST / "learn.html").stat().st_size
    print(f"wrote {DIST / 'learn.html'} ({size/1024:.0f} KB)")


if __name__ == "__main__":
    main()
    build_learn()
