#!/usr/bin/env bash
# Production/local smoke test (simulation mode): official template, golden scenario driven through the
# simulation console API, exact TC-X01 report check, and one invalid upload.
# Usage: scripts/smoke.sh https://your-app.vercel.app
set -euo pipefail
BASE="${1:-http://localhost:3000}"
up() { curl -sS -X POST -F "file=@$1" "$BASE/api/upload"; }
echo "== official template (TC-V26)"
TPL=$(up fixtures/template_sample.xlsx | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('runId',''))")
[ -n "$TPL" ] || { echo "template upload failed"; exit 1; }
curl -sS -X POST "$BASE/api/sim/fast-forward" -H 'content-type: application/json' -d "{\"runId\":\"$TPL\",\"minutes\":46}" >/dev/null
TREP=$(curl -sS "$BASE/api/events/$TPL/report?format=txt")
[ "$TREP" = "$(printf 'G001 | NO_REPLY | 0\n\nTotal headcount: 0\n\nDietary requirements:\nNone: 0')" ] && echo "template report: EXACT MATCH (NO_REPLY + escalation)" || { echo "template report mismatch:"; echo "$TREP"; exit 1; }
echo "== golden scenario"
RUN=$(up fixtures/golden_ev01.xlsx | python3 -c "import json,sys;d=json.load(sys.stdin);print(d['runId'])")
echo "run $RUN"
r() { curl -sS -X POST "$BASE/api/sim/reply" -H 'content-type: application/json' -d "{\"runId\":\"$RUN\",\"guestId\":\"$1\",\"text\":\"$2\"}" | python3 -c "import json,sys;d=json.load(sys.stdin);g=[x for x in d['guests'] if x['guestId']=='$1'][0];print(' $1',g['state'],g['plusOnes'],g['diets'])"; }
ff() { curl -sS -X POST "$BASE/api/sim/fast-forward" -H 'content-type: application/json' -d "{\"runId\":\"$RUN\",\"minutes\":$1}" | python3 -c "import json,sys;d=json.load(sys.stdin);print(' t =',d['now'],d['run']['status'])"; }
ff 5;  r G001 "Yes, coming with my husband. I'm vegetarian, he eats everything."
ff 5;  r G002 "Sorry, I'm travelling that week."
ff 2;  r G003 "Count me in with my wife and son. Wife is vegan."
ff 3;  r G005 "maybe, let me check"
ff 10; r G006 "Yes, +1"
ff 5;  r G005 "Yes I'll be there, gluten-free please"
ff 20; r G008 "I'll come alone, Jain food"
ff 41
curl -sS "$BASE/api/events/$RUN/report?format=txt" > /tmp/bb_report.txt
cat > /tmp/bb_expected.txt <<'TXT'
G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | ATTENDING | 3
G004 | NO_REPLY | 0
G005 | WAITLISTED | 0
G006 | ATTENDING | 1
G007 | NO_REPLY | 0
G008 | ATTENDING | 1

Total headcount: 7

Dietary requirements:
None: 4
Jain: 1
Vegan: 1
Vegetarian: 1
TXT
if cmp -s /tmp/bb_report.txt /tmp/bb_expected.txt; then echo "TC-X01 report: EXACT MATCH"; else echo "TC-X01 report: MISMATCH"; diff /tmp/bb_report.txt /tmp/bb_expected.txt || true; exit 1; fi
curl -sS "$BASE/api/events/$RUN" | python3 -c "
import json,sys
d=json.load(sys.stdin)
acts=[a for a in d['activity'] if a['dir']=='out' and a['type']!='NOTICE']
print('emails (excl. notices):',len(acts))
print('all subjects prefixed:',all(a['subject'].startswith('[EV-01] ') for a in d['activity'] if a['dir']=='out'))"
echo "== invalid upload"
up fixtures/multi_error.xlsx | python3 -c "import json,sys;d=json.load(sys.stdin);print(d['ok'],len(d['errors']),'errors; host notified:',d['hostNotified'])"
echo "$RUN" > /tmp/bb_run
