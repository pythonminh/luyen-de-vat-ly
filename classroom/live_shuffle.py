"""Stable per-attempt permutations. Never mutate the teacher's source questions."""
import copy
import random
import re

# Keep potentially dependent questions or alternatives in source order.
QUESTION_REF=re.compile(r"\b(?:câu|bài|ý)\s*(?:số\s*)?(?:\d+|trước|sau|trên|dưới|tiếp theo)\b|(?:dùng|sử dụng|dựa vào)\s+(?:dữ kiện|thông tin|kết quả).{0,80}(?:câu|bài)|(?:các câu|nhóm câu|trả lời câu)",re.I|re.S)
OPTION_REF=re.compile(r"(?:\b(?:cả|tất cả|không có|không phương án|hai phương án|các phương án|các đáp án|các ý)\b|\b(?:phương án|đáp án|mệnh đề|ý|hình)\s*[A-Da-d](?:\b|\))|\b[A-Da-d]\s*(?:và|hoặc|,|/)\s*[A-Da-d]\b|\b(?:trên|dưới|trước|sau)\s+(?:đều|là|đúng|sai)|\b(?:ý|mệnh đề)\s+(?:trước|sau|trên|dưới)\b)",re.I)

def shuffled_questions(source,settings,rng=None):
    rng=rng or random.SystemRandom()
    qs=copy.deepcopy(source)
    for i,q in enumerate(qs):
        q["source_number"]=i+1
        q["option_order"]=list(range(len(q.get("options",[]))))
    # Keep the original part sequence. If any stem references another question,
    # conservatively preserve the entire question sequence.
    if settings.get("questions") and not any(QUESTION_REF.search(q.get("text","")) or q.get("group_id") or q.get("shared_stem") for q in qs):
        start=0
        while start<len(qs):
            end=start+1
            while end<len(qs) and qs[end]["kind"]==qs[start]["kind"]:end+=1
            block=qs[start:end];rng.shuffle(block);qs[start:end]=block;start=end
    for q in qs:
        opts=q.get("options",[])
        enabled=(q["kind"]=="TN" and settings.get("options")) or (q["kind"]=="DS" and settings.get("tf"))
        text=" ".join([q.get("text",""),*[o.get("text","") for o in opts]])
        # TikZ, labelled figures, tables, and positional references can bind
        # letters to the original order. Preserve them for manual review.
        if not enabled or len(opts)!=4 or OPTION_REF.search(text) or re.search(r"\\(?:lhmfigure|includegraphics|begin\s*\{(?:tikzpicture|tabular|axis))",text):continue
        indices=list(range(4));rng.shuffle(indices)
        q["options"]=[opts[i] for i in indices];q["option_order"]=indices
        if indices!=list(range(4)) and q.get("solution"):
            letters="ABCD" if q["kind"]=="TN" else "abcd"
            mapping="; ".join(letters[i]+" hiện tại = "+letters[j]+" gốc" for i,j in enumerate(indices))
            q["solution"]="Lời giải dưới đây dùng ký hiệu phương án/ý của đề gốc. Đối chiếu: "+mapping+".\n\n"+q["solution"]
    return qs
