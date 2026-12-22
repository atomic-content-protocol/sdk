"""Re-score LAB-1848 results: decode HTML entities left in page text by the extractor,
set aside pages that are not the page (Google Maps short links, Instagram login shell),
and report strict (exact) and near-verbatim (>=80% of the quote's 5-word runs on the page) grounding."""
import json, re, unicodedata, html, sys
HERE = sys.argv[1] if len(sys.argv) > 1 else "out"
S = {c['card_id']: c for c in json.load(open(f'{HERE}/sample.json'))['cards']}
R = json.load(open(f'{HERE}/results.json'))['results']
def dec(s): return html.unescape(html.unescape(s or ''))
def norm(s):
    s = unicodedata.normalize('NFKC', dec(s)).lower().replace('\u2019',"'").replace('\u2018',"'").replace('\u201c','"').replace('\u201d','"')
    return re.sub(r'\s+',' ', re.sub(r'[^\w\s]',' ', s)).strip()
def grams(s,n=5):
    w=norm(s).split(); return [' '.join(w[i:i+n]) for i in range(len(w)-n+1)]
INVALID = {cid for cid,c in S.items() if 'maps.app.goo.gl' in c['source_url'] or 'instagram.com' in c['source_url']}
def score(q, page):
    if not q: return 'none', 0.0
    if len(norm(q).split()) < 5: return 'short', 0.0
    if f' {norm(q)} ' in f' {norm(page)} ': return 'exact', 1.0
    g=grams(q); P=set(grams(page)); v=sum(x in P for x in g)/len(g)
    return ('near' if v>=0.8 else 'off'), v
out={}
for arm in 'AB':
    rows=[(r['card_id'],s) for r in R if r['card_id'] not in INVALID and arm in r and 'sentences' in r[arm] for s in r[arm]['sentences']]
    cards={cid for cid,_ in rows}
    res=[(cid,s,*score(s['quote'],S[cid]['page_text'])) for cid,s in rows]
    n=len(res); ex=sum(k=='exact' for *_,k,_ in res); nr=sum(k=='near' for *_,k,_ in res)
    full=sum(all(k in('exact','near') for c,_,k,_ in res if c==cid) for cid in cards)
    by={k:sum(1 for *_,kk,_ in res if kk==k) for k in ('exact','near','off','short','none')}
    out[arm]=dict(cards=len(cards),sentences=n,exact=ex,near=nr,exact_pct=round(100*ex/n,1),exact_or_near_pct=round(100*(ex+nr)/n,1),cards_all_supported=full,by_kind=by)
    out[arm+'_unsupported']=[(cid,s['sentence'],k,round(v,2)) for cid,s,k,v in res if k in('off','short','none')]
json.dump({'invalid_pages':sorted(INVALID),**out},open(f'{HERE}/rescore.json','w'),indent=2)
for arm in 'AB': print(arm, out[arm])
print('set aside:', len(INVALID))
print('\nA unsupported after rescore:'); [print(' ',c[:8],k,v,'|',s[:110]) for c,s,k,v in out['A_unsupported']]
