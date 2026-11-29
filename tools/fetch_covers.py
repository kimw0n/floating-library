"""카카오 책 검색 API로 data/books.json 의 표지를 내려받는다.

사용법: python3 tools/fetch_covers.py [책 id ...]
- 키는 프로젝트 폴더의 .kakao-key 파일에서 읽는다 (git 에 올리지 않음).
- 표지는 images/covers/001.jpg 처럼 저장하고, books.json 에 cover·publisher·isbn 을 기록한다.
- 사이트는 이 API 를 직접 부르지 않는다. 키가 노출되지 않도록 미리 받아 두는 방식.
"""
import hashlib
import json
import re
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "books.json"
COVERS = ROOT / "images" / "covers"
KEY = (ROOT / ".kakao-key").read_text().strip()

# 제목만으로 찾기 어려운 책은 검색어를 따로 지정
QUERY_OVERRIDE = {
    "나니아 연대기: 사자와 마녀와 옷장": "사자와 마녀와 옷장",
    "셜록 홈즈: 주홍색 연구": "주홍색 연구",
    "토지": "토지 1",
    "반지의 제왕": "반지의 제왕 1",
    "삼체": "삼체 1",
    "파운데이션": "파운데이션",
    "듄": "듄 1",
    "파친코": "파친코 1",
    "전쟁과 평화": "전쟁과 평화 1",
}
# 저자 이름 표기가 출판사마다 다른 경우
AUTHOR_ALIAS = {
    "도스토옙스키": ["도스토예프스키", "도스또예프스끼"],
    "롤링": ["롤링"],
    "불가코프": ["불가꼬프"],
}
# 표지가 잘 알려진 출판사를 우선한다
PREFERRED = ["민음사", "열린책들", "문학동네", "창비", "문학과지성사", "김영사", "황금가지", "현대문학",
             "은행나무", "위즈덤하우스", "알에이치코리아", "시공사", "시공주니어", "비룡소", "을유문화사",
             "사이언스북스", "와이즈베리", "인플루엔셜", "문예출판사", "현대지성", "허블", "자이언트북스",
             "흔", "마음의숲", "곰출판", "웅진지식하우스", "청아출판사", "에코리브르", "리더스북",
             "비즈니스북스", "말글터", "책세상", "자음과모음", "엘리", "다즐링", "복복서가", "솔",
             "이성과힘", "재인", "아르테", "씨앗을뿌리는사람", "문학사상", "펭귄클래식코리아"]
# 특별판·요약본 등은 피한다
AVOID = ["큰글자", "큰 글자", "세트", "오디오", "만화", "그래픽", "영문", "원서", "필사",
         "어린이", "초등", "논술", "스페셜", "한정", "합본", "English", "앤솔러지",
         "대여", "워크북", "트윈북", "중문", "일문", "쓰면서", "e북", "전자책", "해설", "요약"]
# 대표 판본의 출판사를 직접 지정 (특별판 이름이 붙은 경우 등)
FORCE_PUBLISHER = {
    "아주 작은 습관의 힘": "비즈니스북스",
    "인간관계론": "현대지성",
}
FOREIGN = re.compile(r"[\u3040-\u30ff\u4e00-\u9fff]")


def norm(text):
    return re.sub(r"[^0-9a-zA-Z가-힣]", "", text).lower()


def author_key(author):
    first = author.split(",")[0].strip()
    return norm(first.split()[-1])


def search(query):
    url = "https://dapi.kakao.com/v3/search/book?" + urllib.parse.urlencode(
        {"query": query, "size": 50, "target": "title"})
    out = subprocess.run(
        ["curl", "-s", "-m", "20", "-H", f"Authorization: KakaoAK {KEY}", url],
        capture_output=True, text=True).stdout
    return json.loads(out).get("documents", [])


def pick(book, docs):
    want_title = norm(book["title"].split(":")[-1])
    key = author_key(book["author"])
    want_authors = [key] + AUTHOR_ALIAS.get(key, [])
    forced = FORCE_PUBLISHER.get(book["title"])
    if forced:
        for d in docs:
            if (d.get("thumbnail") and forced in d.get("publisher", "")
                    and any(a in norm("".join(d.get("authors", []))) for a in want_authors)
                    and not any(w in d["title"] for w in ("워크북", "쓰면서", "어린이", "10대"))):
                return [d]
    ranked = []
    for rank, d in enumerate(docs):
        if not d.get("thumbnail"):
            continue
        title = d["title"]
        if any(word in title for word in AVOID) or FOREIGN.search(title):
            continue
        if "주니어" in d.get("publisher", "") and book["genre"] not in ("동화", "판타지"):
            continue
        authors = norm("".join(d.get("authors", [])))
        if not any(a in authors for a in want_authors):
            continue
        t = norm(title)
        if want_title not in t:
            continue
        # 제목이 정확히 같을수록 → 대표 출판사일수록 → 카카오 정확도 순위가 높을수록
        publisher = d.get("publisher", "")
        preferred = any(p == publisher or p in publisher for p in PREFERRED)
        score = (t == want_title or t == want_title + "1", preferred, -rank)
        ranked.append((score, d))
    ranked.sort(key=lambda item: item[0], reverse=True)
    return [d for _, d in ranked]


def large_thumb(url):
    """썸네일 주소 안에 들어 있는 원본 이미지 주소를 꺼낸다 (카카오 썸네일은 120px 로 작음)"""
    query = urllib.parse.urlparse(url).query
    original = urllib.parse.parse_qs(query).get("fname", [url])[0]
    return original.replace("http://", "https://", 1)


# "제공된 상품이미지가 없습니다" 안내 그림의 해시 — 이런 판본은 건너뛴다
PLACEHOLDER_MD5 = {"bfcb50282a9819f380b12ad010a6f197"}


def download(doc, path):
    for url in (large_thumb(doc["thumbnail"]), doc["thumbnail"]):
        result = subprocess.run(["curl", "-sf", "-m", "30", "-o", str(path), url])
        if result.returncode == 0 and path.exists() and path.stat().st_size > 2000:
            if hashlib.md5(path.read_bytes()).hexdigest() in PLACEHOLDER_MD5:
                return False
            return True
    return False


def main():
    data = json.loads(DATA.read_text())
    only = {int(x) for x in sys.argv[1:]}
    COVERS.mkdir(parents=True, exist_ok=True)
    missing = []
    for book in data["books"]:
        if only and book["id"] not in only:
            continue
        query = QUERY_OVERRIDE.get(book["title"], book["title"])
        path = COVERS / f"{book['id']:03}.jpg"
        doc = None
        for candidate in pick(book, search(query))[:6]:
            if download(candidate, path):
                doc = candidate
                break
        if not doc:
            missing.append(book["title"])
            book.pop("cover", None)
            print(f"{book['id']:3} ✗ {book['title']}")
            continue
        book["cover"] = f"images/covers/{path.name}"
        book["publisher"] = doc.get("publisher", "")
        book["isbn"] = doc.get("isbn", "").split()[-1] if doc.get("isbn") else ""
        print(f"{book['id']:3} ✓ {book['title']} → {doc['title']} / {doc.get('publisher')} / {doc.get('datetime', '')[:4]}")
        time.sleep(0.15)
    DATA.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    print("표지 없음:", missing or "없음")


if __name__ == "__main__":
    main()
