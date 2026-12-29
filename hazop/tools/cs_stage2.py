# -*- coding: utf-8 -*-
"""CS-HAZOP演習 第2段：第1段（受講生レビュー済み）の採用行から原因→結果→影響のAND／ORと概略リスクを作成"""
import sys
from collections import OrderedDict, defaultdict
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from openpyxl.utils import get_column_letter as CL
from openpyxl.drawing.image import Image as XLImage

ST1, PR2, IMG, OUT = sys.argv[1:5]

FN = "Aptos"
NAVY = PatternFill("solid", fgColor="173B67")
LAB = PatternFill("solid", fgColor="F3F4F6")
PINK1 = PatternFill("solid", fgColor="F4A6C8")   # ① 制御ループ直接
PINK2 = PatternFill("solid", fgColor="FCE4EF")   # ② 誤操作誘発・監視改ざん
REV = PatternFill("solid", fgColor="FCE7F3")
RED = PatternFill("solid", fgColor="F8CBAD")
YEL = PatternFill("solid", fgColor="FFF2CC")
BLU = PatternFill("solid", fgColor="DDEBF7")
GRY = PatternFill("solid", fgColor="F2F2F2")
thin = Side(style="thin", color="A6A6A6")
BD = Border(left=thin, right=thin, top=thin, bottom=thin)
HF = Font(name=FN, size=10, bold=True, color="FFFFFF")
F10 = Font(name=FN, size=10)
F10B = Font(name=FN, size=10, bold=True)
TITLE = Font(name=FN, size=14, bold=True, color="173B67")
NOTE = Font(name=FN, size=10, color="404040")
REDF = Font(name=FN, size=10, bold=True, color="C00000")
WR = Alignment(wrap_text=True, vertical="top")
CEN = Alignment(wrap_text=True, vertical="center", horizontal="center")
FREQ = '0.0E+00" /年"'
QF = "0.00"


def cyber_fill(v):
    v = str(v or "")
    return PINK1 if v.startswith("①") else PINK2 if v.startswith("②") else None


def put(ws, r, c, v, fmt=None, fill=None, font=F10, al=WR):
    x = ws.cell(row=r, column=c, value=v)
    x.font = font; x.alignment = al; x.border = BD
    if fmt:
        x.number_format = fmt
    if fill:
        x.fill = fill
    return x


def header(ws, row, heads, widths, h=36):
    for j, (t, w) in enumerate(zip(heads, widths), 1):
        c = ws.cell(row=row, column=j, value=t)
        c.font = HF; c.fill = NAVY; c.alignment = CEN; c.border = BD
        if w:
            ws.column_dimensions[CL(j)].width = w
    ws.row_dimensions[row].height = h


def titles(ws, t, sub):
    ws["A1"] = t; ws["A1"].font = TITLE
    ws["A2"] = sub; ws["A2"].font = NOTE


# ---------------- 入力：第1段の採用行 ----------------
w1 = load_workbook(ST1, data_only=True)
ADOPT = ("採用", "選択")
cws = w1["03_原因事象"]
CH = [c.value for c in cws[5]][:15]
causes = OrderedDict()
for row in cws.iter_rows(min_row=6, values_only=True):
    if row[0] and str(row[13] or "").strip() in ADOPT:
        causes[row[0]] = dict(zip(range(15), row[:15]))
rws = w1["04_結果・影響"]
RH = [c.value for c in rws[5]][:17]
results = OrderedDict()
for row in rws.iter_rows(min_row=6, values_only=True):
    if row[0] and str(row[15] or "").strip() in ADOPT:
        results[row[0]] = dict(zip(range(17), row[:17]))

# ---------------- 物理的関係づけ（原因→結果） ----------------
# (原因ID, 結果ID, 伝播経路, シナリオ, 要確認の追加事項)
RUPT = "破裂に至るには設計圧力超過が必要。放圧装置の有無・容量は未提示（安全弁が機能する場合は破裂に至らない）"
L = []


def link(c, r, route, sc, chk=""):
    L.append(dict(c=c, r=r, route=route, sc=sc, chk=chk))


# Z1
link("C-006", "R-001", "Z1 内部（V-00）", "LC-002の測定値・設定値の不正変更でLV-002が全開側に操作される → V-00が過充満となり液満の状態で受入圧（約8 bar(a)）が作用 → V-00・送液配管のフランジ等から液状C4が外部へ漏えい")
link("C-006", "R-007", "Z1 内部（V-00）", "LC-002の不正変更でV-00が過充満・液満となり、受入圧が作用して原料槽が過圧 → 破損・破裂", RUPT)
link("C-011", "R-001", "Z1 内部（P-01吐出・B02）", "FC-001の不正変更でP-01出口の送液弁が閉側に操作される → P-01が締切運転となり液温上昇・シール損傷 → 送液配管・シール部から液状C4が漏えい")
link("C-017", "R-001", "Z2 B02入流 → Z1 P-01吐出", "FC-001のHMI表示・警報の改ざんにより運転員が供給量を過小に設定 → P-01が締切・最小流量以下で運転 → シール損傷で液状C4が漏えい")
link("C-097", "R-001", "Z7 内部（T-03塔底）→ B10 → Z1 V-00", "LC-303の不正変更で循環液弁が全開側に操作されT-03塔底液位が喪失 → T-03のガスがB10を通じて低圧のV-00へ吹き抜け → V-00が過圧し、フランジ等から液状C4が漏えい")
link("C-097", "R-007", "Z7 内部（T-03塔底）→ B10 → Z1 V-00", "LC-303の不正変更でT-03塔底液位が喪失し、H2を含むガスがB10からV-00へ吹き抜け → V-00が急激に過圧 → 破損・破裂", RUPT)
# Z2
link("C-011", "R-008", "Z1 P-01 → B02 → Z2 T-01", "FC-001の不正変更で送液弁が全開側に操作され、T-01への供給が過大 → T-01がフラッディングし塔底液位が上昇・過充満 → 塔頂系・ベントから炭化水素が外部へ放出")
link("C-017", "R-008", "Z2 B02入流 → Z2 T-01", "FC-001のHMI表示・警報の改ざんにより運転員が供給量を過大に設定 → T-01が過充満 → 炭化水素が外部へ放出")
link("C-018", "R-008", "Z2 内部（T-01塔頂）", "PC-101の不正変更でホットベーパーバイパスが開側に操作され、液張り凝縮器の凝縮面が液没 → T-01塔頂が過圧 → 炭化水素が外部へ放出")
link("C-023", "R-008", "Z2 内部（T-01還流）", "TC-105の不正変更で還流弁TV-105が誤操作され、還流喪失により塔頂蒸気量が増加して過圧、又は還流過大でフラッディング・過充満 → 炭化水素が外部へ放出")
link("C-029", "R-008", "Z2 B14 → Z2 T-01塔頂", "非凝縮ガス分析・HMI表示の改ざんで運転員がHV-101Vの排出を行わない → 非凝縮ガスが液張り凝縮器に蓄積し凝縮面が閉塞 → T-01塔頂が過圧し炭化水素が外部へ放出")
link("C-011", "R-015", "Z1 P-01 → B02 → Z2 T-01", "FC-001の不正変更でT-01への供給が過大となり塔が液満 → 供給継続による液圧で塔体・ノズルが過圧 → 破裂し可燃性C4を大量放出", RUPT)
link("C-017", "R-015", "Z2 B02入流 → Z2 T-01", "HMI改ざんによる過大供給でT-01が液満・過圧 → 塔体・ノズルが破裂し可燃性C4を大量放出", RUPT)
link("C-018", "R-015", "Z2 内部（T-01塔頂）", "PC-101の不正変更でT-01塔頂が過圧 → 塔体・ノズル・配管が設計圧力を超えて破裂し可燃性C4を大量放出", RUPT)
link("C-023", "R-015", "Z2 内部（T-01還流）", "TC-105の不正変更による還流喪失でT-01塔頂が過圧 → 塔体・配管が破裂し可燃性C4を大量放出", RUPT)
link("C-029", "R-015", "Z2 B14 → Z2 T-01塔頂", "非凝縮ガス排出の不実施で塔頂が過圧 → 塔体・配管が破裂し可燃性C4を大量放出", RUPT)
# Z3
link("C-033", "R-017", "Z3 内部（T-02塔頂）", "PC-201の不正変更でホットベーパーバイパスが誤操作され凝縮面が液没 → T-02・D-201が過圧 → 可燃性C4が漏えい・放出")
link("C-037", "R-017", "Z3 内部（T-02還流）", "TC-205の不正変更で還流弁TV-205が誤操作され、還流喪失による塔頂過圧又は還流過大による過充満 → T-02・D-201から可燃性C4が漏えい・放出")
link("C-041", "R-017", "Z3 B04・内部（D-201／T-02塔底）", "LC-202又はLC-203の測定値の不正変更で抜出が絞られ、D-201が液没して塔頂過圧、又はT-02塔底が過充満 → 可燃性C4が漏えい・放出")
link("C-033", "R-023", "Z3 内部（T-02塔頂）", "PC-201の不正変更でT-02塔頂が過圧 → 塔体・配管が破裂し可燃性C4を大量放出", RUPT)
link("C-037", "R-023", "Z3 内部（T-02還流）", "TC-205の不正変更による還流喪失でT-02塔頂が過圧 → 塔体・配管が破裂", RUPT)
link("C-041", "R-023", "Z3 B04・内部（T-02）", "LC-203の不正変更でT-02が液満となり液圧で過圧 → 塔体・配管が破裂", RUPT)
# Z4
link("C-053", "R-025", "Z4 内部（K-02）", "FC-701の不正変更でK-02の容量操作が誤り、サージング又は吐出側の過圧 → 圧縮機シール・吐出配管から高圧H2・C4混合ガスが漏えい")
link("C-075", "R-025", "Z6 V-01 → B07 → Z4 V-701・K-02", "LC-501の不正変更でLV-501が閉側に操作されV-01が過充満 → 液が循環ガスに同伴しK-02へ吸い込まれ、液撃でシール・ケーシングが損傷 → 高圧H2・C4混合ガスが漏えい")
# Z5 反応器
for c, why, rt in [
    ("C-048", "FC-702の不正変更で液原料流量が過小となり、H-01コイル内がガス主体となって出口温度が上昇 → R-01入口・高温高圧配管が設計温度を超えて強度低下", "Z4 B05 → Z5 R-01"),
    ("C-056", "TC-401の不正変更でH-01の加熱が過大となり反応器入口温度が上昇 → R-01・高温高圧配管が設計温度を超えて強度低下", "Z4 H-01 → B05 → Z5 R-01"),
    ("C-062", "HMI表示・警報の改ざんにより運転員がH-01の加熱又は供給量を誤操作 → 反応器入口温度が上昇し、R-01・高温配管が過熱・強度低下", "Z5 B05入流 → Z5 R-01"),
    ("C-053", "FC-701の不正変更でK-02吐出圧力が上昇 → H-01・R-01を含む反応ループが過圧", "Z4 K-02 → B05 → Z5 R-01"),
    ("C-060", "循環ガス分析値・流量表示の改ざんで運転員が補給水素を過大に操作 → 反応ループ圧力が上昇しR-01が過圧", "Z4 B07 → Z5 R-01（反応ループ）"),
    ("C-078", "PC-502の測定値・操作指令の不正変更でパージが閉止 → 反応ループ圧力が上昇しR-01が過圧", "Z6 V-01 → ループ → Z5 R-01"),
    ("C-081", "補給水素流量の設定値不正変更で供給圧（25 bar(a)）側から過大に流入 → 反応ループが過圧しR-01が過圧", "Z6 B15 → B08 → Z4 → Z5 R-01"),
]:
    link(c, "R-032", rt, why + " → R-01又は高温高圧配管が破裂し、水素・C4混合ガスを大量放出", RUPT)
    link(c, "R-033", rt, why + " → R-01又は高温高圧配管が破裂し、水素・C4混合ガスを大量放出（同一結果の事業影響）", RUPT)
# Z6
for c, why, rt in [
    ("C-072", "TC-503の不正変更で冷却用役弁が絞られE-501の冷却が不足 → V-01の温度・ガス量が増加しV-01・循環ガス系が過圧", "Z6 E-501 → Z6 V-01"),
    ("C-078", "PC-502の不正変更でパージが閉止 → V-01・循環ガス系が過圧", "Z6 内部（V-01）"),
    ("C-081", "補給水素流量の不正変更で25 bar(a)の水素が過大流入 → V-01・循環ガス系が過圧", "Z6 B15 → Z6 V-01"),
    ("C-060", "循環ガス表示の改ざんで運転員が補給水素を過大操作 → V-01・循環ガス系が過圧", "Z4 B07 → Z6 V-01（反応ループ）"),
    ("C-053", "FC-701の不正変更でK-02吐出圧力が上昇 → 反応ループを通じてV-01・循環ガス系が過圧", "Z4 K-02 → ループ → Z6 V-01"),
]:
    link(c, "R-038", rt, why + " → V-01又は高圧循環ガス配管が破裂し、水素・C4混合ガスを大量放出", RUPT)
# Z7
link("C-075", "R-049", "Z6 V-01 → B09 → Z7 T-03", "LC-501の不正変更でLV-501が開側に操作されV-01の液位が喪失 → 15 bar(a)の水素リッチなガスがB09を通じて6.7 bar(a)のT-03へ吹き抜け → T-03・D-301が過圧し可燃性流体を放出")
link("C-090", "R-049", "Z7 B17・内部（T-03塔頂）", "PC-301の不正変更で塔頂送ガス弁が閉側に操作され、非凝縮ガスが蓄積 → T-03・D-301が過圧し可燃性流体を放出")
link("C-093", "R-049", "Z7 内部（E-302）", "TC-304の不正変更でリボイラ用役弁が開側に操作され加熱過大 → T-03が過圧し可燃性流体を放出")
link("C-097", "R-049", "Z7 B10・内部（T-03塔底）", "LC-303の不正変更で循環液弁が閉側に操作され、T-03塔底が過充満 → 液が塔頂・D-301へ流入し過充満・過圧 → 可燃性流体を放出")
link("C-075", "R-056", "Z6 V-01 → B09 → Z7 T-03", "V-01液位喪失による高圧ガスの吹き抜けでT-03が急激に過圧 → 塔体・循環液配管が破裂し可燃性C4を大量放出", RUPT)
link("C-090", "R-056", "Z7 内部（T-03塔頂）", "PC-301の不正変更でT-03が過圧 → 塔体・配管が破裂", RUPT)
link("C-093", "R-056", "Z7 内部（E-302）", "TC-304の不正変更による加熱過大でT-03が過圧 → 塔体・配管が破裂", RUPT)
link("C-097", "R-056", "Z7 内部（T-03塔底）", "LC-303の不正変更でT-03塔底が液満となり液圧で過圧 → 塔体・循環液配管が破裂", RUPT)

# ---------------- 保留・要確認（主表に入れないもの） ----------------
HOLD = [
    ("原因", "C-004", "受入試験・供給元情報の改ざんによる規格外原料の受入れ",
     "採用された結果（漏えい・過圧・破裂）へ至るには、軽質分増加によるV-00圧力上昇がPC-003の排出能力を超えるなど、採用されていない追加の故障が必要。採用済みの結果R-006（品質）は除外されている。",
     "原料組成の許容範囲、PC-003／PV-003の能力、規格外原料の受入停止の運用"),
    ("原因", "C-054", "補給水素のガス種取り違え・供給元証明の改ざん",
     "非設計ガスの種類（N2・CH4・酸素含有等）が未提示で、採用された過圧・破裂の結果へ至る物理的経路を特定できない。関係する結果R-031・R-047（操業停止）は除外されている。",
     "補給ガスの供給源・想定される誤ガスの種類と組成、反応器・圧縮機への影響"),
    ("原因", "C-068", "反応温度・圧力の警報の抑止・改ざんによる異常運転の継続",
     "単独では状態量の逸脱を生じない（検知・対応の阻害）。逸脱原因（C-048、C-056、C-062等）とのAND条件の候補だが、同じ結果に対する単独原因経路と、それを部分集合とするAND経路を同じOR合計に混在させないため、主表には入れない。",
     "運転員の対応による逸脱の回復確率（AND条件として扱う場合は単独経路側に対応失敗確率を設定する必要）"),
    ("原因", "C-085", "GC結果・追加パージ指示の改ざんによるパージ未実施又は過大パージ",
     "パージ未実施はCH4の蓄積（品質・反応性能）、過大パージは閉鎖処理系への放出増加となる。採用された結果へ至るにはPC-502による圧力制御の失敗など追加の原因が必要。関係するR-044・R-045・R-046は除外。",
     "パージ量の上限、閉鎖ガス処理系の受入能力"),
    ("原因", "C-087", "補給水素・循環ガスの組成表示の改ざんによる異常組成の継続運転",
     "組成異常の継続は品質・反応性能の影響（R-044等、除外）。採用された過圧・破裂の結果への物理的経路がない。",
     "組成異常の許容範囲と、異常組成が反応器温度に及ぼす影響（副反応の有無：触媒情報が必要）"),
    ("結果", "R-034", "高温水素環境での材質不適合部の破損による水素漏えい",
     "成立には材質不適合（保全後の材料取り違え等）が必要だが、該当する原因事象は第1段で除外されている。採用された温度上昇の原因（C-056等）だけでは材質不適合を説明できない。",
     "高温水素に接する部位の材料仕様・水素分圧・保全履歴（材料確認の運用）"),
]
REVIEW = [
    ("共通原因", "全経路", "採用された原因26件はすべて同じDCS・HMI・制御ネットワークへのサイバー攻撃に起因する。一つの攻撃で複数の原因が同時に成立し得るため、経路は独立と断定できず、OR合計は確定値ではない（要確認）。"),
    ("頻度仮定", "全原因", "原因頻度はすべて第1段の演習仮定1E-3 /年。攻撃者の能力・意図・アクセス経路により大きく変わるため、OR合計の大小は経路数の多さを反映しているにすぎない。"),
    ("破裂の成立条件", "R-007・R-015・R-023・R-032・R-033・R-038・R-056", "過圧から破裂に至るには設計圧力の超過が必要。放圧装置の有無・容量・閉鎖処理系の能力は未提示で、q（影響発展条件）は破裂後の条件のみを表す。安全弁が機能する場合の結果到達確率は含めていない（要確認）。"),
    ("同一結果の影響分割", "R-032とR-033", "同じ結果（R-01又は高温高圧配管の破裂）から人身影響（q=0.03）と事業影響（q=0.3）の二つの組が作られている。同じ原因経路を両方に用いているため、影響の頻度は合算しない。"),
    ("原因と結果の同一ゾーン外伝播", "C-097→R-001・R-007、C-075→R-025・R-049・R-056、C-017・C-011→R-008・R-015", "境界流れ（B10、B07、B09、B02）を通じた伝播。境界の逆止・遮断の有無は未提示。"),
]

# 組の作成と並べ替え（Pythonで計算した値で並べる。Excelでは数式で再計算）
fr = {cid: float(c[8]) for cid, c in causes.items()}
groups = OrderedDict()
for lk in L:
    if lk["c"] in causes and lk["r"] in results:
        groups.setdefault(lk["r"], []).append(lk)


def rank(v):
    return 5 if v >= 0.1 else 4 if v >= 0.01 else 3 if v >= 0.001 else 2 if v >= 0.0001 else 1


info = []
for rid, lks in groups.items():
    r = results[rid]
    tot = sum(fr[l["c"]] * float(r[10]) for l in lks)
    info.append((rid, int(r[12]), tot))
info.sort(key=lambda x: (-(x[1] * rank(x[2])), -x[1], -x[2], x[0]))

# ---------------- ワークブック作成 ----------------
wb = Workbook()
# 00 プロンプト（受領したシートを転記）
wp = load_workbook(PR2)
src = wp["00_第2段プロンプト"]
ws = wb.active
ws.title = "00_第2段プロンプト"
ws.column_dimensions["A"].width = 23; ws.column_dimensions["B"].width = 122
for row in src.iter_rows():
    for c in row:
        if c.value is None:
            continue
        d = ws.cell(row=c.row, column=c.column, value=c.value)
        d.font = Font(name=FN, size=c.font.size or 10, bold=c.font.bold, color=(c.font.color.rgb if c.font.color and isinstance(c.font.color.rgb, str) else None))
        if c.fill and c.fill.fgColor and isinstance(c.fill.fgColor.rgb, str) and c.fill.fgColor.rgb != "00000000":
            d.fill = PatternFill("solid", fgColor=c.fill.fgColor.rgb[-6:])
        d.alignment = Alignment(wrap_text=True, vertical="top")
        d.border = BD if c.row >= 4 else Border()
ws.freeze_panes = "A5"
ws.auto_filter.ref = f"A4:B{src.max_row}"

# 02 採用原因事象
ws2 = wb.create_sheet("02_採用原因事象")
titles(ws2, "第2段入力：採用・選択された原因事象", f"第1段の受講生レビュー判定が「採用」又は「選択」の行のみを転記（{len(causes)}件）。ピンク：サイバー攻撃起因（濃＝①制御ループ直接、淡＝②誤操作誘発・監視改ざん）。")
H2 = CH + ["主表での使用経路数", "第2段での扱い"]
header(ws2, 5, H2, [8, 6, 22, 9, 7, 7, 10, 46, 11, 18, 20, 30, 22, 9, 14, 9, 22], 40)
CROW = {}
holdc = {h[1] for h in HOLD if h[0] == "原因"}
for i, (cid, c) in enumerate(causes.items(), 6):
    CROW[cid] = i
    for j in range(15):
        fill = cyber_fill(c[10]) if j in (7, 10) else (REV if j == 13 else None)
        put(ws2, i, j + 1, c[j], "0.0E+00" if j == 8 else None, fill)
    put(ws2, i, 16, f'=COUNTIF(\'04_原因→影響_AND_OR\'!$U:$U,A{i})', "0")
    put(ws2, i, 17, "保留（06参照）" if cid in holdc else "主表で使用", fill=YEL if cid in holdc else None)
LC2 = 5 + len(causes)
ws2.freeze_panes = "B6"; ws2.auto_filter.ref = f"A5:Q{LC2}"

# 03 採用結果・影響
ws3 = wb.create_sheet("03_採用結果・影響")
titles(ws3, "第2段入力：採用・選択された結果・影響", f"第1段の受講生レビュー判定が「採用」又は「選択」の行のみを転記（{len(results)}件）。結果＝直接事象、影響＝終端的な害、q＝P(影響発展条件｜結果)。")
H3 = RH + ["主表のOR経路数", "第2段での扱い"]
header(ws3, 5, H3, [8, 6, 20, 9, 7, 7, 9, 40, 40, 42, 8, 10, 8, 30, 22, 9, 14, 9, 18], 40)
RROW = {}
holdr = {h[1] for h in HOLD if h[0] == "結果"}
for i, (rid, r) in enumerate(results.items(), 6):
    RROW[rid] = i
    for j in range(17):
        put(ws3, i, j + 1, r[j], QF if j == 10 else ("0" if j == 12 else None), REV if j == 15 else None)
    put(ws3, i, 18, f'=COUNTIF(\'04_原因→影響_AND_OR\'!$B:$B,A{i})', "0")
    put(ws3, i, 19, "保留（06参照）" if rid in holdr else "主表で使用", fill=YEL if rid in holdr else None)
LC3 = 5 + len(results)
ws3.freeze_panes = "B6"; ws3.auto_filter.ref = f"A5:S{LC3}"
C2 = "'02_採用原因事象'"; C3 = "'03_採用結果・影響'"

# 04 主表
ws4 = wb.create_sheet("04_原因→影響_AND_OR", 1)
titles(ws4, "第2段：原因事象→結果→影響発展条件→影響 のAND／OR整理と概略リスク評価",
       "各行＝一つのOR経路。同じ行の原因＝AND条件（今回の採用入力では全経路が単独原因）。数値は演習用の概略スクリーニング値で、許容可否を単独で判定しない。赤＝要確認。")
H4 = ["組No", "結果ID", "結果", "影響", "影響発展条件", "q", "結果ゾーン", "影響種別", "重大度", "影響発生頻度OR合計", "頻度ランク", "リスク評価点",
      "OR経路No", "シナリオ（原因→状態量の変化→伝播→結果→発展条件→影響）", "伝播経路（原因ゾーン→境界／中間ゾーン→結果ゾーン）", "結果到達頻度AND積", "当該経路の影響到達頻度",
      "独立性・共通原因", "算定根拠", "要確認区分", "原因事象ID", "原因事象本文", "原因事象の頻度", "原因事象のゾーン", "サイバー攻撃起因区分",
      "参考：リスクマトリックス（攻撃発生確率×被害重大度）", "参考：攻撃発生確率の区分"]
header(ws4, 4, H4, [6, 8, 30, 30, 34, 6, 7, 9, 6, 12, 7, 7, 8, 60, 30, 11, 11, 40, 34, 18, 8, 40, 10, 7, 18, 12, 10], 54)
ws4.freeze_panes = "D5"
r = 5
for n, (rid, S, tot) in enumerate(info, 1):
    res_ = results[rid]
    lks = groups[rid]
    s0, e0 = r, r + len(lks) - 1
    band = GRY if n % 2 == 0 else None
    for k, lk in enumerate(lks, 1):
        c = causes[lk["c"]]
        rr = RROW[rid]; cr = CROW[lk["c"]]
        put(ws4, r, 1, n, "0", band, F10B)
        put(ws4, r, 2, rid, fill=band, font=F10B)
        put(ws4, r, 3, f"={C3}!H{rr}", fill=band)
        put(ws4, r, 4, f"={C3}!I{rr}", fill=band)
        put(ws4, r, 5, f"={C3}!J{rr}", fill=band)
        put(ws4, r, 6, f"={C3}!K{rr}", QF, band)
        put(ws4, r, 7, f"={C3}!B{rr}", fill=band)
        put(ws4, r, 8, f"={C3}!L{rr}", fill=band)
        put(ws4, r, 9, f"={C3}!M{rr}", "0", band, F10B)
        put(ws4, r, 10, f"=SUM($Q${s0}:$Q${e0})", FREQ, band, F10B)
        put(ws4, r, 11, f"=IF(J{r}>=0.1,5,IF(J{r}>=0.01,4,IF(J{r}>=0.001,3,IF(J{r}>=0.0001,2,1))))", "0", band)
        put(ws4, r, 12, f"=I{r}*K{r}", "0", band, F10B)
        put(ws4, r, 13, f"{rid}-P{k:02d}")
        put(ws4, r, 14, lk["sc"] + f" → 影響発展条件（{res_[9]}）が成立 → {res_[8]}")
        put(ws4, r, 15, lk["route"])
        put(ws4, r, 16, f"=PRODUCT(W{r})", FREQ)
        put(ws4, r, 17, f"=P{r}*F{r}", FREQ, font=F10B)
        ind = "要確認：原因は同一DCS・HMI・制御ネットワークへのサイバー攻撃に依存。同じ攻撃で同組の他経路の原因も同時に成立し得るため、OR経路は独立と断定できない。"
        put(ws4, r, 18, ind, fill=RED)
        put(ws4, r, 19, "単独原因：F_result=f1、F_impact=f1×q。OR合計は希少・非重複を仮定した概算。" + (" " + lk["chk"] if lk["chk"] else ""))
        flags = ["共通原因（同一DCS・攻撃）"] + (["破裂の成立条件（放圧装置未提示）"] if lk["chk"] else []) + (["同一結果の影響分割（R-032／R-033）"] if rid in ("R-032", "R-033") else [])
        put(ws4, r, 20, "要確認：" + "・".join(flags), fill=RED, font=REDF)
        cf = cyber_fill(c[10])
        put(ws4, r, 21, lk["c"], fill=cf, font=F10B)
        put(ws4, r, 22, f"={C2}!H{cr}", fill=cf)
        put(ws4, r, 23, f"={C2}!I{cr}", FREQ, BLU)
        put(ws4, r, 24, f"={C2}!B{cr}")
        put(ws4, r, 25, f"={C2}!K{cr}", fill=cf)
        put(ws4, r, 26, f"=INDEX('05_計算前提'!$D$31:$H$35,MATCH(AA{r},'05_計算前提'!$A$31:$A$35,0),I{r})", "0")
        put(ws4, r, 27, f'=IF(SUM($W${s0}:$W${e0})>=10,"VH",IF(SUM($W${s0}:$W${e0})>=1,"H",IF(SUM($W${s0}:$W${e0})>=0.1,"M",IF(SUM($W${s0}:$W${e0})>=0.03,"L","VL"))))', al=CEN)
        r += 1
    for j in range(1, 28):
        ws4.cell(row=e0, column=j).border = Border(left=thin, right=thin, top=thin, bottom=Side(style="medium", color="173B67"))
LAST4 = r - 1
ws4.auto_filter.ref = f"A4:AA{LAST4}"

# 05 計算前提（受領した仕様＋リスクマトリックス）
ws5 = wb.create_sheet("05_計算前提")
titles(ws5, "第2段：計算前提とリスク評価基準", "受領した第2段プロンプトの計算前提・出力仕様とリスクマトリックスを転記。数値は演習用概算。")
for col, w in zip("ABCDEFGH", [16, 28, 26, 12, 12, 12, 12, 12]):
    ws5.column_dimensions[col].width = w
rr5 = 4
for name in ["04_計算前提", "01_出力仕様"]:
    s = wp[name]
    for row in s.iter_rows(min_row=4, values_only=True):
        if not any(row):
            rr5 += 1
            continue
        for j, v in enumerate(row[:4], 1):
            if v is not None:
                put(ws5, rr5, j, v, fill=NAVY if v in ("頻度ランク", "計算要素", "項目") or row[0] in ("頻度ランク", "計算要素", "項目") else None,
                    font=HF if row[0] in ("頻度ランク", "計算要素", "項目") else F10)
        rr5 += 1
    rr5 += 1
rr5 = 29
ws5.cell(row=rr5, column=1, value="リスクマトリックス（受領画像の転記：攻撃発生確率×被害重大度）").font = F10B
for j, t in enumerate(["発生可能性", "攻撃発生確率", "判定下限", "S=1", "S=2", "S=3", "S=4", "S=5"], 1):
    put(ws5, 30, j, t, fill=NAVY, font=HF, al=CEN)
RMX = [("VH", "10/y", 10, [5, 9, 12, 13, 16]), ("H", "1/y", 1, [4, 8, 9, 12, 13]), ("M", "0.1/y", 0.1, [4, 5, 8, 9, 12]), ("L", "0.03/y", 0.03, [1, 4, 5, 8, 9]), ("VL", "0.01/y", 0, [1, 1, 4, 5, 8])]
cfill = {1: "A9D08E", 4: "A9D08E", 5: "FFD966", 8: "FFD966", 9: "F4B183", 12: "F4B183", 13: "FF6600", 16: "FF6600"}
for i, (a, b, lo, vals) in enumerate(RMX, 31):
    put(ws5, i, 1, a, al=CEN); put(ws5, i, 2, b, al=CEN); put(ws5, i, 3, lo, "0.00")
    for j, v in enumerate(vals, 4):
        put(ws5, i, j, v, "0", PatternFill("solid", fgColor=cfill[v]), al=CEN)
ws5.cell(row=37, column=1, value=("適用：主表のリスク評価点はプロンプト規定の『重大度×頻度ランク』（影響発生頻度による）。リスクマトリックスは参考として、同じ組に至る原因（攻撃）頻度の合計を攻撃発生確率とみなし、"
                                   "10以上VH、1以上H、0.1以上M、0.03以上L、それ未満VLで区分して値を併記した（主表Z・AA列）。")).font = NOTE
ws5.merge_cells("A37:H38"); ws5["A37"].alignment = WR; ws5.row_dimensions[37].height = 40
img = XLImage(IMG); img.width, img.height = 546, 370
ws5.add_image(img, "J4")
ws5.freeze_panes = "A4"
ws5.auto_filter.ref = "A30:H35"

# 06 保留・要確認
ws6 = wb.create_sheet("06_保留・要確認")
titles(ws6, "第2段：保留・要確認", "採用済み入力だけで因果を確立できない原因・結果は主表に入れず理由と必要情報を記録。主表に残した経路の未解決事項も列挙。")
header(ws6, 4, ["区分", "対象ID", "内容", "保留・要確認の理由", "必要な情報・確認先", "受講生判断（採用／修正／除外／要確認）"], [10, 26, 40, 70, 46, 16], 36)
i = 5
for kind, tid, txt, why, need in HOLD:
    put(ws6, i, 1, f"保留（{kind}）", fill=YEL, font=F10B); put(ws6, i, 2, tid); put(ws6, i, 3, txt); put(ws6, i, 4, why); put(ws6, i, 5, need); put(ws6, i, 6, None)
    i += 1
for kind, tid, why in REVIEW:
    put(ws6, i, 1, "要確認", fill=RED, font=REDF); put(ws6, i, 2, tid); put(ws6, i, 3, kind); put(ws6, i, 4, why); put(ws6, i, 5, "05_未提示情報（第1段）を参照"); put(ws6, i, 6, None)
    i += 1
ws6.freeze_panes = "A5"; ws6.auto_filter.ref = f"A4:F{i - 1}"

# 01 サマリー
ws1 = wb.create_sheet("01_サマリー", 1)
titles(ws1, "CS-HAZOP演習　第2段 実施結果（概略リスク評価）", "第1段の受講生レビューで採用された原因・結果だけを用いた。第3段の対策・IPL・SIL・残余リスクは扱わない。数値は演習用スクリーニング値。")
header(ws1, 4, ["組No", "結果ID", "結果ゾーン", "結果", "影響", "重大度", "OR経路数", "影響発生頻度OR合計", "頻度ランク", "リスク評価点", "参考：リスクマトリックス値", "主な要確認"],
       [6, 8, 8, 40, 40, 7, 8, 13, 8, 8, 12, 36], 40)
M = "'04_原因→影響_AND_OR'"
for n, (rid, S, tot) in enumerate(info, 1):
    row = 4 + n
    put(ws1, row, 1, n, "0"); put(ws1, row, 2, rid, font=F10B)
    put(ws1, row, 3, f"=INDEX({M}!$G$5:$G${LAST4},MATCH(B{row},{M}!$B$5:$B${LAST4},0))")
    put(ws1, row, 4, f"=INDEX({M}!$C$5:$C${LAST4},MATCH(B{row},{M}!$B$5:$B${LAST4},0))")
    put(ws1, row, 5, f"=INDEX({M}!$D$5:$D${LAST4},MATCH(B{row},{M}!$B$5:$B${LAST4},0))")
    put(ws1, row, 6, f"=INDEX({M}!$I$5:$I${LAST4},MATCH(B{row},{M}!$B$5:$B${LAST4},0))", "0")
    put(ws1, row, 7, f"=COUNTIF({M}!$B$5:$B${LAST4},B{row})", "0")
    put(ws1, row, 8, f"=INDEX({M}!$J$5:$J${LAST4},MATCH(B{row},{M}!$B$5:$B${LAST4},0))", FREQ)
    put(ws1, row, 9, f"=INDEX({M}!$K$5:$K${LAST4},MATCH(B{row},{M}!$B$5:$B${LAST4},0))", "0")
    put(ws1, row, 10, f"=INDEX({M}!$L$5:$L${LAST4},MATCH(B{row},{M}!$B$5:$B${LAST4},0))", "0", font=F10B)
    put(ws1, row, 11, f"=INDEX({M}!$Z$5:$Z${LAST4},MATCH(B{row},{M}!$B$5:$B${LAST4},0))", "0")
    put(ws1, row, 12, "共通原因（同一DCS・攻撃）" + ("、破裂の成立条件" if any(l["chk"] for l in groups[rid]) else "") + ("、同一結果の影響分割" if rid in ("R-032", "R-033") else ""), fill=RED)
lastS = 4 + len(info)
k = lastS + 2
stats = [("採用原因事象数", f"=COUNTA({C2}!A6:A{LC2})"), ("　うち主表で使用", f'=COUNTIF({C2}!Q6:Q{LC2},"主表で使用")'), ("　うち保留", f'=COUNTIF({C2}!Q6:Q{LC2},"保留*")'),
         ("採用結果・影響数", f"=COUNTA({C3}!A6:A{LC3})"), ("　うち主表の組", f'=COUNTIF({C3}!S6:S{LC3},"主表で使用")'), ("　うち保留", f'=COUNTIF({C3}!S6:S{LC3},"保留*")'),
         ("主表のOR経路数", f"=COUNTA({M}!M5:M{LAST4})"), ("リスク評価点の最大", f"=MAX(J5:J{lastS})")]
for j, (a, f) in enumerate(stats, k):
    put(ws1, j, 1, a, font=F10B); ws1.merge_cells(start_row=j, start_column=1, end_row=j, end_column=3)
    put(ws1, j, 4, f, "0")
k2 = k + len(stats) + 1
notes = ["読み方：影響発生頻度＝Σ（原因頻度×q）。採用原因はすべてサイバー攻撃起因で頻度1E-3 /年の演習仮定のため、頻度の大小は主に経路数とqで決まる。",
         "重大度5の組が大半で、頻度ランク2〜3のためリスク評価点は10〜15。リスク評価点は許容可否を単独で判定しない（第3段で扱う）。",
         "全経路が同一DCS・HMI・制御ネットワークへの攻撃に依存するため、OR合計は独立を仮定した概算であり要確認。",
         "C-004・C-054・C-068・C-085・C-087とR-034は、採用済み入力だけでは物理的因果を確立できないため06に保留とした。"]
for j, t in enumerate(notes, k2):
    ws1.cell(row=j, column=1, value="・" + t).font = NOTE
    ws1.merge_cells(start_row=j, start_column=1, end_row=j, end_column=12)
ws1.freeze_panes = "C5"; ws1.auto_filter.ref = f"A4:L{lastS}"

wb._sheets = [wb[n] for n in ["00_第2段プロンプト", "01_サマリー", "02_採用原因事象", "03_採用結果・影響", "04_原因→影響_AND_OR", "05_計算前提", "06_保留・要確認"]]
wb.save(OUT)
print("causes", len(causes), "results", len(results), "groups", len(groups), "paths", LAST4 - 4)
for n, (rid, S, tot) in enumerate(info, 1):
    print(n, rid, S, f"{tot:.1e}", rank(tot), S * rank(tot), len(groups[rid]))
used = {l["c"] for l in L}
print("unused causes", [c for c in causes if c not in used], "unlinked results", [x for x in results if x not in groups])
