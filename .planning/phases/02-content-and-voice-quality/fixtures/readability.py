import json, re, sys
def syl(w):
    w = w.lower().strip("'")
    w = re.sub(r"'s$|n't$|'re$|'ll$|'ve$|'d$", "", w)
    if not w: return 1
    if len(w) <= 3: return 1
    w2 = re.sub(r"(?:[^laeiouy]es|ed|[^laeiouy]e)$", "", w)
    w2 = re.sub(r"^y", "", w2)
    n = len(re.findall(r"[aeiouy]{1,2}", w2))
    return max(1, n)
def text_of(d):
    if 'beats' in d and isinstance(d.get('hook'), str):
        return ' '.join([d['hook']] + [b['narration'] for b in d['beats']] + [d['loopBackClose']])
    return ' '.join(b['narration'] for b in d['beats'])
def stats(t):
    sents = [s for s in re.split(r'(?<=[.!?])\s+|\.\.\.', t) if re.search(r'[A-Za-z]', s)]
    words = re.findall(r"[A-Za-z][A-Za-z'-]*", t)
    sy = [syl(w) for w in words]
    W, S, Y = len(words), len(sents), sum(sy)
    fk = 0.39*W/S + 11.8*Y/W - 15.59
    fre = 206.835 - 1.015*W/S - 84.6*Y/W
    poly = sum(1 for s in sy if s >= 3)
    longest = max(len(re.findall(r"[A-Za-z][A-Za-z'-]*", s)) for s in sents)
    hard = sorted({w.lower() for w,s in zip(words,sy) if s>=3})
    return dict(words=W, sentences=S, wps=round(W/S,1), longest_sentence=longest, syl_per_word=round(Y/W,2), fk_grade=round(fk,1), flesch_ease=round(fre,1), pct_3plus_syl=round(100*poly/W,1), hard_words=hard)
for p in sys.argv[1:]:
    d = json.load(open(p)); print(p.split('/')[-1], json.dumps(stats(text_of(d))))
