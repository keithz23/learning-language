"""Local review tool for the starter lists: a tiny stdlib HTTP server bound to 127.0.0.1 plus pure functions.

It edits the canonical curriculum/<lang>/<theme>.csv files in place (same format, same validator). It never approves
anything by itself: a decision is only written when a person submits one with their name. No dependencies, no network.
"""
import csv
import datetime
import json
import os
import re
import shutil
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from etl import audio as aud
from etl import content as ct
from etl import grammar as gram
from etl import curriculum as cu
from etl import units as un

LANGS = ("en",)
DECISIONS = ("pending", "keep", "drop", "unsure")
MAX_BODY = 65536
_NAME = re.compile(r"[A-Za-z0-9 ._@-]{1,40}")
_LOCK = threading.Lock()


class ReviewError(Exception):
    pass


def _dir(root: Path, lang: str) -> Path:
    if lang not in LANGS:
        raise ReviewError(f"unknown language {lang!r}")
    return Path(root) / lang


def themes(root: Path, lang: str) -> list:
    return sorted(p.stem for p in _dir(root, lang).glob("*.csv"))


def _evidence(root: Path, lang: str, theme: str) -> dict:
    p = _dir(root, lang) / "_candidates" / f"{theme}.csv"
    if not p.exists():
        return {}
    with open(p, encoding="utf-8", newline="") as fh:
        return {r["lexeme_key"]: r for r in csv.DictReader(fh)}


def load_rows(root: Path, lang: str, theme: str | None = None, status: str | None = None) -> list:
    out = []
    for t in ([theme] if theme else themes(root, lang)):
        p = _dir(root, lang) / f"{t}.csv"
        if not p.exists():
            raise ReviewError(f"unknown theme {t!r}")
        ev = _evidence(root, lang, t)
        for r in cu._read(p)[1]:
            if status and r["decision"] != status:
                continue
            c = ev.get(r["lexeme_key"], {})
            out.append({**r, "theme": t, "evidence": {"source_key": c.get("source_key", ""), "source_locator": c.get("source_locator", ""),
                                                      "rule_ids": c.get("rule_ids", ""), "topic_slugs": c.get("topic_slugs", "")}})
    return out


def coverage(root: Path, lang: str) -> dict:
    out = {}
    for t in themes(root, lang):
        rows = cu._read(_dir(root, lang) / f"{t}.csv")[1]
        c = {d: 0 for d in DECISIONS}
        for r in rows:
            c[r["decision"]] += 1
        out[t] = {"rows": len(rows), **c, "reviewed": len(rows) - c["pending"]}
    tot = {k: sum(v[k] for v in out.values()) for k in ("rows", "pending", "keep", "drop", "unsure", "reviewed")}
    return {"themes": out, "total": tot}


def apply_review(root: Path, lang: str, theme: str, key: str, decision: str, reviewer: str, note: str = "", today: datetime.date | None = None) -> dict:
    """Set one row's decision. pending clears reviewer and date. The file is validated before and after and replaced atomically."""
    if decision not in DECISIONS:
        raise ReviewError(f"decision must be one of {DECISIONS}")
    if decision != "pending" and not _NAME.fullmatch(reviewer or ""):
        raise ReviewError("enter your name (letters, digits, space . _ @ -, up to 40) to record a decision")
    if len(note) > 300 or "\n" in note or "\r" in note:
        raise ReviewError("note must be a single line of at most 300 characters")
    path = _dir(root, lang) / f"{theme}.csv"
    if not path.exists():
        raise ReviewError(f"unknown theme {theme!r}")
    with _LOCK:
        problems = cu.validate_file(path)
        if problems:
            raise ReviewError(f"{path.name} is invalid before editing: {problems[0]}")
        comments, rows = cu._read(path)
        hit = [r for r in rows if r["lexeme_key"] == key]
        if len(hit) != 1:
            raise ReviewError(f"no such row {key!r} in {theme}")
        r = hit[0]
        r["decision"] = decision
        r["reviewer"] = "" if decision == "pending" else reviewer
        r["reviewed_on"] = "" if decision == "pending" else (today or datetime.date.today()).isoformat()
        r["note"] = note
        tdir = Path(tempfile.mkdtemp(dir=path.parent, prefix=".tmp-"))
        tmp = tdir / path.name  # same file name so the theme check in validate_file holds
        try:
            cu._write(tmp, rows)
            problems = cu.validate_file(tmp)
            if problems:
                raise ReviewError(f"edit rejected: {problems[0]}")
            os.replace(tmp, path)
        finally:
            shutil.rmtree(tdir, ignore_errors=True)
    return r


PAGE = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Starter review</title>
<style>body{font:15px system-ui;margin:16px;max-width:1000px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left;vertical-align:top}
.keep{background:#e8f5e9}.drop{background:#fdecea}.unsure{background:#fff8e1}button{margin:1px;padding:4px 8px}code{font-size:12px;color:#555}#cov{margin:8px 0}</style>
<p><a href="/reading">Reading passages review &rarr;</a> &middot; <a href="/audio">Audio review &rarr;</a> &middot; <a href="/grammar">Grammar review &rarr;</a> &middot; <a href="/curriculum">Curriculum units review &rarr;</a></p><h1>Starter list review</h1><p>Label for approved content: <b>Starter (curated)</b>. Nothing is approved until you press Keep. Changes are saved to <code>curriculum/en/*.csv</code> immediately.</p>
<p>Language <select id=lang><option>en</option></select> Theme <select id=theme></select> Status <select id=status><option value="">all</option><option>pending</option><option>keep</option><option>drop</option><option>unsure</option></select>
Your name <input id=who size=14 placeholder="reviewer name"></p><div id=cov></div><p id=msg role=status></p><table id=t></table>
<script>
const $=id=>document.getElementById(id),H={'X-Review':'1','Content-Type':'application/json'};
async function api(p,o){const r=await fetch(p,o);const j=await r.json();if(!r.ok)throw new Error(j.error||r.status);return j}
$('who').value=localStorage.who||'';$('who').oninput=()=>localStorage.who=$('who').value;
async function init(){const c=await api('/api/coverage?lang='+$('lang').value);const cur=$('theme').value;$('theme').innerHTML='<option value="">all</option>'+Object.keys(c.themes).map(t=>`<option>${t}</option>`).join('');$('theme').value=cur;
const x=c.total;$('cov').textContent=`Reviewed ${x.reviewed} of ${x.rows}: ${x.keep} keep, ${x.drop} drop, ${x.unsure} unsure, ${x.pending} pending. `+Object.entries(c.themes).map(([t,v])=>`${t} ${v.reviewed}/${v.rows}`).join(' · ')}
async function load(){await init();const q=new URLSearchParams({lang:$('lang').value,theme:$('theme').value,status:$('status').value});const rows=await api('/api/rows?'+q);
$('t').innerHTML='<tr><th>Word<th>POS<th>Level<th>Source evidence<th>Flags<th>Decision<th>Note</tr>';
for(const r of rows){const tr=document.createElement('tr');tr.className=r.decision;const e=r.evidence;
tr.innerHTML=`<td><b>${esc(r.headword)}</b><br><code>${esc(r.lexeme_key)}</code><td>${esc(r.pos)}<td>${esc(r.cefr)}<td>${esc(r.source_fields)}: ${esc(r.source_labels)}<br><code>${esc(e.source_key)} · ${esc(e.source_locator)} · rule ${esc(e.rule_ids)}</code><td>${esc(r.flags)}<td></td><td><input size=22 value="${esc(r.note)}" maxlength=300>`;
const td=tr.children[5],inp=tr.querySelector('input');td.textContent=r.decision+(r.reviewer?` (${r.reviewer} ${r.reviewed_on})`:'')+' ';
for(const d of ['keep','drop','unsure','pending']){const b=document.createElement('button');b.textContent=d==='unsure'?'needs correction':d==='pending'?'reset':d;b.onclick=async()=>{try{await api('/api/review',{method:'POST',headers:H,body:JSON.stringify({lang:$('lang').value,theme:r.theme,key:r.lexeme_key,decision:d,reviewer:$('who').value,note:inp.value})});$('msg').textContent='Saved '+r.headword;load()}catch(x){$('msg').textContent='Error: '+x.message}};td.append(b)}
$('t').append(tr)}}
function esc(s){return String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
for(const i of ['lang','theme','status'])$(i).onchange=load;load();
</script>"""


READING_PAGE = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Reading review</title>
<style>body{font:15px system-ui;margin:16px;max-width:1100px}.row{border-bottom:1px solid #ddd;padding:6px;cursor:pointer}.row:hover{background:#f4f4f4}
.approved{background:#e8f5e9}.rejected{background:#fdecea}.needs-correction{background:#fff8e1}.in-review{background:#eef3fb}fieldset{margin:10px 0;border:1px solid #ccc}
input[type=text],textarea{width:100%;box-sizing:border-box;font:inherit}.s{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:3px 0}code{font-size:12px;color:#555}button{margin:2px;padding:4px 8px}
.warn{color:#b00020}.tag{display:inline-block;padding:1px 6px;border-radius:8px;background:#eee;font-size:12px}</style>
<p><a href="/">&larr; Starter lists</a></p><h1>Reading passages review</h1>
<p>Generated drafts stay <b>pending</b> until a person approves <b>each part</b>. A passage enters a production pack only when all six parts are approved. Editing any text resets that part to pending. Labels are curated (<b>Reading (curated)</b>), never CEFR/TOCFL.</p>
<p>Your name <input id=who size=14 placeholder="reviewer name"> Language <select id=lang><option>en</option><option>zh</option></select></p><div id=cov></div><p id=msg role=status></p>
<div id=list></div><div id=detail></div>
<script>
const $=id=>document.getElementById(id),H={'X-Review':'1','Content-Type':'application/json'};
function esc(s){return String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
async function api(p,o){const r=await fetch(p,o);const j=await r.json();if(!r.ok)throw new Error(j.error||r.status);return j}
$('who').value=localStorage.who||'';$('who').oninput=()=>localStorage.who=$('who').value;
const post=(p,b)=>api(p,{method:'POST',headers:H,body:JSON.stringify(b)});
async function loadList(){const c=await api('/api/rd/coverage');const x=c.languages[$('lang').value];
$('cov').textContent=`${$('lang').value}: ${x.drafts} drafts, ${x.approved} approved, ${x['in-review']} in review, ${x.pending} pending, ${x['needs-correction']} need correction, ${x.rejected} rejected; ${x.questions} questions.`;
const l=await api('/api/rd/list?lang='+$('lang').value);$('list').innerHTML='';
for(const p of l){const d=document.createElement('div');d.className='row '+p.overall;d.innerHTML=`<b>${esc(p.title)}</b> <span class=tag>${esc(p.overall)}</span> <code>${esc(p.slug)} · ${esc(p.topic)} · ${esc(p.levelLabel)}</code>`;d.onclick=()=>open_(p.slug);$('list').append(d)}}
async function open_(slug){const lang=$('lang').value;const d=await api(`/api/rd/passage?lang=${lang}&slug=${slug}`);const dr=d.draft;let h='';
h+=`<h2>${esc(dr.title)}</h2><p>${esc(dr.summary)}</p><p><span class=tag>${esc(dr.curationLabel)} ${esc(dr.levelLabel)}</span> <span class=tag>topic: ${esc(dr.topic)}</span></p>`;
h+=`<p><b>Generation:</b> ${esc(dr.generation.method)} · ${esc(dr.generation.tool)} · ${esc(dr.generation.date)}<br>${esc(dr.generation.note||'')}</p>`;
h+='<fieldset><legend>Text and Vietnamese translation (edit if needed, then Save edits)</legend>';let i=0;
dr.paragraphs.forEach((para,pi)=>{h+=`<div><code>paragraph ${pi+1}</code></div>`;for(const s of para){h+=`<div class=s><input type=text data-k=t data-i=${i} value="${esc(s.text)}"><input type=text data-k=v data-i=${i} value="${esc(s.vi)}"></div>`;i++}});
h+='</fieldset><fieldset><legend>Vocabulary references</legend>';
for(const v of d.vocab){h+=`<div>${esc(v.surface)} → <b>${esc(v.headword)}</b> ${v.status==='resolved'?'<span class=tag>resolved</span> '+esc(v.candidates[0].pos)+': '+esc(v.candidates[0].gloss):`<span class=warn>${esc(v.status)}</span> ${v.candidates.map(c=>esc(c.lemma+' ('+c.pos+')')).join(', ')}`}</div>`}
h+='</fieldset><fieldset><legend>Comprehension questions</legend>';
dr.questions.forEach((q,qi)=>{h+=`<div style="margin:8px 0"><code>${esc(q.kind)}</code><input type=text data-k=qp data-i=${qi} value="${esc(q.prompt)}">`;
q.choices.forEach((c,j)=>{h+=`<div>${q.kind==='cloze'?'answer':`<input type=radio name=q${qi} data-k=qc data-i=${qi} data-j=${j} ${c.correct?'checked':''}>`} <input type=text style="width:60%" data-k=qch data-i=${qi} data-j=${j} value="${esc(c.text)}"></div>`});
h+=`<input type=text data-k=qe data-i=${qi} value="${esc(q.explanation)}" placeholder=explanation></div>`});
h+='</fieldset><p><button id=saveEdits>Save edits</button> (needs your name; resets the touched parts to pending)</p>';
h+='<fieldset><legend>Review decisions</legend>';
for(const f of ['text','translation','vocab','questions','labels','source']){const r=dr.reviews[f];h+=`<div class="row ${r.status}" style="cursor:default"><b>${f}</b>: ${esc(r.status)} ${r.by?`(${esc(r.by)} ${esc(r.on)})`:''} <input type=text style="width:30%" id=n_${f} value="${esc(r.note)}" placeholder=note> `;
for(const dd of [['approved','approve'],['needs-correction','needs correction'],['rejected','reject'],['pending','reset']])h+=`<button data-f=${f} data-d=${dd[0]}>${dd[1]}</button>`;h+='</div>'}
h+='</fieldset>';$('detail').innerHTML=h;
document.querySelectorAll('button[data-f]').forEach(b=>b.onclick=async()=>{try{await post('/api/rd/review',{lang,slug,facet:b.dataset.f,decision:b.dataset.d,reviewer:$('who').value,note:$('n_'+b.dataset.f).value});$('msg').textContent='Saved '+b.dataset.f;await loadList();open_(slug)}catch(x){$('msg').textContent='Error: '+x.message}});
$('saveEdits').onclick=async()=>{const patch={sentences:[],questions:[],fields:{}};const orig=dr;let k=0;const flat=[].concat(...dr.paragraphs);
document.querySelectorAll('input[data-k]').forEach(e=>{const i=+e.dataset.i,j=+e.dataset.j;const kk=e.dataset.k;
if(kk==='t'&&e.value!==flat[i].text)patch.sentences.push({i,field:'text',value:e.value});
if(kk==='v'&&e.value!==flat[i].vi)patch.sentences.push({i,field:'vi',value:e.value});
if(kk==='qp'&&e.value!==dr.questions[i].prompt)patch.questions.push({i,field:'prompt',value:e.value});
if(kk==='qe'&&e.value!==dr.questions[i].explanation)patch.questions.push({i,field:'explanation',value:e.value});
if(kk==='qch'&&e.value!==dr.questions[i].choices[j].text)patch.questions.push({i,j,field:'choice',value:e.value});
if(kk==='qc'&&e.checked&&!dr.questions[i].choices[j].correct)patch.questions.push({i,j,field:'correct',value:''})});
try{await post('/api/rd/edit',{lang,slug,reviewer:$('who').value,patch});$('msg').textContent='Edits saved; affected parts are pending again';await loadList();open_(slug)}catch(x){$('msg').textContent='Error: '+x.message}}}
$('lang').onchange=()=>{$('detail').innerHTML='';loadList()};loadList();
</script>"""


AUDIO_PAGE = """<!doctype html><meta charset=utf-8><title>Audio review</title>
<style>body{font:16px system-ui;max-width:900px;margin:20px auto;padding:0 12px}.card{border:1px solid #bbb;border-radius:8px;padding:10px;margin:10px 0}.bad{color:#a00}button{min-height:36px;margin:2px}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}</style>
<p><a href="/">Starter lists</a> &middot; <a href="/reading">Reading passages</a></p><h1>Audio review</h1>
<p>Listen to each clip against the text. <b>Nothing is approved until you press Approve with your name.</b> Machine-generated (TTS) audio can never enter a production pack, only a labelled preview pack.</p>
<div class=row><select id=lang><option>en<option>zh</select> <input id=who placeholder="Your name" maxlength=40> <span id=msg></span></div><div id=list></div><div id=one></div>
<script>
const $=id=>document.getElementById(id);
const api=async u=>{const r=await fetch(u);const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
const post=async(u,b)=>{const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json','X-Review':'1'},body:JSON.stringify(b)});const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function loadList(){const l=await api('/api/au/list?lang='+$('lang').value);$('list').innerHTML=l.length?'':'<p>No audio drafts yet. Use <code>python3 -m etl.cli audio register</code>.</p>';
for(const x of l){const d=document.createElement('div');d.className='card';d.innerHTML=`<b>${esc(x.slug)}</b> &middot; ${esc(x.origin)} &middot; ${esc(x.locale)} &middot; <b>${esc(x.overall)}</b> <button>Open</button>`;d.querySelector('button').onclick=()=>open_(x.slug);$('list').appendChild(d)}}
async function open_(slug){const lang=$('lang').value;const d=await api(`/api/au/draft?lang=${lang}&slug=${slug}`);let h=`<div class=card><h2>${esc(slug)}</h2><p>${esc(d.draft.origin)} &middot; voice ${esc(d.draft.voice||'-')} &middot; license ${esc(d.draft.license)} &middot; ${esc(d.draft.attribution)}</p>`;
if(d.draft.origin==='tts-generated')h+='<p class=bad>Machine-generated audio. Cannot enter a production pack.</p>';
if(d.problems.length)h+='<p class=bad>'+d.problems.map(esc).join('<br>')+'</p>';
d.draft.clips.forEach((c,i)=>{h+=`<div class=row><span>#${c.sentenceOrd===null?'whole':c.sentenceOrd}</span><audio controls preload=none src="/api/au/file?lang=${lang}&slug=${slug}&i=${i}"></audio><span>${esc(d.sentences[c.sentenceOrd]||'')}</span></div>`});
for(const f of ['audio','license']){const r=d.draft.reviews[f];h+=`<div class=row><b>${f}</b> ${esc(r.status)} ${esc(r.by)} ${esc(r.on)} <input id=n_${f} placeholder=note value="${esc(r.note)}"><button data-f=${f} data-d=approved>Approve</button><button data-f=${f} data-d=needs-correction>Needs correction</button><button data-f=${f} data-d=rejected>Reject</button><button data-f=${f} data-d=pending>Reset</button></div>`}
$('one').innerHTML=h+'</div>';
document.querySelectorAll('button[data-f]').forEach(b=>b.onclick=async()=>{try{await post('/api/au/review',{lang,slug,facet:b.dataset.f,decision:b.dataset.d,reviewer:$('who').value,note:$('n_'+b.dataset.f).value});$('msg').textContent='Saved';await loadList();open_(slug)}catch(x){$('msg').textContent='Error: '+x.message}})}
$('lang').onchange=loadList;loadList();
</script>"""


GRAMMAR_PAGE = """<!doctype html><meta charset=utf-8><title>Grammar review</title>
<style>body{font:16px system-ui;max-width:960px;margin:20px auto;padding:0 12px}.card{border:1px solid #bbb;border-radius:8px;padding:10px;margin:10px 0}.bad{color:#a00}.neg{color:#a00}button{min-height:36px;margin:2px}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}small{color:#555}</style>
<p><a href="/">Starter lists</a> &middot; <a href="/reading">Reading passages</a> &middot; <a href="/audio">Audio review</a> &middot; <a href="/curriculum">Curriculum units</a></p><h1>Grammar review</h1>
<p>Read each lesson as a learner would. <b>Nothing is approved until you press Approve with your name.</b> An approval covers the exact text you saw: if the draft file is edited later, that part reads as pending again. Levels are project labels, never official CEFR/TOEIC/TOCFL/TBCL.</p>
<div class=row><select id=lang><option>en<option>zh</select> <input id=who placeholder="Your name" maxlength=40> <span id=msg></span></div><div id=list></div><div id=one></div>
<script>
const $=id=>document.getElementById(id);
const api=async u=>{const r=await fetch(u);const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
const post=async(u,b)=>{const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json','X-Review':'1'},body:JSON.stringify(b)});const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
const esc=t=>String(t==null?'':t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function loadList(){const l=await api('/api/gr/list?lang='+$('lang').value);$('list').innerHTML=l.length?'':'<p>No grammar drafts yet.</p>';
for(const x of l){const d=document.createElement('div');d.className='card';d.innerHTML=`<b>${esc(x.order)}. ${esc(x.title)}</b> <small>${esc(x.conceptKey)} &middot; ${esc(x.levelLabel)} &middot; ${x.exercises} exercises</small> &middot; <b>${esc(x.overall)}</b> <button>Open</button>`;d.querySelector('button').onclick=()=>open_(x.slug);$('list').appendChild(d)}}
const ex=e=>{let a='';if(e.choices)a=e.choices.map(c=>(c.correct?'<b>[correct]</b> ':'')+esc(c.text)+(c.tag?' <small>('+esc(c.tag)+')</small>':'')).join(' | ');
else if(e.pairs)a=e.pairs.map(p=>esc(p.left)+' = '+esc(p.right)).join(' | ');
else if(e.type==='order')a='tokens: '+e.tokens.map(esc).join(' / ')+'<br>accepted: '+e.answers.map(x=>esc(x.join(' '))).join(' | ');
else if(e.type==='error-id')a=e.tokens.map((t,i)=>e.wrong.includes(i)?'<b class=neg>['+esc(t)+']</b>':esc(t)).join(' ');
else a=(e.selfAssess?'SELF-ASSESSED. model: '+e.modelAnswers.map(esc).join(' | ')+'<br>checklist: '+esc(e.checklistVi):'accepted: '+(e.answers||[]).map(esc).join(' | '))+(e.sentence?'<br>incorrect: '+esc(e.sentence):'')+(e.source?'<br>source: '+esc(e.source):'');
return `<div class=card><small>${esc(e.key)} &middot; ${esc(e.type)} &middot; ${esc(e.stage)}</small><br>${esc(e.prompt)}<br>${a}<br><small>${esc(e.explanationVi)}</small></div>`};
async function open_(slug){const lang=$('lang').value;const r=await api(`/api/gr/draft?lang=${lang}&slug=${slug}`);const d=r.draft;let h=`<div class=card><h2>${esc(d.title)} <small>${esc(d.titleVi)}</small></h2><p>${esc(d.conceptKey)} &middot; ${esc(d.levelLabel)} (${esc(d.curationLabel)}) &middot; needs ${d.prerequisites.map(esc).join(', ')||'nothing'} &middot; ${esc(d.generation.method)}</p>`;
if(r.problems.length)h+='<p class=bad>'+r.problems.map(esc).join('<br>')+'</p>';
h+=`<h3>Explanation</h3><p>${esc(d.summaryVi)}</p><p><b>Pattern:</b> ${esc(d.pattern)}</p><p><b>Context:</b> ${esc(d.context.text)}<br>${esc(d.context.vi)}</p><ul>${d.objectives.map(o=>'<li>'+esc(o)+'</li>').join('')}</ul><ol>${d.rules.map(x=>'<li>'+esc(x.vi)+(x.pattern?' <small>'+esc(x.pattern)+'</small>':'')+'</li>').join('')}</ol>`;
if(d.exceptions.length)h+='<p><b>Exceptions:</b></p><ul>'+d.exceptions.map(x=>'<li>'+esc(x.vi)+(x.example?' <small>'+esc(x.example)+'</small>':'')+'</li>').join('')+'</ul>';
if(d.noteLocal)h+='<p><b>Local note:</b> '+esc(d.noteLocal)+'</p>';
h+='<h3>Examples</h3><ul>'+d.examples.map(e=>`<li class=${e.polarity==='negative'?'neg':''}>${e.polarity==='negative'?'[INCORRECT shown on purpose] ':''}${esc(e.text)} &mdash; ${esc(e.vi)} <small>${esc(e.noteVi)}</small></li>`).join('')+'</ul>';
h+='<h3>Common mistakes</h3><ul>'+d.mistakes.map(m=>`<li><span class=neg>${esc(m.wrong)}</span> &rarr; ${esc(m.right)} <small>(${esc(m.tag)})</small> ${esc(m.whyVi)}</li>`).join('')+'</ul>';
h+='<h3>Related words</h3><p>'+(d.vocab.map(v=>esc(v.surface)+(v.lexemeRef?'':' <b class=bad>(unresolved)</b>')).join(', ')||'none')+'</p><p>Related passages: '+(d.passages.map(esc).join(', ')||'none')+'</p>';
h+='<h3>Exercises</h3>'+d.exercises.map(ex).join('');
h+='<h3>Decisions</h3>';
for(const f of r.facets){const x=d.reviews[f.facet];h+=`<div class=row><b>${f.facet}</b> ${esc(f.status)}${f.voided?' <span class=bad>(edited after approval)</span>':''} ${esc(x.by)} ${esc(x.on)} <input id=n_${f.facet} placeholder=note value="${esc(x.note)}"><button data-f=${f.facet} data-d=approved>Approve</button><button data-f=${f.facet} data-d=needs-correction>Needs correction</button><button data-f=${f.facet} data-d=rejected>Reject</button><button data-f=${f.facet} data-d=pending>Reset</button></div>`}
$('one').innerHTML=h+'</div>';
document.querySelectorAll('button[data-f]').forEach(b=>b.onclick=async()=>{try{await post('/api/gr/review',{lang,slug,facet:b.dataset.f,decision:b.dataset.d,reviewer:$('who').value,note:$('n_'+b.dataset.f).value});$('msg').textContent='Saved';await loadList();open_(slug)}catch(x){$('msg').textContent='Error: '+x.message}})}
$('lang').onchange=loadList;loadList();
</script>"""

CURRICULUM_PAGE = """<!doctype html><meta charset=utf-8><title>Curriculum review</title>
<style>body{font:16px system-ui;max-width:980px;margin:20px auto;padding:0 12px}.card{border:1px solid #bbb;border-radius:8px;padding:10px;margin:10px 0}.bad{color:#a00}button{min-height:36px;margin:2px}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}small{color:#555}td,th{border:1px solid #ccc;padding:3px 6px;text-align:left;vertical-align:top}table{border-collapse:collapse}</style>
<p><a href="/">Starter lists</a> &middot; <a href="/reading">Reading passages</a> &middot; <a href="/audio">Audio review</a> &middot; <a href="/grammar">Grammar review</a></p><h1>Curriculum unit review</h1>
<p>A unit combines existing content by reference plus a few authored prompts. Check <b>objectives, sequence and prerequisites, activities, vocabulary, the assessment, Taiwan usage (Chinese) and provenance</b>. The grammar lessons, passages and audio it points to are reviewed on their own pages; <b>a unit is only usable in a production pack when it AND the grammar it references are approved</b>. Structural checks below are not a linguistic or pedagogical approval. <b>Nothing is approved until you press Approve with your name</b>; editing a file afterwards voids that approval. Levels are project labels, never CEFR/TOEIC/TOCFL/TBCL.</p>
<div class=row><select id=lang><option>en<option>zh</select> <input id=who placeholder="Your name" maxlength=40> <span id=msg></span></div><div id=list></div><div id=one></div>
<script>
const $=id=>document.getElementById(id);
const api=async u=>{const r=await fetch(u);const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
const post=async(u,b)=>{const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json','X-Review':'1'},body:JSON.stringify(b)});const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
const esc=t=>String(t==null?'':t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function loadList(){const l=await api('/api/cu/list?lang='+$('lang').value);$('list').innerHTML=l.length?'':'<p>No curriculum units yet.</p>';
for(const x of l){const d=document.createElement('div');d.className='card';d.innerHTML=`<b>${esc(x.order)}. ${esc(x.title)}</b> <small>${esc(x.unitKey)} &middot; ${esc(x.level)} &middot; ${x.activities} activities &middot; ${x.minutes} min</small> &middot; <b>${esc(x.overall)}</b> <button>Open</button>`;d.querySelector('button').onclick=()=>open_(x.slug);$('list').appendChild(d)}}
const act=a=>{let r='';if(a.kind==='vocab')r=a.words.map(w=>esc(w.surface)+(w.pos?' ('+esc(w.pos)+')':'')+(w.lexemeRef?'':' <b class=bad>(unresolved)</b>')).join(', ');
else if(a.kind==='grammar')r='concept '+esc(a.concept);else if(a.passage)r='passage '+esc(a.passage);
else r='<b>prompt:</b> '+esc(a.prompt)+'<br>'+esc(a.promptVi)+'<br><b>self-check:</b> '+a.checklistVi.map(esc).join(' | ')+'<br><b>model:</b> '+a.modelExamples.map(esc).join(' | ');
return `<tr><td>${esc(a.kind)}</td><td>${esc(a.titleVi)}<br><small>${esc(a.estMinutes)} min</small></td><td>${r}</td></tr>`};
async function open_(slug){const lang=$('lang').value;const r=await api(`/api/cu/draft?lang=${lang}&slug=${slug}`);const d=r.draft;let h=`<div class=card><h2>${esc(d.title)} <small>${esc(d.titleVi)}</small></h2><p>${esc(d.unitKey)} &middot; ${esc(d.level.label)} &middot; goal ${esc(d.goal.key)} &middot; path ${esc(d.path.key)} &middot; needs ${d.prerequisites.map(esc).join(', ')||'nothing'} &middot; ${esc(d.generation.method)}</p>`;
if(r.problems.length)h+='<p class=bad>'+r.problems.map(esc).join('<br>')+'</p>';
h+='<h3>Objectives</h3><ul>'+d.objectives.map(o=>'<li>'+esc(o)+'</li>').join('')+'</ul>';
if(d.noteLocal)h+='<p><b>Local (Taiwan) note:</b> '+esc(d.noteLocal)+'</p>';
for(const l of d.lessons)h+=`<h3>${esc(l.title)} <small>${esc(l.titleVi)}</small></h3><table><tr><th>Kind<th>Title<th>Content</tr>${l.activities.map(act).join('')}</table>`;
h+=`<h3>Unit check (pass ${d.assessment.passPct}%)</h3><ul>${d.assessment.criteriaVi.map(o=>'<li>'+esc(o)+'</li>').join('')}</ul><ol>${d.assessment.items.map(i=>'<li>'+(i.selfCheck?'self-check: '+esc(i.selfCheck):esc(i.concept)+' / '+esc(i.exercise))+'</li>').join('')}</ol>`;
h+='<h3>Cross-reference check</h3><ul>'+r.refs.map(x=>'<li class='+(x.ok?'':'bad')+'>'+esc(x.text)+'</li>').join('')+'</ul>';
h+='<h3>Decisions</h3>';
for(const f of r.facets){const x=d.reviews[f.facet];h+=`<div class=row><b>${f.facet}</b> ${esc(f.status)}${f.voided?' <span class=bad>(edited after approval)</span>':''} ${esc(x.by)} ${esc(x.on)} <input id=n_${f.facet} placeholder=note value="${esc(x.note)}"><button data-f=${f.facet} data-d=approved>Approve</button><button data-f=${f.facet} data-d=needs-correction>Needs correction</button><button data-f=${f.facet} data-d=rejected>Reject</button><button data-f=${f.facet} data-d=pending>Reset</button></div>`}
$('one').innerHTML=h+'</div>';
document.querySelectorAll('button[data-f]').forEach(b=>b.onclick=async()=>{try{await post('/api/cu/review',{lang,slug,facet:b.dataset.f,decision:b.dataset.d,reviewer:$('who').value,note:$('n_'+b.dataset.f).value});$('msg').textContent='Saved';await loadList();open_(slug)}catch(x){$('msg').textContent='Error: '+x.message}})}
$('lang').onchange=loadList;loadList();
</script>"""


def make_handler(root: Path, port_getter, dictionary: Path | None = None):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _host_ok(self) -> bool:  # refuse DNS-rebinding: only a loopback Host is served
            h = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
            return h in ("127.0.0.1", "localhost", "::1")

        def _send(self, code, body, ctype="application/json"):
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype + "; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", "default-src 'self' 'unsafe-inline'")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if not self._host_ok():
                return self._send(403, {"error": "bad host"})
            from urllib.parse import parse_qs, urlparse
            u = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            try:
                if u.path == "/":
                    return self._send(200, PAGE.encode(), "text/html")
                if u.path == "/reading":
                    return self._send(200, READING_PAGE.encode(), "text/html")
                if u.path == "/audio":
                    return self._send(200, AUDIO_PAGE.encode(), "text/html")
                if u.path == "/grammar":
                    return self._send(200, GRAMMAR_PAGE.encode(), "text/html")
                if u.path == "/curriculum":
                    return self._send(200, CURRICULUM_PAGE.encode(), "text/html")
                if u.path == "/api/cu/list":
                    out = []
                    for sl in un.list_slugs(root, q.get("lang", "en")):
                        d = un.load(root, q["lang"], sl)
                        out.append({"slug": sl, "unitKey": d["unitKey"], "title": d["title"], "order": d["order"], "level": d["level"]["label"], "minutes": un.unit_minutes(d),
                                    "activities": sum(len(l["activities"]) for l in d["lessons"]), "overall": un.overall(d)})
                    return self._send(200, sorted(out, key=lambda x: x["order"]))
                if u.path == "/api/cu/draft":
                    d = un.load(root, q.get("lang", "en"), q.get("slug", ""))
                    ctx = un.context(root)
                    facets = [{"facet": f, "status": un.facet_status(d, f), "voided": d["reviews"][f]["status"] == "approved" and un.facet_status(d, f) != "approved"} for f in un.FACETS]
                    gd = {x["conceptKey"]: x for x in gram.load_all(root)}
                    refs = []
                    for l in d["lessons"]:
                        for a in l["activities"]:
                            if a["kind"] == "grammar":
                                g = gd.get(a["concept"])
                                refs.append({"ok": bool(g) and gram.is_approved(g), "text": f"grammar {a['concept']}: " + ("missing" if not g else "approved" if gram.is_approved(g) else "exists but NOT approved yet (the unit cannot ship until it is)")})
                    for it in d["assessment"]["items"]:
                        if "concept" in it:
                            g = gd.get(it["concept"])
                            refs.append({"ok": bool(g) and it["exercise"] in {e["key"] for e in g["exercises"]}, "text": f"check item {it['concept']} / {it['exercise']}: " + ("found" if g and it["exercise"] in {e["key"] for e in g["exercises"]} else "MISSING")})
                    return self._send(200, {"draft": d, "problems": un.validate_draft(d, ctx), "facets": facets, "refs": refs})
                if u.path == "/api/gr/list":
                    out = []
                    for sl in gram.list_slugs(root, q.get("lang", "en")):
                        d = gram.load(root, q["lang"], sl)
                        out.append({"slug": sl, "title": d["title"], "conceptKey": d["conceptKey"], "order": d["order"], "levelLabel": d["levelLabel"],
                                    "exercises": len(d.get("exercises", [])), "overall": gram.overall(d)})
                    return self._send(200, sorted(out, key=lambda x: (x["order"], x["slug"])))
                if u.path == "/api/gr/draft":
                    d = gram.load(root, q.get("lang", "en"), q.get("slug", ""))
                    facets = [{"facet": f, "status": gram.facet_status(d, f), "voided": d["reviews"][f]["status"] == "approved" and gram.facet_status(d, f) != "approved"} for f in gram.FACETS]
                    return self._send(200, {"draft": d, "problems": gram.validate_draft(d), "facets": facets})
                if u.path == "/api/au/list":
                    out = []
                    for sl in aud.list_slugs(root, q.get("lang", "en")):
                        d = aud.load(root, q["lang"], sl)
                        out.append({"slug": sl, "origin": d["origin"], "locale": d["locale"], "overall": aud.overall(d)})
                    return self._send(200, out)
                if u.path == "/api/au/draft":
                    lang, slug = q.get("lang", "en"), q.get("slug", "")
                    d = aud.load(root, lang, slug)
                    try:
                        sents = {i: s["text"] for i, (_, s) in enumerate(ct.sentences(ct.load(root, lang, slug)))}
                    except ct.ContentError:
                        sents = {}
                    return self._send(200, {"draft": d, "problems": aud.validate_draft(d) + aud.verify_files(root, d), "sentences": sents})
                if u.path == "/api/au/file":
                    d = aud.load(root, q.get("lang", "en"), q.get("slug", ""))
                    c = d["clips"][int(q.get("i", "-1"))]
                    base = (Path(root) / "audio" / d["language"]).resolve()
                    f = (base / c["file"]).resolve()
                    if base not in f.parents or not f.is_file():
                        return self._send(404, {"error": "no such file"})
                    ctype = {"wav": "audio/wav", "m4a": "audio/mp4", "mp3": "audio/mpeg", "ogg": "audio/ogg"}[c["format"]]
                    return self._send(200, f.read_bytes(), ctype)
                if u.path == "/api/rd/coverage":
                    return self._send(200, ct.coverage(root))
                if u.path == "/api/rd/list":
                    out = []
                    for sl in ct.list_slugs(root, q.get("lang", "en")):
                        d = ct.load(root, q["lang"], sl)
                        out.append({"slug": sl, "title": d["title"], "topic": d["topic"], "levelLabel": d["levelLabel"], "overall": ct.overall(d)})
                    return self._send(200, out)
                if u.path == "/api/rd/passage":
                    d = ct.load(root, q.get("lang", "en"), q.get("slug", ""))
                    info = ct.resolve(ct.copy_of(d), dictionary) if dictionary else [{"headword": v["headword"], "status": "resolved" if v.get("lexemeRef") else "unresolved", "candidates": [{"lemma": v["headword"], "pos": v.get("pos", ""), "gloss": ""}]} for v in d.get("vocab", [])]
                    return self._send(200, {"draft": d, "vocab": [{"surface": v["surface"], **i} for v, i in zip(d.get("vocab", []), info)]})
                if u.path == "/api/coverage":
                    return self._send(200, coverage(root, q.get("lang", "en")))
                if u.path == "/api/rows":
                    return self._send(200, load_rows(root, q.get("lang", "en"), q.get("theme") or None, q.get("status") or None))
            except (ReviewError, ct.ContentError, aud.AudioError, gram.GrammarError, un.CurriculumError, ValueError, IndexError) as e:
                return self._send(400, {"error": str(e)})
            self._send(404, {"error": "not found"})

        def do_POST(self):
            if not self._host_ok():
                return self._send(403, {"error": "bad host"})
            if self.path not in ("/api/review", "/api/rd/review", "/api/rd/edit", "/api/au/review", "/api/gr/review", "/api/cu/review") or self.headers.get("X-Review") != "1" or "application/json" not in (self.headers.get("Content-Type") or ""):
                return self._send(400, {"error": "bad request"})
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > MAX_BODY:
                return self._send(413, {"error": "bad size"})
            try:
                b = json.loads(self.rfile.read(n))
                if self.path == "/api/rd/review":
                    d = ct.apply_facet(root, str(b.get("lang", "")), str(b.get("slug", "")), str(b.get("facet", "")), str(b.get("decision", "")), str(b.get("reviewer", "")), str(b.get("note", "")))
                    return self._send(200, {"overall": ct.overall(d)})
                if self.path == "/api/gr/review":
                    d = gram.apply_facet(root, str(b.get("lang", "")), str(b.get("slug", "")), str(b.get("facet", "")), str(b.get("decision", "")), str(b.get("reviewer", "")), str(b.get("note", "")))
                    return self._send(200, {"overall": gram.overall(d)})
                if self.path == "/api/cu/review":
                    d = un.apply_facet(root, str(b.get("lang", "")), str(b.get("slug", "")), str(b.get("facet", "")), str(b.get("decision", "")), str(b.get("reviewer", "")), str(b.get("note", "")))
                    return self._send(200, {"overall": un.overall(d)})
                if self.path == "/api/au/review":
                    d = aud.apply_facet(root, str(b.get("lang", "")), str(b.get("slug", "")), str(b.get("facet", "")), str(b.get("decision", "")), str(b.get("reviewer", "")), str(b.get("note", "")))
                    return self._send(200, {"overall": aud.overall(d)})
                if self.path == "/api/rd/edit":
                    d = ct.apply_edit(root, str(b.get("lang", "")), str(b.get("slug", "")), b.get("patch") or {}, str(b.get("reviewer", "")))
                    return self._send(200, {"overall": ct.overall(d)})
                r = apply_review(root, str(b.get("lang", "")), str(b.get("theme", "")), str(b.get("key", "")), str(b.get("decision", "")), str(b.get("reviewer", "")), str(b.get("note", "")))
                return self._send(200, r)
            except (ReviewError, ct.ContentError, aud.AudioError, gram.GrammarError, un.CurriculumError, ValueError, AttributeError, KeyError, IndexError, TypeError) as e:
                return self._send(400, {"error": str(e)})
    return H


def serve(root: Path, port: int = 8765, dictionary: Path | None = None) -> ThreadingHTTPServer:
    srv = ThreadingHTTPServer(("127.0.0.1", port), make_handler(Path(root), None, Path(dictionary) if dictionary else None))
    return srv
