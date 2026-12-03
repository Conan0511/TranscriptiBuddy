import math
import re
from collections import defaultdict

import numpy as np

from app.engines.lexicon import CebEnLexicon

_NEG_INF = float("-inf")


def _log_add(a: float, b: float) -> float:
    if a == _NEG_INF:
        return b
    if b == _NEG_INF:
        return a
    if a < b:
        a, b = b, a
    return a + math.log1p(math.exp(b - a))


def decode_ctc_with_lexicon(
    logits: np.ndarray,
    tokens: list[str],
    allowed_mask: np.ndarray,
    lexicon: CebEnLexicon,
    blank_id: int = 0,
    beam_width: int = 24,
    top_k: int = 6,
    lm_weight: float = 0.85,
) -> str:
    """Lexicon-guided CTC Prefix Beam Search over frame logits [T, V].

    Uses acoustic probabilities together with the Cebuano + English frequency
    lexicon at word boundaries so weak vowels and word splits resolve to real
    Cebuano/English words rather than consonant fragments like 'nkg'.
    """
    masked = logits.astype(np.float32, copy=True)
    masked[:, ~allowed_mask] = -1e9

    # Numerically stable log-softmax along vocabulary axis.
    max_per_frame = np.max(masked, axis=-1, keepdims=True)
    shifted = masked - max_per_frame
    log_probs = shifted - np.log(np.sum(np.exp(shifted), axis=-1, keepdims=True))

    # Each beam entry maps prefix -> (p_blank, p_non_blank, lm_score)
    beams: dict[str, tuple[float, float, float]] = {"": (0.0, _NEG_INF, 0.0)}

    num_frames = log_probs.shape[0]
    k = min(top_k, log_probs.shape[1])

    for t in range(num_frames):
        frame_lp = log_probs[t]
        top_ids = np.argpartition(frame_lp, -k)[-k:]
        # Ensure blank is always evaluated
        if blank_id not in top_ids:
            top_ids = np.append(top_ids, blank_id)

        next_beams: dict[str, list[float]] = defaultdict(
            lambda: [_NEG_INF, _NEG_INF, 0.0]
        )

        for prefix, (p_b, p_nb, lm_score) in beams.items():
            p_total = _log_add(p_b, p_nb)

            for tid in top_ids.tolist():
                lp = float(frame_lp[tid])

                if tid == blank_id:
                    entry = next_beams[prefix]
                    entry[0] = _log_add(entry[0], p_total + lp)
                    entry[2] = lm_score
                    continue

                ch = tokens[tid]
                # Avoid leading or repeated spaces
                if ch == " " and (not prefix or prefix.endswith(" ")):
                    entry = next_beams[prefix]
                    entry[0] = _log_add(entry[0], p_total + lp)
                    entry[2] = lm_score
                    continue

                end_ch = prefix[-1] if prefix else ""
                if ch == end_ch:
                    # Repeating same char: only blank-terminated path extends prefix
                    same_entry = next_beams[prefix]
                    same_entry[1] = _log_add(same_entry[1], p_nb + lp)
                    same_entry[2] = lm_score

                    if p_b > _NEG_INF:
                        new_prefix = prefix + ch
                        ext_entry = next_beams[new_prefix]
                        ext_entry[1] = _log_add(ext_entry[1], p_b + lp)
                        ext_entry[2] = lm_score
                else:
                    new_prefix = prefix + ch
                    new_lm = lm_score
                    if ch == " ":
                        # Word boundary reached -> score completed word with lexicon!
                        parts = prefix.split(" ")
                        completed = parts[-1]
                        prev_w = parts[-2] if len(parts) >= 2 else None
                        new_lm = lm_score + lm_weight * lexicon.word_bonus(
                            completed, prev_w
                        )
                    ext_entry = next_beams[new_prefix]
                    ext_entry[1] = _log_add(ext_entry[1], p_total + lp)
                    ext_entry[2] = new_lm

        # Prune to top beam_width hypotheses by acoustic + LM score
        ranked = sorted(
            next_beams.items(),
            key=lambda kv: _log_add(kv[1][0], kv[1][1]) + kv[1][2],
            reverse=True,
        )[:beam_width]
        beams = {p: (vals[0], vals[1], vals[2]) for p, vals in ranked}

    # Finalize: score the trailing word (not followed by space)
    best_prefix = ""
    best_score = _NEG_INF
    for prefix, (p_b, p_nb, lm_score) in beams.items():
        clean = prefix.strip()
        final_lm = lm_score
        if clean and not prefix.endswith(" "):
            parts = clean.split(" ")
            trailing = parts[-1]
            prev_w = parts[-2] if len(parts) >= 2 else None
            final_lm += lm_weight * lexicon.word_bonus(trailing, prev_w)
        total = _log_add(p_b, p_nb) + final_lm
        if total > best_score:
            best_score = total
            best_prefix = clean

    decoded = re.sub(r"\s+", " ", best_prefix).strip()
    return lexicon.polish_text(decoded)
