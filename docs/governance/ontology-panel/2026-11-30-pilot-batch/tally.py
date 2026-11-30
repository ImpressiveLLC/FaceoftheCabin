import json,glob,collections
lens=['safety','building','hvac','clarity','evidence']
B={l:json.load(open(f'/tmp/panel/{l}.json'))['profiles'] for l in lens}
out={}
for p in ['1','2','3','4','5']:
    ballots=[B[l][p]['ranking'] for l in lens]
    none=sum(1 for l in lens if B[l][p].get('none_acceptable'))
    cands=set(sum(ballots,[]))
    ballots=[b+[c for c in sorted(cands|set(sum(ballots,[]))) if c not in b] for b in ballots]; cands=set(ballots[0])
    safety=ballots[0]
    alive=set(cands); rounds=[]
    while True:
        cnt=collections.Counter({c:0 for c in alive})
        for b in ballots:
            for c in b:
                if c in alive: cnt[c]+=1;break
        rounds.append(dict(cnt))
        top=max(cnt.values())
        if top*2>len(ballots) or len(alive)==1:
            w=[c for c in alive if cnt[c]==top]
            w=sorted(w,key=lambda c:safety.index(c))[0]; break
        low=min(cnt.values())
        lows=[c for c in alive if cnt[c]==low]
        elim=sorted(lows,key=lambda c:-safety.index(c))[0]  # worst on safety out
        alive.discard(elim)
    out[p]=dict(winner=w,rounds=rounds,none_votes=none,ballots={l:B[l][p]['ranking'] for l in lens})
    print(p,'winner',w,'none',none,'rounds',rounds,{l:B[l][p]['ranking'][:3] for l in lens})
json.dump(out,open('/tmp/panel/tally.json','w'),indent=1)
