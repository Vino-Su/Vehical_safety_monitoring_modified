import openpyxl

path = r"D:\claude_code_coding\智能网联汽车安全监测平台\05-参考文件\企业评分办法拆解12.3.xlsx"
out = r"D:\claude_code_coding\智能网联汽车安全监测平台\.codex_tmp\score_xlsx_dump.md"
wb = openpyxl.load_workbook(path, data_only=True)
ws = wb["Sheet1"]
lines = []
for i, row in enumerate(ws.iter_rows(min_row=1, max_row=ws.max_row, max_col=4), start=1):
    vals = ["" if c.value is None else str(c.value).replace("\n", "\\n") for c in row]
    lines.append(f"R{i}: " + " | ".join(vals))
open(out, "w", encoding="utf-8").write("\n".join(lines))