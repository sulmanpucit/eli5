import json,re,sys
S=sys.argv[1]
text=json.load(open('/Applications/MAMP/htdocs/eli5/.claude/worktrees/agent-ae3732b01cbe8780a/apps/video/src/proto3d/sky-blue-script.json'))['text']
norm=lambda w:re.sub(r"[^a-z0-9']","",w.lower().replace('’',"'"))
script=[norm(w) for w in text.split() if norm(w)]
for v in ['Brian','Chris','Eric','Sarah']:
    chunks=json.load(open(f'{S}/{v}-timestamps.json'))
    chars=[];st=[];en=[]
    for c in chunks: chars+=c['characters'];st+=c['character_start_times_seconds'];en+=c['character_end_times_seconds']
    words=[];cur='';s0=None
    for ch,s,e in zip(chars,st,en):
        if ch.isspace():
            if cur: words.append((cur,s0,last)); cur=''
        else:
            if not cur: s0=s
            cur+=ch; last=e
    if cur: words.append((cur,s0,last))
    got=[norm(w) for w,_,_ in words if norm(w)]
    mono=all(words[i][1]<=words[i+1][1] for i in range(len(words)-1))
    print(v, 'script',len(script),'timed',len(got),'match',got==script,'monotonic',mono,'last word end',round(words[-1][2],2))
    if got!=script:
        for i,(a,b) in enumerate(zip(script,got)):
            if a!=b: print('  first diff at',i,a,b); break
