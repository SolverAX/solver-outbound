import { DGSBJT_CODES } from "./codes";

/** 병원명에 흔히 쓰이는 옛 명칭·줄임 표기 → 표준 진료과명 */
const NAME_SYNONYMS: [string, string][] = [
  ["소아청소년과", "소아청소년과"],
  ["소아과", "소아청소년과"],
  ["정신건강의학과", "정신건강의학과"],
  ["신경정신과", "정신건강의학과"],
  ["정신과", "정신건강의학과"],
  ["마취통증의학과", "마취통증의학과"],
  ["통증의학과", "마취통증의학과"],
  ["심장혈관흉부외과", "심장혈관흉부외과"],
  ["흉부외과", "심장혈관흉부외과"],
  ["비뇨의학과", "비뇨의학과"],
  ["비뇨기과", "비뇨의학과"],
  ["영상의학과", "영상의학과"],
  ["재활의학과", "재활의학과"],
  ["가정의학과", "가정의학과"],
  ["이비인후과", "이비인후과"],
  ["산부인과", "산부인과"],
  ["정형외과", "정형외과"],
  ["신경외과", "신경외과"],
  ["성형외과", "성형외과"],
  ["피부과", "피부과"],
  ["신경과", "신경과"],
  ["내과", "내과"],
  ["안과", "안과"],
  ["외과", "외과"],
];

export const DEPT_NAMES: readonly string[] = Object.values(DGSBJT_CODES);

/** 병원명에 들어 있는 진료과를 등장 순서대로. 긴 명칭이 짧은 명칭을 가린다("정형외과" 안의 "외과"는 세지 않음). */
export function deptsInName(name: string): string[] {
  const flat = name.replace(/\s+/g, "");
  const taken: boolean[] = new Array(flat.length).fill(false);
  const hits: { at: number; dept: string }[] = [];
  for (const [word, dept] of NAME_SYNONYMS) {
    let from = 0;
    while (true) {
      const at = flat.indexOf(word, from);
      if (at < 0) break;
      from = at + word.length;
      let free = true;
      for (let i = at; i < at + word.length; i++) if (taken[i]) free = false;
      if (!free) continue;
      for (let i = at; i < at + word.length; i++) taken[i] = true;
      hits.push({ at, dept });
    }
  }
  const out: string[] = [];
  for (const h of hits.sort((a, b) => a.at - b.at)) if (!out.includes(h.dept)) out.push(h.dept);
  return out;
}

/**
 * 리드의 대표 진료과 1개. 진단 질문·메일 문구가 이 값으로 갈린다.
 *  1) 병원명에 진료과가 있으면 그중 첫 번째 ("○○피부과의원" → 피부과)
 *  2) 이름에 없고 심평원 진료과 태그가 하나뿐이면 그 과목
 *  3) 심평원 과목별 전문의 수가 있으면 전문의가 가장 많은 과목 (동률이면 정하지 않음)
 *  4) 전문의 수를 조회했는데도 못 정했고(일반의 의원·동률) 홈페이지 요약이 있으면, 표방 과목 중 본문에 가장 뚜렷한 과목 (추정)
 *  5) 그 외는 null — 사람이 정하기 전에는 진단·발송하지 않는다
 * 4)는 전문의 수 조회 뒤에만 쓴다: 조회 전에 추정으로 채우면 나중에 받은 심평원 값이 반영되지 않는다.
 */
export function deriveDept(name: string, deptTags: readonly string[] = [], specialists?: Record<string, number> | null, siteText?: string | null): string | null {
  const inName = deptsInName(name);
  if (inName.length) return inName[0]!;
  const known = deptTags.filter((t) => DEPT_NAMES.includes(t));
  if (known.length === 1) return known[0]!;
  const top = topSpecialty(specialists);
  if (top || specialists == null) return top;
  return deptFromSiteText(siteText, known);
}

/** 홈페이지 본문에서 과목을 가리는 단어. 병원명에 섞여 들어오기 쉬운 짧은 단어("아이", "코", "눈")는 넣지 않는다 */
const SITE_KEYWORDS: Record<string, string[]> = {
  피부과: ["피부", "레이저", "리프팅", "보톡스", "필러", "여드름", "색소", "제모", "안티에이징", "탄력"],
  성형외과: ["성형", "쌍꺼풀", "안면거상", "지방흡입", "지방이식", "윤곽", "모발이식", "가슴"],
  정형외과: ["관절", "척추", "도수치료", "체외충격파", "골절", "무릎", "어깨", "디스크"],
  신경외과: ["척추", "디스크", "신경외과", "뇌혈관"],
  마취통증의학과: ["통증", "신경차단", "신경주사", "주사치료"],
  재활의학과: ["재활의학", "재활치료", "재활센터", "물리치료"], // "재활" 단독은 관절·척추 병원 요약에 흔해서 제외
  내과: ["내시경", "검진", "당뇨", "고혈압", "갑상선", "수액", "감기", "만성질환", "초음파"],
  가정의학과: ["비만", "다이어트", "체중", "예방접종", "금연", "영양"],
  산부인과: ["산부인과", "여성", "임신", "분만", "산모", "자궁"],
  소아청소년과: ["소아", "어린이", "영유아", "성장"],
  이비인후과: ["비염", "축농증", "코골이", "편도", "중이염", "이비인후"],
  비뇨의학과: ["비뇨", "전립선", "남성", "포경", "정관", "요로"],
  안과: ["라식", "라섹", "백내장", "녹내장", "시력", "안과"],
  정신건강의학과: ["우울", "불안", "불면", "정신건강", "심리"],
  외과: ["항문", "치질", "하지정맥", "유방", "탈장", "대장"],
  신경과: ["두통", "어지럼", "치매", "뇌졸중"],
};

/** 표방 과목(candidates) 중 본문에 단어가 가장 많이 나온 과목. 2회 미만이거나 1위가 동률이면 null */
export function deptFromSiteText(siteText: string | null | undefined, candidates: readonly string[]): string | null {
  if (!siteText || candidates.length < 2) return null;
  const scored = candidates
    .map((dept) => ({ dept, score: (SITE_KEYWORDS[dept] ?? []).reduce((n, w) => n + (siteText.split(w).length - 1), 0) }))
    .sort((a, b) => b.score - a.score);
  if (scored[0]!.score < 2 || scored[0]!.score === scored[1]!.score) return null;
  return scored[0]!.dept;
}

/** 전문의 수가 단독 1위인 과목. 전문의가 없거나 1위가 동률이면 null */
export function topSpecialty(specialists?: Record<string, number> | null): string | null {
  const ranked = Object.entries(specialists ?? {})
    .filter(([dept, n]) => n > 0 && DEPT_NAMES.includes(dept))
    .sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return null;
  if (ranked.length > 1 && ranked[1]![1] === ranked[0]![1]) return null;
  return ranked[0]![0];
}
