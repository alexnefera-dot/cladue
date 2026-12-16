#!/usr/bin/env python3
"""Сводка аудита видимости в AI-поиске: queries.csv + brands.csv + results.csv -> отчёт в Markdown.

Запуск:  python3 geo-report.py              (все раунды, отчёт в report.md)
         python3 geo-report.py --round 1    (только один раунд)
"""
import argparse
import csv
import sys
from collections import Counter, defaultdict
from pathlib import Path

ENGINES = ["chatgpt", "perplexity", "gemini", "google_ai"]
ENGINE_TITLES = {"chatgpt": "ChatGPT", "perplexity": "Perplexity", "gemini": "Gemini", "google_ai": "Google AI"}
SEP = "|"
DESCRIPTIONS = {"ok": "верно", "partial": "частично", "error": "с ошибками",
                "верно": "верно", "частично": "частично", "ошибка": "с ошибками"}


def read_csv(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        return [{k.strip(): (v or "").strip() for k, v in row.items()} for row in csv.DictReader(f)]


def split(value):
    return [p.strip() for p in value.split(SEP) if p.strip()]


def pct(k, n):
    return f"{k}/{n} ({round(100 * k / n)}%)" if n else "—"


def load(folder):
    queries = {q["id"]: q for q in read_csv(folder / "queries.csv")}
    company, competitors = None, []
    for b in read_csv(folder / "brands.csv"):
        names = [b["name"]] + split(b.get("aliases", ""))
        entry = (b["name"], {n.lower() for n in names})
        if b["type"] == "company":
            company = entry
        elif b["type"] == "competitor":
            competitors.append(entry)
    if company is None:
        sys.exit("В brands.csv нет строки с type=company")

    results, problems = [], []
    for i, r in enumerate(read_csv(folder / "results.csv"), start=2):
        if r["query_id"] not in queries:
            problems.append(f"строка {i}: нет запроса с id={r['query_id']}")
            continue
        if r["engine"] not in ENGINES:
            problems.append(f"строка {i}: неизвестный движок '{r['engine']}' (нужно: {', '.join(ENGINES)})")
            continue
        r["query"] = queries[r["query_id"]]
        r["mentioned"] = r["company_mentioned"] in ("1", "да", "yes", "y")
        r["competitors"] = {c.lower() for c in split(r["competitors_mentioned"])}
        results.append(r)
    return queries, company, competitors, results, problems


def rate_table(rows, key_title, key_fn):
    groups = defaultdict(list)
    for r in rows:
        groups[key_fn(r)].append(r)
    lines = [f"| {key_title} | Компания упомянута |", "|---|---|"]
    for key in sorted(groups):
        g = groups[key]
        lines.append(f"| {key} | {pct(sum(r['mentioned'] for r in g), len(g))} |")
    return lines


def round_report(rows, company, competitors):
    out = []
    market = [r for r in rows if r["query"]["category"] != "brand"]
    brand = [r for r in rows if r["query"]["category"] == "brand"]
    engines = [e for e in ENGINES if any(r["engine"] == e for r in market)]

    out.append("### Таблица для встречи (без брендовых запросов)\n")
    out.append("| Бренд | " + " | ".join(ENGINE_TITLES[e] for e in engines) + " | Всего |")
    out.append("|---" * (len(engines) + 2) + "|")
    brands = [(company[0] + " (клиент)", company[1], True)] + [(n, a, False) for n, a in competitors]
    for name, aliases, is_company in brands:
        cells = []
        for subset in [[r for r in market if r["engine"] == e] for e in engines] + [market]:
            if is_company:
                k = sum(r["mentioned"] for r in subset)
            else:
                k = sum(bool(aliases & r["competitors"]) for r in subset)
            cells.append(pct(k, len(subset)))
        out.append(f"| {name} | " + " | ".join(cells) + " |")

    positions = [int(r["position"]) for r in market if r["mentioned"] and r["position"].isdigit()]
    if positions:
        out.append(f"\nСредняя позиция клиента в ответе, когда его называют: {sum(positions) / len(positions):.1f}")

    known = set().union(*(a for _, a in competitors), company[1])
    others = Counter(c for r in market for c in split(r["competitors_mentioned"]) if c.lower() not in known)
    if others:
        out.append("\n### Кого ещё называют (кандидаты в конкуренты)\n")
        out += [f"- {name} — {n}" for name, n in others.most_common(10)]

    out.append("\n### По языкам\n")
    out += rate_table(market, "Язык", lambda r: r["query"]["language"])
    out.append("\n### По типам запросов\n")
    out += rate_table(market, "Тип", lambda r: r["query"]["category"])

    sources = Counter(s.lower() for r in market for s in split(r["cited_sources"]))
    if sources:
        out.append("\n### На какие сайты ссылаются нейросети (куда добиваться упоминаний)\n")
        out += [f"- {s} — {n}" for s, n in sources.most_common(15)]

    if brand:
        desc = Counter(DESCRIPTIONS.get(r["description"].lower(), "не заполнено") for r in brand)
        out.append("\n### Как описывают клиента в брендовых запросах\n")
        out += [f"- {k}: {v}" for k, v in desc.most_common()]
        errors = [r for r in brand
                  if DESCRIPTIONS.get(r["description"].lower()) in ("частично", "с ошибками") and r["notes"]]
        out += [f"  - {ENGINE_TITLES[r['engine']]}, «{r['query']['query']}»: {r['notes']}" for r in errors]
    return out


def round_key(rnd):
    return (0, int(rnd)) if rnd.isdigit() else (1, rnd)


def compare(by_round):
    first, last = min(by_round, key=round_key), max(by_round, key=round_key)
    out = [f"\n## Динамика: раунд {first} → раунд {last} (без брендовых запросов)\n",
           "| Движок | Было | Стало |", "|---|---|---|"]
    for e in ENGINES + ["всего"]:
        cells = []
        for rnd in (first, last):
            rows = [r for r in by_round[rnd] if r["query"]["category"] != "brand" and e in (r["engine"], "всего")]
            cells.append(pct(sum(r["mentioned"] for r in rows), len(rows)))
        if cells != ["—", "—"]:
            out.append(f"| {ENGINE_TITLES.get(e, 'Всего')} | {cells[0]} | {cells[1]} |")
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dir", default=Path(__file__).resolve().parent, type=Path, help="папка с CSV")
    parser.add_argument("--round", help="показать только этот раунд")
    parser.add_argument("-o", "--output", default="report.md", help="файл отчёта (по умолчанию report.md в папке с CSV)")
    args = parser.parse_args()

    queries, company, competitors, results, problems = load(args.dir)
    if args.round:
        results = [r for r in results if r["round"] == args.round]
    if not results:
        sys.exit("В results.csv нет данных для отчёта")

    by_round = defaultdict(list)
    for r in results:
        by_round[r["round"] or "1"].append(r)

    out = ["# Видимость в AI-поиске: проекты вилл в Дубае\n"]
    for rnd in sorted(by_round, key=round_key):
        dates = sorted({r["date"] for r in by_round[rnd] if r["date"]})
        period = f" ({dates[0]} – {dates[-1]})" if dates else ""
        out.append(f"## Раунд {rnd}{period}: {len(by_round[rnd])} ответов\n")
        out += round_report(by_round[rnd], company, competitors)
        out.append("")
    if len(by_round) > 1:
        out += compare(by_round)
    if problems:
        out.append("\n## Пропущенные строки results.csv\n")
        out += [f"- {p}" for p in problems]

    text = "\n".join(out) + "\n"
    target = Path(args.output) if Path(args.output).is_absolute() else args.dir / args.output
    target.write_text(text, encoding="utf-8")
    print(text)
    print(f"Сохранено: {target}", file=sys.stderr)


if __name__ == "__main__":
    main()
