#!/usr/bin/env python3
"""Выдача Google из Дубая по запросам аудита через XMLStock.

Читает ../queries.csv и domains.csv, сохраняет:
  serp/results-<дата>.csv  — позиции всех сайтов в топе по каждому запросу
  serp/report-<дата>.md    — ISTO, конкуренты и подборки в выдаче
  serp/raw/<дата>/*.xml    — сырые ответы XMLStock (в git не попадают)

Настройки — в geo-audit/.env (образец: .env.example) или в переменных окружения:
  XMLSTOCK_USER, XMLSTOCK_KEY   данные из кабинета XMLStock; в git и в чат не попадают
  XMLSTOCK_URL                  адрес запроса из документации вашего тарифа
  XMLSTOCK_EXTRA                общие параметры региона и глубины, например "domain=ae&device=desktop"
  XMLSTOCK_EXTRA_EN / _AR       дополнительные параметры для английских и арабских запросов
  XMLSTOCK_PARAM_USER / _KEY / _QUERY   имена параметров, если в документации они другие

Запуск (из папки geo-audit):
  python3 serp/xmlstock-serp.py --dry-run --only 17   адрес запроса без отправки, ключ скрыт
  python3 serp/xmlstock-serp.py --only 17             один запрос, проверить ответ в serp/raw
  python3 serp/xmlstock-serp.py --priority A          16 главных запросов
  python3 serp/xmlstock-serp.py                       все запросы
"""
import argparse
import csv
import datetime as dt
import os
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
AUDIT = HERE.parent


def load_env(path):
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def read_csv(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def local(tag):
    return tag.rsplit("}", 1)[-1].lower()


def parse_serp(xml_text):
    """Позиции из ответа в формате Yandex.XML (doc/url/title), который отдают XMLStock и похожие сервисы."""
    root = ET.fromstring(xml_text)
    for el in root.iter():
        if local(el.tag) == "error":
            raise RuntimeError("XMLStock вернул ошибку: " + "".join(el.itertext()).strip())
    docs = [el for el in root.iter() if local(el.tag) == "doc"]
    rows = []
    for doc in docs:
        url = title = ""
        for child in doc:
            name = local(child.tag)
            if name == "url" and not url:
                url = "".join(child.itertext()).strip()
            elif name == "title" and not title:
                title = " ".join("".join(child.itertext()).split())
        if url:
            rows.append({"position": len(rows) + 1, "url": url, "title": title})
    return rows


def host(url):
    h = urllib.parse.urlparse(url).hostname or ""
    return h[4:] if h.startswith("www.") else h


def match_domain(url, domains):
    h = host(url)
    for d in domains:
        if h == d["domain"] or h.endswith("." + d["domain"]):
            return d
    return None


def load_domains(path):
    out = []
    for r in read_csv(path):
        for d in r["domains"].split("|"):
            d = d.strip().lower()
            if d:
                out.append({"name": r["name"], "type": r["type"], "domain": d})
    return out


def build_url(query, language, mask_key=False):
    base = os.environ.get("XMLSTOCK_URL", "").strip()
    if not base:
        sys.exit("Не задан XMLSTOCK_URL: возьмите адрес запроса из документации XMLStock и впишите в .env")
    params = {
        os.environ.get("XMLSTOCK_PARAM_USER", "user"): os.environ.get("XMLSTOCK_USER", ""),
        os.environ.get("XMLSTOCK_PARAM_KEY", "key"): "***" if mask_key else os.environ.get("XMLSTOCK_KEY", ""),
        os.environ.get("XMLSTOCK_PARAM_QUERY", "query"): query,
    }
    extra = "&".join(p for p in (os.environ.get("XMLSTOCK_EXTRA", ""), os.environ.get("XMLSTOCK_EXTRA_" + language.upper(), "")) if p)
    sep = "&" if "?" in base else "?"
    url = base + sep + urllib.parse.urlencode(params)
    return url + ("&" + extra if extra else "")


def fetch(url, retries=2, timeout=60):
    last = None
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(url, timeout=timeout) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except Exception as e:  # сеть или лимиты сервиса: пробуем ещё раз
            last = e
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"Запрос не удался: {last}")


def report(rows, queries, domains, top, day):
    by_q = defaultdict(list)
    for r in rows:
        by_q[r["query_id"]].append(r)
    names = {d["name"]: d["type"] for d in domains}
    out = [f"# Выдача Google из Дубая (XMLStock), {day}\n",
           f"Запросов: {len(by_q)}. Учитываются первые {top} результатов.\n"]

    out += ["## ISTO\n", "| id | Язык | Запрос | Позиция ISTO |", "|---|---|---|---|"]
    for qid in sorted(by_q, key=int):
        q = queries[qid]
        pos = [r["position"] for r in by_q[qid] if r["match_type"] == "company"]
        out.append(f"| {qid} | {q['language']} | {q['query']} | {min(pos) if pos else '—'} |")

    for kind, title in (("competitor", "Конкуренты"), ("source", "Подборки и каталоги")):
        out += [f"\n## {title}\n", "| Сайт | Запросов в топ-10 | Запросов в топ-" + str(top) + " | Лучшая позиция |", "|---|---|---|---|"]
        stats = []
        for name, t in names.items():
            if t != kind:
                continue
            hits = {}
            for qid, rs in by_q.items():
                p = [r["position"] for r in rs if r["match_name"] == name]
                if p:
                    hits[qid] = min(p)
            if hits:
                stats.append((name, sum(1 for p in hits.values() if p <= 10), len(hits), min(hits.values())))
        for name, t10, tn, best in sorted(stats, key=lambda s: (-s[1], -s[2], s[3])):
            out.append(f"| {name} | {t10} | {tn} | {best} |")

    freq = defaultdict(int)
    for rs in by_q.values():
        for h in {r["domain"] for r in rs}:
            freq[h] += 1
    out += ["\n## Чаще всего в выдаче (все сайты)\n"]
    out += [f"- {h} — {n} запросов" for h, n in sorted(freq.items(), key=lambda x: -x[1])[:30]]
    return "\n".join(out) + "\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="id запросов через запятую")
    ap.add_argument("--priority", help="только запросы с этим priority, например A")
    ap.add_argument("--top", type=int, default=20, help="сколько позиций учитывать (по умолчанию 20)")
    ap.add_argument("--delay", type=float, default=1.0, help="пауза между запросами, секунд")
    ap.add_argument("--dry-run", action="store_true", help="только показать адреса запросов, ключ скрыт")
    args = ap.parse_args()

    load_env(AUDIT / ".env")
    queries = {q["id"]: q for q in read_csv(AUDIT / "queries.csv")}
    domains = load_domains(HERE / "domains.csv")
    ids = [i for i in queries if (not args.only or i in args.only.split(",")) and (not args.priority or queries[i]["priority"] == args.priority)]
    if not ids:
        sys.exit("Нет запросов под фильтр")

    if args.dry_run:
        for i in ids:
            print(i, build_url(queries[i]["query"], queries[i]["language"], mask_key=True))
        return
    if not os.environ.get("XMLSTOCK_USER") or not os.environ.get("XMLSTOCK_KEY"):
        sys.exit("Нет XMLSTOCK_USER или XMLSTOCK_KEY: впишите их в geo-audit/.env")

    day = dt.date.today().isoformat()
    raw_dir = HERE / "raw" / day
    raw_dir.mkdir(parents=True, exist_ok=True)
    rows = []
    for n, i in enumerate(ids, 1):
        q = queries[i]
        xml_text = fetch(build_url(q["query"], q["language"]))
        (raw_dir / f"{i}-{q['language']}.xml").write_text(xml_text, encoding="utf-8")
        serp = parse_serp(xml_text)[: args.top]
        for r in serp:
            m = match_domain(r["url"], domains)
            rows.append({"date": day, "query_id": i, "language": q["language"], "category": q["category"],
                         "position": r["position"], "domain": host(r["url"]), "url": r["url"], "title": r["title"],
                         "match_name": m["name"] if m else "", "match_type": m["type"] if m else ""})
        print(f"[{n}/{len(ids)}] #{i} {q['language']}: {len(serp)} результатов")
        time.sleep(args.delay)

    out_csv = HERE / f"results-{day}.csv"
    with open(out_csv, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()) if rows else ["date"], lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    md = report(rows, queries, domains, args.top, day)
    (HERE / f"report-{day}.md").write_text(md, encoding="utf-8")
    print(f"Сохранено: {out_csv.name}, report-{day}.md")


if __name__ == "__main__":
    main()
