import gzip
import json
import math
import re
import urllib.request
from collections import Counter
from pathlib import Path

from huggingface_hub import hf_hub_download

# Open-source datasets used to build the local Cebuano + English lexicon:
# 1. jfernandez/cebuano-filipino-sentences (CC0-1.0 Public Domain) — 105k Cebuano sentences
# 2. hermitdave/FrequencyWords en_50k.txt (MIT License) — top English words
CEBUANO_DATASET_REPO = "jfernandez/cebuano-filipino-sentences"
CEBUANO_DATASET_FILE = "cebfilsentences.jsonl.gz"
ENGLISH_FREQ_URL = (
    "https://raw.githubusercontent.com/hermitdave/FrequencyWords/"
    "master/content/2018/en/en_50k.txt"
)

_TOKEN_RE = re.compile(r"[a-zA-ZñÑáéíóúÁÉÍÓÚ'-]+")
_VOWELS = set("aeiouyáéíóú")
_VALID_VOWELLESS = {
    "mga", "ng", "mr", "ms", "mrs", "dr", "st", "ph", "tv", "pm", "am", "vs", "ok",
}

# Common Cebuano / Bisaya phonetic vowel swaps (e<->i, o<->u, e<->a).
_CLOSE_VOWEL_PAIRS = {
    ("e", "i"), ("i", "e"),
    ("o", "u"), ("u", "o"),
    ("e", "a"), ("a", "e"),
    ("d", "r"), ("r", "d"),
}


class CebEnLexicon:
    """Cebuano + English unigram/bigram frequency lexicon for CTC beam search
    and conservative OOV phonetic word correction.
    """

    def __init__(
        self,
        unigram_scores: dict[str, float],
        bigram_scores: dict[str, float],
        ceb_words: set[str],
    ) -> None:
        self.unigram_scores = unigram_scores
        self.bigram_scores = bigram_scores
        self.ceb_words = ceb_words
        # Bucket candidate words by length for fast OOV phonetic lookup.
        self._by_len: dict[int, list[str]] = {}
        for w, score in unigram_scores.items():
            # Only index words with decent frequency for OOV correction.
            if len(w) >= 3 and score > -11.5:
                self._by_len.setdefault(len(w), []).append(w)

    @classmethod
    def load_or_build(cls, cache_dir: Path) -> "CebEnLexicon":
        cache_dir.mkdir(parents=True, exist_ok=True)
        lex_file = cache_dir / "ceb_en_lexicon_v1.json"

        if lex_file.exists():
            data = json.loads(lex_file.read_text(encoding="utf-8"))
            return cls(
                unigram_scores=data["unigrams"],
                bigram_scores=data["bigrams"],
                ceb_words=set(data["ceb_words"]),
            )

        ceb_counts: Counter[str] = Counter()
        bigram_counts: Counter[tuple[str, str]] = Counter()

        # 1. Load CC0 Cebuano sentence corpus
        ceb_path = hf_hub_download(
            repo_id=CEBUANO_DATASET_REPO,
            repo_type="dataset",
            filename=CEBUANO_DATASET_FILE,
            cache_dir=str(cache_dir / "cache"),
        )
        with gzip.open(ceb_path, "rt", encoding="utf-8") as fh:
            for line in fh:
                obj = json.loads(line)
                ceb_text = obj["set"][1]
                words: list[str] = []
                for m in _TOKEN_RE.findall(ceb_text.lower()):
                    w = m.strip("'-")
                    if not w:
                        continue
                    ceb_counts[w] += 1
                    words.append(w)
                    # Also index hyphen-collapsed spelling (e.g. "tan-awa" -> "tanawa").
                    if "-" in w:
                        collapsed = w.replace("-", "")
                        if len(collapsed) >= 3:
                            ceb_counts[collapsed] += 1
                for prev_w, cur_w in zip(words, words[1:]):
                    bigram_counts[(prev_w, cur_w)] += 1

        # 2. Load MIT English top-30k word frequencies
        en_counts: Counter[str] = Counter()
        req = urllib.request.Request(
            ENGLISH_FREQ_URL, headers={"User-Agent": "TranscriptiBuddy/0.2"}
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            for idx, raw_line in enumerate(resp.read().decode("utf-8").splitlines()):
                if idx >= 30000:
                    break
                parts = raw_line.strip().split()
                if len(parts) != 2:
                    continue
                w = parts[0].lower().strip("'-")
                if not w or not w.replace("'", "").isalpha():
                    continue
                try:
                    en_counts[w] = int(parts[1])
                except ValueError:
                    continue

        # Normalize Cebuano and English onto a balanced log-probability scale so
        # Cebuano isn't drowned out by English corpus size (~500M vs 2.2M tokens).
        ceb_total = max(1, sum(c for c in ceb_counts.values() if c >= 2))
        en_total = max(1, sum(en_counts.values()))

        unigrams: dict[str, float] = {}
        ceb_vocab: set[str] = set()

        for w, c in ceb_counts.items():
            if c >= 2:
                # Slight prior favoring Cebuano in Cebuano/Bislish mode.
                unigrams[w] = round(math.log((c + 0.5) / ceb_total) + 0.35, 4)
                ceb_vocab.add(w)

        for w, c in en_counts.items():
            en_score = round(math.log((c + 0.5) / en_total), 4)
            if w not in unigrams or en_score > unigrams[w]:
                unigrams[w] = en_score

        # Keep frequent Cebuano bigrams (count >= 4) as a gentle phrase bonus.
        bigrams: dict[str, float] = {}
        for (w1, w2), c in bigram_counts.items():
            if c >= 4 and w1 in ceb_vocab and w2 in ceb_vocab:
                # Conditional log bonus capped nicely so it nudges boundaries cleanly.
                cond = min(1.5, 0.25 * math.log1p(c))
                bigrams[f"{w1} {w2}"] = round(cond, 4)

        payload = {
            "unigrams": unigrams,
            "bigrams": bigrams,
            "ceb_words": sorted(ceb_vocab),
        }
        lex_file.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        return cls(
            unigram_scores=unigrams,
            bigram_scores=bigrams,
            ceb_words=ceb_vocab,
        )

    def is_known(self, word: str) -> bool:
        w = word.lower().strip("'-.,?!:;")
        return w in self.unigram_scores or w.replace("-", "") in self.unigram_scores

    def word_bonus(self, word: str, prev_word: str | None = None) -> float:
        """Score a completed word for CTC beam search."""
        w = word.lower().strip("'-.,?!:;")
        if not w:
            return 0.0

        # Penalty for vowelless consonant soup (e.g., "nkg")
        if len(w) >= 3 and not any(ch in _VOWELS for ch in w) and w not in _VALID_VOWELLESS:
            return -5.5

        score = self.unigram_scores.get(w)
        if score is None:
            # Unknown word penalty (moderate so genuine proper names survive high acoustic confidence).
            return -2.6

        # Map log-prob (~[-14, -2]) into a positive bonus ~[0.4, 2.8]
        bonus = max(0.3, 3.2 + 0.20 * score)
        if prev_word:
            pw = prev_word.lower().strip("'-.,?!:;")
            bonus += self.bigram_scores.get(f"{pw} {w}", 0.0)
        return bonus

    def _phonetic_distance(self, a: str, b: str) -> float:
        """Weighted Levenshtein distance favoring Cebuano vowel confusions (e/i, o/u, e/a)."""
        m, n = len(a), len(b)
        prev = [float(j) for j in range(n + 1)]
        for i in range(1, m + 1):
            curr = [float(i)] + [0.0] * n
            ca = a[i - 1]
            for j in range(1, n + 1):
                cb = b[j - 1]
                if ca == cb:
                    sub_cost = 0.0
                elif (ca, cb) in _CLOSE_VOWEL_PAIRS:
                    sub_cost = 0.45
                else:
                    sub_cost = 1.0
                ins_cost = 0.65 if cb in _VOWELS else 1.0
                del_cost = 0.85 if ca in _VOWELS else 1.0
                curr[j] = min(
                    prev[j] + del_cost,
                    curr[j - 1] + ins_cost,
                    prev[j - 1] + sub_cost,
                )
            prev = curr
        return prev[n]

    def correct_oov_word(self, word: str) -> str:
        """Conservatively correct an unknown non-word (like 'ditalya' -> 'detalye')
        if there is a close, unambiguous Cebuano/English phonetic match.
        """
        w = word.lower().strip("'-.,?!:;")
        if len(w) < 3 or self.is_known(w):
            return word

        # Only attempt correction for 4+ char words or vowelless 3-char words like "nkg".
        is_vowelless = not any(ch in _VOWELS for ch in w)
        if len(w) < 4 and not is_vowelless:
            return word

        max_dist = 1.15 if len(w) <= 5 else 1.55
        if is_vowelless:
            max_dist = 1.4

        best_word: str | None = None
        best_rank = -1e9
        min_len = max(3, len(w) - 1)
        max_len = len(w) + (2 if is_vowelless else 1)

        for length in range(min_len, max_len + 1):
            for cand in self._by_len.get(length, ()):
                # Quick first-letter filter unless missing leading char on short word
                if cand[0] != w[0] and not is_vowelless:
                    continue
                if abs(len(cand) - len(w)) > 2:
                    continue
                dist = self._phonetic_distance(w, cand)
                if dist <= max_dist:
                    # Prefer closer phonetic match, breaking ties by corpus frequency + Cebuano preference
                    ceb_boost = 0.4 if cand in self.ceb_words else 0.0
                    rank = -2.2 * dist + 0.15 * self.unigram_scores[cand] + ceb_boost
                    if rank > best_rank:
                        best_rank = rank
                        best_word = cand

        return best_word if best_word is not None else word

    def polish_text(self, text: str) -> str:
        if not text:
            return text
        words = text.split()
        return " ".join(self.correct_oov_word(w) for w in words)
