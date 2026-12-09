# -*- coding: utf-8 -*-
import re

src = r"D:\claude_code_coding\智能网联汽车安全监测平台\03-高保真页面\monitor\service\evaluation.html"
dst = r"D:\claude_code_coding\智能网联汽车安全监测平台\.codex_tmp\evaluation_inline.js"

html = open(src, encoding="utf-8").read()
blocks = re.findall(r"<script>(.*?)</script>", html, re.S)
open(dst, "w", encoding="utf-8").write("\n;\n".join(blocks))
print("blocks", len(blocks), "chars", sum(len(b) for b in blocks))