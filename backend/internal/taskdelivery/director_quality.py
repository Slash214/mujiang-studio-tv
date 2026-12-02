"""Adapter for the original daydreamer-h3-director local quality tools.
Only backend-resolved media paths are accepted by the caller. No URLs/models
are fetched; original scripts are executed unmodified in a separate process.
"""
import difflib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

TOOLS = Path(sys.argv[1])
FFMPEG = sys.argv[2]
LABELS = {"ocr":"烧字", "asr":"台词完整性", "voice":"音色", "face":"人脸一致性"}
# The originals use their sibling _common module. Offline model code may load its
# own local subprocesses; deny Python network sockets in the scoring process.
BOOT = """import sys,runpy,socket
from pathlib import Path
def offline(*args,**kwargs): raise OSError('offline review')
socket.socket.connect=offline
socket.socket.connect_ex=offline
p=sys.argv[1];sys.argv=sys.argv[1:];sys.path.insert(0,str(Path(p).parent));runpy.run_path(p,run_name='__main__')
"""
def run(args, timeout=60):
    try:
        p = subprocess.run(args, capture_output=True, encoding="utf-8",errors="replace",timeout=timeout,
                           creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        return p.returncode, p.stdout, p.stderr
    except (OSError,subprocess.TimeoutExpired):
        return -1,"",""

def tool(name,*args):
    if not (TOOLS/name).is_file(): return -1,"",""
    return run([sys.executable,"-X","utf8","-I","-B","-c",BOOT,str(TOOLS/name),*args])

def model(key):
    return bool(os.getenv(key)) and Path(os.environ[key]).is_dir()

def check(kind, result, message):
    return {"kind":kind,"status":result,"detail":LABELS[kind]+" · "+message}

def unavailable(kind,why):
    return check(kind,"unscorable","不可评分："+why)

def write(name, value):
    Path(name).write_text(json.dumps(value,ensure_ascii=False),encoding="utf-8")
    return name

def textkey(s): return re.sub(r"[^\w\u4e00-\u9fff]","",s).lower()
def utterances(dialogue):
    lines=[]
    for line in dialogue.splitlines():
        name, sep, words=re.split(r"([:：])",line,maxsplit=1) if re.search(r"[:：]",line) else ("","","")
        if not sep: words=line
        if words.strip(): lines.append((name.strip(),words.strip()))
    return lines

def main(items):
    results=[{} for _ in items]
    langs=run(["tesseract","--list-langs"],6)
    have_ocr=langs[0]==0 and "chi_sim" in langs[1].split() and (TOOLS/"subcheck.py").is_file()
    if have_ocr:
        # The original subcheck script ignores the recognition subprocess exit
        # status. Check the actual language pack loads before trusting PASS.
        sample=Path("ocr-probe.pgm")
        sample.write_bytes(b"P5\n64 64\n255\n"+b"\xff"*4096)
        have_ocr=run(["tesseract",str(sample),"-","-l","chi_sim","--psm","11","tsv"],10)[0]==0
    have_asr=all(model(k) for k in ("DS_PARAFORMER_MODEL","DS_FSMN_VAD_MODEL","DS_CT_PUNC_MODEL"))
    have_faces=model("DS_INSIGHTFACE_ROOT") and (Path(os.environ["DS_INSIGHTFACE_ROOT"])/"models"/"buffalo_l").is_dir()
    files=[]
    for i,it in enumerate(items):
        notes=results[i]
        for kind in LABELS: notes[kind]=unavailable(kind,"缺少可用分析结果")
        dur=it["end"]-it["start"]
        if not have_ocr: notes["ocr"]=unavailable("ocr","缺少可用的 subcheck、Tesseract 或 chi_sim 中文识别模型")
        if not have_faces: notes["face"]=unavailable("face","缺少本地 InsightFace buffalo_l 模型")
        real_face=have_faces and any(ref.get("image") for ref in it.get("references") or [])
        if not have_ocr and not (have_asr and it.get("dialogue")) and not real_face:
            if have_faces:notes["face"]=unavailable("face","缺少已绑定的角色参考图")
            files.append(None);continue
        f=str(Path.cwd()/("shot-%d.mkv"%i))
        if dur<=0 or dur>120: files.append(None);continue
        # Transcode to guarantee the first decoded frame equals the segment cut.
        rc,_,_=run([FFMPEG,"-nostdin","-loglevel","error","-y","-protocol_whitelist","file,pipe","-ss",str(it["start"]),"-i",it["video"],"-t",str(dur),"-map","0:v:0","-map","0:a:0?","-vf","scale=w='min(960,iw)':h=-2","-c:v","libx264","-preset","ultrafast","-c:a","pcm_s16le","-f","matroska",f])
        if rc:files.append(None);continue
        files.append(f)
        if have_ocr:
            rc,out,_=tool("subcheck.py",f)
            if rc==0 and re.search(r"^PASS ",out,re.M):notes["ocr"]=check("ocr","pass","未检出连续烧字")
            elif rc==1 and re.search(r"^FAIL ",out,re.M):notes["ocr"]=check("ocr","warning","检测到连续烧字")
            else:notes["ocr"]=unavailable("ocr","原 OCR 脚本未完成")
        faces(i,it,notes,f,dur)
    spec={"items":[]}
    owners=[]
    speakers=[]
    specimens={}
    for i,it in enumerate(items):
        notes=results[i]
        lines=utterances(it.get("dialogue",""))
        if not lines:
            status="not_applicable" if it.get("hasDialogue") is False else "unscorable"
            for kind in ("asr","voice"):
                notes[kind]=check(kind,status,"本行无台词" if status=="not_applicable" else "不可评分：缺少预期台词")
            continue
        if not have_asr:
            notes["asr"]=unavailable("asr","缺少本地 FunASR、FSMN VAD 或标点模型")
            notes["voice"]=unavailable("voice","缺少本地 CAM++ 模型或经 ASR 对齐的说话区间")
            continue
        if not files[i]:continue
        span=(it["end"]-it["start"])/len(lines)
        block={"items":[{"video":files[i],"lines":[[round(j*span,3),round((j+1)*span,3),s] for j,(_,s) in enumerate(lines)]}]}
        src=write("asr-%d.json"%i,block); dst="aligned-%d.json"%i
        rc,out,err=tool("asr_lines.py",src,dst)
        heard=re.search(r"\| 听到:[ \t]*([^\n]*)",out)
        if rc or not Path(dst).is_file() or not heard or "[跳过]" in err:
            notes["asr"]=unavailable("asr","原 ASR 脚本未取得识别结果")
            notes["voice"]=unavailable("voice","缺少经 ASR 对齐的说话区间")
            continue
        expected=textkey("".join(s for _,s in lines)); actual=textkey(heard[1])
        covered=sum(m.size for m in difflib.SequenceMatcher(None,expected,actual,autojunk=False).get_matching_blocks())
        notes["asr"]=check("asr","pass" if expected and covered==len(expected) else "warning",
                        "识别覆盖 %d/%d 个预期字"%(covered,len(expected)))
        aligned=json.loads(Path(dst).read_text(encoding="utf-8"))["items"][0]
        if not all(n for n,_ in lines) or not actual or "'keep'" in out:
            notes["voice"]=unavailable("voice","缺少说话人或可靠的台词时间")
            continue
        spec["items"].append(aligned); owners.extend([i]*len(lines));speakers.extend(n for n,_ in lines)
        for ref in it.get("references") or []:
            if ref.get("voice"):specimens[ref["name"]]=ref["voice"]
    voices(spec,owners,speakers,specimens,results)
    return [list(result.values()) for result in results]

def voices(spec,owners,speakers,refs,results):
    if not owners:return
    for i in set(owners):results[i]["voice"]=unavailable("voice","缺少本地 CAM++ 模型")
    if not model("DS_CAMPP_MODEL"):return
    f=write("voice-spec.json",spec)
    if all(n in refs for n in speakers):
        rc,out,_=tool("voiceref.py",f,json.dumps(speakers),json.dumps(refs))
    elif len(set(speakers))>=2:
        rc,out,_=tool("voicecheck.py",f,json.dumps(speakers))
    else:
        for i in set(owners):results[i]["voice"]=unavailable("voice","缺少参考音色或第二位说话人")
        return
    statuses={}
    if rc in (0,1) and "RESULT" in out:
        for line in out.splitlines():
            m=re.match(r"^(ok|FAIL|低分|SKIP|耳审|--)\s+(\d+)\s+\[",line)
            if m: statuses[int(m[2])] = m[1]
    for i in set(owners):
        tags=[statuses.get(j) for j,owner in enumerate(owners) if owner==i]
        if any(tag in ("FAIL","低分") for tag in tags): result=check("voice","warning","声纹不符或相似度低，请试听")
        elif tags and all(tag=="ok" for tag in tags): result=check("voice","pass","参考声纹相符")
        else:result=unavailable("voice","缺少可比较声纹或原脚本未给出结论")
        results[i]["voice"]=result

def faces(i,it,notes,clip,dur):
    refs=[r for r in it.get("references") or [] if r.get("image")]
    if not refs:notes["face"]=unavailable("face","缺少已绑定的角色参考图");return
    if not model("DS_INSIGHTFACE_ROOT") or not (Path(os.environ["DS_INSIGHTFACE_ROOT"])/"models"/"buffalo_l").is_dir():
        notes["face"]=unavailable("face","缺少本地 InsightFace buffalo_l 模型");return
    # Score each sampled candidate against every actor. The original tool can
    # select largest/top-left faces; report measurements rather than claiming
    # identities for people the samples cannot distinguish.
    groups={str(k):[["reference",ref["image"],"largest"]] for k,ref in enumerate(refs)}
    for j,frac in enumerate((.2,.5,.8)):
        frame=str(Path.cwd()/("face-%d-%d.jpg"%(i,j)))
        rc,_,_=run([FFMPEG,"-nostdin","-loglevel","error","-y","-ss",str(dur*frac),"-i",clip,"-frames:v","1",frame],12)
        if rc==0:
            for group in groups.values():
                group.append(["frame"+str(j),frame,"largest"])
                if len(refs)>1:group.append(["left"+str(j),frame,"topleft"])
    rc,out,_=tool("facescore.py",json.dumps(groups))
    try: data=json.loads(out) if rc==0 else {}
    except ValueError:data={}
    details=[]
    for k,ref in enumerate(refs):
        scores=list(data.get(str(k),{}).get("to_anchor",{}).values())
        if scores:details.append("%s 与抽帧候选脸最高相似度 %.3f"%(ref["name"],max(scores)))
        else:details.append(ref["name"]+" 不可评分：未取得可比较的人脸")
    if any("不可评分" in value for value in details):notes["face"]=unavailable("face","；".join(details))
    else:notes["face"]=check("face","measured","；".join(details))

if __name__=="__main__":
    print(json.dumps(main(json.load(sys.stdin)),ensure_ascii=True))
